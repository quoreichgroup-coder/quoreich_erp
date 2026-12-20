"""Create synthetic demo accounts and a 100 x (2 x 4 + 3 x 2) = 1400 BOM.
Only targets the isolated API on 8098 and database on 55438.
"""
import json
import argparse
from pathlib import Path
import runpy
import urllib.request
import urllib.error
import uuid

BASE = "http://127.0.0.1:8098"
PASSWORD = "DemoPP2026!"
TENANT = "71000000-0000-4000-8000-000000000001"
ROOT = Path(__file__).resolve().parents[2]


def request(path, data=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(BASE + path, headers=headers,
                                 data=json.dumps(data).encode() if data is not None else None)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            return json.load(res)
    except urllib.error.HTTPError as error:
        raise RuntimeError(f"{path}: HTTP {error.code}: " + error.read().decode()) from None


def account(email, name):
    try:
        return request("/auth/v1/token?grant_type=password", {"email": email, "password": PASSWORD})
    except RuntimeError:
        return request("/auth/v1/signup", {"email": email, "password": PASSWORD, "data": {"full_name": name}})


def main():
    global BASE
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qualification", action="store_true", help="Seed only the qualification API/database")
    args = parser.parse_args()
    if args.qualification:
        BASE = "http://127.0.0.1:8099"
    psql = runpy.run_path(str(ROOT / "scripts/schema/test-production-isolated.py"))["psql"]
    def db(sql):
        return psql(sql, "qerp_pp_qualification" if args.qualification else "qerp_pp_test")
    preparer = account("preparateur@pp.test", "Preparateur PP")
    approver = account("approbateur@pp.test", "Approbateur PP")
    author = str(uuid.UUID(preparer["user"]["id"]))
    reviewer = str(uuid.UUID(approver["user"]["id"]))
    sql = f"""BEGIN;
INSERT INTO public.tenants(id,name,currency) VALUES ('{TENANT}','DEMO Production - base jetable','XOF') ON CONFLICT DO NOTHING;
UPDATE public.company_setup SET status='complete',step=4,completed_at=now() WHERE tenant_id='{TENANT}';
UPDATE public.profiles SET tenant_id='{TENANT}' WHERE id IN ('{author}','{reviewer}');
INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id,assigned_by)
SELECT '{author}',r.id,'{TENANT}','{author}' FROM public.erp_roles r WHERE r.tenant_id='{TENANT}' AND r.code='admin' ON CONFLICT DO NOTHING;
INSERT INTO public.erp_roles(id,tenant_id,name) VALUES ('71000000-0000-4000-8000-000000000002','{TENANT}','Approbateur Production demo') ON CONFLICT DO NOTHING;
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT '71000000-0000-4000-8000-000000000002',p.code FROM public.erp_permission_catalog p WHERE p.code IN ('production.read','production.approve') ON CONFLICT DO NOTHING;
INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id,assigned_by)
VALUES ('{reviewer}','71000000-0000-4000-8000-000000000002','{TENANT}','{author}') ON CONFLICT DO NOTHING;
INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by)
VALUES ('71000000-0000-4000-8000-000000000003','{TENANT}','DEMO','Atelier de demonstration','UTC','{author}') ON CONFLICT DO NOTHING;
INSERT INTO public.items(tenant_id,code,name,unit_id,procurement_mode)
SELECT '{TENANT}',v.code,v.name,u.id,v.mode FROM
(VALUES ('PP-PRODUIT','Produit fini demonstration','manufactured'),('PP-A','Sous-ensemble A','manufactured'),
('PP-B','Sous-ensemble B','manufactured'),('PP-C','Composant commun','purchased')) v(code,name,mode)
CROSS JOIN LATERAL (SELECT id FROM public.inventory_units WHERE tenant_id='{TENANT}' AND active ORDER BY code LIMIT 1) u
WHERE NOT EXISTS(SELECT 1 FROM public.items i WHERE i.tenant_id='{TENANT}' AND i.code=v.code);
COMMIT;"""
    seeded = db(sql)
    if seeded.returncode:
        raise SystemExit(seeded.stderr)
    token = preparer["access_token"]
    preview = request("/api/v1/admin/modules/Production/preview", {}, token)
    request("/api/v1/admin/modules/Production/activate", {"modules": preview["modules"]}, token)
    context = request("/api/v1/production/boms/context", {"expected_tenant": TENANT}, token)
    items = {i["code"]: i["id"] for i in context["items"]}
    site = context["sites"][0]["id"]

    def action(name, data, who=token, structure=False):
        return request("/api/v1/production/" + ("structure/" if structure else "boms/") + name,
                       {**data, "expected_tenant": TENANT, "request_id": str(uuid.uuid4())}, who)

    def new_bom(code, lines):
        return action("create", {"site_id": site, "item_id": items[code], "base_quantity": "1",
                                "lines": [{"item_id": items[c], "quantity": q} for c, q in lines]})

    def approve(bom):
        bom = action("submit", {"id": bom["id"], "row_version": bom["row_version"], "valid_from": "2026-01-01", "valid_until": "2036-01-01"})
        return action("approve", {"id": bom["id"], "row_version": bom["row_version"]}, approver["access_token"])

    existing = request("/api/v1/production/boms/list", {"expected_tenant": TENANT, "offset": 0}, token)["rows"]
    if not existing:
        children = {"PP-A": approve(new_bom("PP-A", [("PP-C", "4")])),
                    "PP-B": approve(new_bom("PP-B", [("PP-C", "2")]))}
        parent = new_bom("PP-PRODUIT", [("PP-A", "2"), ("PP-B", "3")])
        for code, child in children.items():
            line = next(line for line in parent["lines"] if line["item_id"] == items[code])
            parent = action("link", {"id": parent["id"], "row_version": parent["row_version"],
                                     "line_id": line["id"], "child_bom_id": child["id"]}, structure=True)
    else:
        parent = next(b for b in existing if b["item_id"] == items["PP-PRODUIT"])
    result = action("explode", {"id": parent["id"], "date": "2027-06-01", "quantity": "100"}, structure=True)
    assert len(result["totals"]) == 1 and result["totals"][0]["numerator"] == "1400" and result["totals"][0]["denominator"] == "1", result
    for identity in (preparer, approver):
        setup = request("/api/v1/company/setup", token=identity["access_token"])
        assert setup["tenant_id"] == TENANT and setup["status"] == "complete"
        access = request("/api/v1/authorizations/me", token=identity["access_token"])
        assert "production.read" in access["permissions"]
    print("Demo ready: local login, company setup, module activation, BOM workflow and exact 1400 calculation verified through API.")
    if not args.qualification:
        print("Frontend: http://localhost:8088/production/master-data")
    print("Accounts: preparateur@pp.test / approbateur@pp.test — password: DemoPP2026!")
    print("Parent BOM:", parent["code"], "(left in draft for user review)")


if __name__ == "__main__":
    main()
