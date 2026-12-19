"""Qualify local identity, API scope, exact quantities and PP lifecycle on 8099.
Requires the qualification database and start-production-test-api.ps1 -Qualification.
All accounts and documents are synthetic. Never targets the cloud or demo API.
"""
import json
from decimal import Decimal
from pathlib import Path
import runpy
import urllib.request
import urllib.error
import uuid

ROOT = Path(__file__).resolve().parents[2]
BASE = "http://127.0.0.1:8099"
PASSWORD = "ApiPPtest2026!"
DB = "qerp_pp_qualification"


def request(path, data=None, token=None, raw=None, method=None, origin=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    if origin:
        headers["Origin"] = origin
    body = raw.encode() if raw is not None else json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(BASE + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            content = response.read()
            return response.status, json.loads(content) if content else None
    except urllib.error.HTTPError as error:
        try:
            payload = json.loads(error.read())
        except ValueError:
            payload = {"error": "Non-JSON HTTP refusal"}
        return error.code, payload


def success(path, data=None, token=None, raw=None):
    status, payload = request(path, data, token, raw)
    assert status == 200, (path, status, payload)
    return payload


def main():
    psql = runpy.run_path(str(ROOT / "scripts/schema/test-production-isolated.py"))["psql"]
    identity = psql("SELECT current_database(),inet_server_port();", DB)
    assert identity.returncode == 0 and identity.stdout.strip() == DB + "|5432"
    tag = uuid.uuid4().hex[:10]
    identities = {}
    for role in ("author", "reviewer", "reader", "outsider"):
        identities[role] = success("/auth/v1/signup", {"email": f"{role}-{tag}@pp.test", "password": PASSWORD,
                                                     "data": {"full_name": "PP " + role}})
    ids = {role: str(uuid.UUID(value["user"]["id"])) for role, value in identities.items()}
    tokens = {role: value["access_token"] for role, value in identities.items()}
    tenant, other_tenant, review_role, read_role, site, other_site, item, exact_item, component, forecast_id, source_line = [str(uuid.uuid4()) for _ in range(11)]
    sql = f"""BEGIN;
INSERT INTO public.tenants(id,name,currency) VALUES('{tenant}','PP HTTP synthetic','XOF'),('{other_tenant}','PP HTTP other tenant','XOF');
UPDATE public.company_setup SET status='complete',step=4,completed_at=now() WHERE tenant_id IN ('{tenant}','{other_tenant}');
UPDATE public.profiles SET tenant_id='{tenant}' WHERE id IN ('{ids['author']}','{ids['reviewer']}','{ids['reader']}');
UPDATE public.profiles SET tenant_id='{other_tenant}' WHERE id='{ids['outsider']}';
INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
SELECT v.user_id::uuid,r.id,r.tenant_id FROM (VALUES('{ids['author']}','{tenant}'),('{ids['outsider']}','{other_tenant}')) v(user_id,tenant_id)
JOIN public.erp_roles r ON r.tenant_id=v.tenant_id::uuid AND r.code='admin';
INSERT INTO public.erp_roles(id,tenant_id,name) VALUES('{review_role}','{tenant}','HTTP reviewer'),('{read_role}','{tenant}','HTTP reader');
INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES('{review_role}','production.read'),('{review_role}','production.approve'),('{read_role}','production.read');
INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES('{ids['reviewer']}','{review_role}','{tenant}'),('{ids['reader']}','{read_role}','{tenant}');
INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by)
VALUES('{site}','{tenant}','HTTP','HTTP test site','UTC','{ids['author']}'),('{other_site}','{other_tenant}','HTTP','Other site','UTC','{ids['outsider']}');
INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode)
SELECT v.id::uuid,'{tenant}',v.code,v.code,u.id,v.mode FROM (VALUES('{item}','P','manufactured'),('{exact_item}','EXACT','manufactured'),('{component}','C','purchased')) v(id,code,mode)
CROSS JOIN LATERAL(SELECT id FROM public.inventory_units WHERE tenant_id='{tenant}' ORDER BY code LIMIT 1) u;
INSERT INTO public.production_forecasts(id,tenant_id,version,filename,created_by,request_id,payload_hash,line_count)
VALUES('{forecast_id}','{tenant}',1,'http-source.csv','{ids['author']}','{uuid.uuid4()}',decode(repeat('00',32),'hex'),2);
INSERT INTO public.production_forecast_lines(forecast_id,position,source_ref,site_id,site_code,item_id,item_code,unit_id,unit_name,need_date,quantity)
SELECT '{forecast_id}',v.position,v.ref,'{site}','HTTP','{item}','P',u.id,u.name,v.need_date,v.quantity
FROM (VALUES(1,'HTTP-SOURCE','2027-03-01'::date,5::numeric),(2,'HTTP-FORECAST-ONLY','2027-03-02'::date,7::numeric)) v(position,ref,need_date,quantity)
CROSS JOIN LATERAL(SELECT id,name FROM public.inventory_units WHERE tenant_id='{tenant}' ORDER BY code LIMIT 1) u;
INSERT INTO public.production_demand_plans(tenant_id,version,forecast_id,site_code,item_code,need_date,forecast_quantity,sales_quantity,demand_quantity,simulation,created_by)
VALUES('{tenant}',1,'{forecast_id}','HTTP','P','2027-03-01',5,4,5,
 jsonb_build_object('id','{forecast_id}','site','HTTP','product','P','date','2027-03-01','lines',jsonb_build_array(jsonb_build_object('id','{source_line}','remaining','4'))),'{ids['author']}');
COMMIT;"""
    seeded = psql(sql, DB)
    assert seeded.returncode == 0, seeded.stderr
    checks = []

    def passed(label):
        checks.append(label)
        print("PASS", label, flush=True)

    def action(name, values, role="author", structure=False, expected=200, code=None, raw=None):
        payload = {**values, "expected_tenant": tenant}
        if name not in ("context", "list", "read", "options", "explode"):
            payload.setdefault("request_id", str(uuid.uuid4()))
        status, response = request("/api/v1/production/" + ("structure/" if structure else "boms/") + name,
                                   payload, tokens[role], raw)
        assert status == expected, (name, status, response)
        if code:
            assert response.get("code") == code, (name, response)
        return response

    assert request("/api/v1/production/boms/context", {"expected_tenant": tenant})[0] == 401
    passed("unauthenticated access is refused before reading production data")
    preview = success("/api/v1/admin/modules/Production/preview", {}, tokens["author"])
    assert set(preview["modules"]) == {"Production", "Inventory", "GL"}
    success("/api/v1/admin/modules/Production/activate", {"modules": preview["modules"]}, tokens["author"])
    passed("module activation resolves and activates its exact dependencies")

    for role, manage, approve in (("author", True, False), ("reviewer", False, True), ("reader", False, False)):
        context = action("context", {}, role)
        assert context["tenant_id"] == tenant and context["can_manage"] is manage and context["can_approve"] is approve
        setup = success("/api/v1/company/setup", token=tokens[role])
        assert setup["tenant_id"] == tenant and setup["status"] == "complete"
    passed("local identity resolves company and role-specific PP capabilities")

    key = str(uuid.uuid4())
    raw = ('{"expected_tenant":"' + tenant + '","request_id":"' + key + '","site_id":"' + site
           + '","item_id":"' + exact_item + '","base_quantity":9007199254740993.123456789,"lines":[{"item_id":"'
           + component + '","quantity":0.000000001}]}')
    exact = action("create", {}, raw=raw)
    assert exact["base_quantity"] == "9007199254740993.123456789" and exact["lines"][0]["quantity"] == "0.000000001"
    assert action("create", {}, raw=raw) == exact
    passed("numeric JSON retains large and nine-place decimal quantities with exact replay")
    action("create", {}, raw=raw.replace("9007199254740993.123456789", "2"), expected=422, code="22023")
    passed("conflicting reuse of a request key exposes a validation refusal")

    draft = action("create", {"site_id": site, "item_id": item, "base_quantity": "1", "lines": [{"item_id": component, "quantity": "2"}]})
    action("revise", {"id": draft["id"], "row_version": draft["row_version"]}, expected=409, code="55000")
    passed("wrong-state revision request returns HTTP 409 with its business cause")
    action("save", {"id": draft["id"], "row_version": 0, "base_quantity": "1", "lines": [{"item_id": component, "quantity": "3"}]}, expected=409, code="40001")
    passed("stale edits expose a version conflict")
    action("create", {"site_id": site, "item_id": item, "base_quantity": "1", "lines": [{"item_id": component, "quantity": "2"}]}, "reader", expected=403, code="42501")
    action("approve", {"id": draft["id"], "row_version": draft["row_version"]}, "author", expected=403, code="42501")
    passed("readers cannot prepare and preparers do not receive approval permission")
    foreign_status, _ = request("/api/v1/production/boms/read", {"expected_tenant": tenant, "id": draft["id"]}, tokens["outsider"])
    assert foreign_status == 403
    passed("a valid session in another company cannot read the document")

    submitted = action("submit", {"id": draft["id"], "row_version": draft["row_version"], "valid_from": "2027-01-01"})
    source = action("approve", {"id": submitted["id"], "row_version": submitted["row_version"]}, "reviewer")
    successor = action("revise", {"id": source["id"], "row_version": source["row_version"]})
    assert successor["source"]["id"] == source["id"] and successor["is_latest"] is True
    successor = action("submit", {"id": successor["id"], "row_version": successor["row_version"], "valid_from": "2027-06-01"})
    approve_request = {"id": successor["id"], "row_version": successor["row_version"], "request_id": str(uuid.uuid4())}
    approved = action("approve", approve_request, "reviewer")
    assert action("approve", approve_request, "reviewer") == approved
    previous = action("read", {"id": source["id"]})
    assert previous["valid_until"] == "2027-06-01" and previous["replacement"]["id"] == approved["id"]
    event = next(event for event in previous["events"] if event["action"] == "supersede")
    assert event["actor_name"] == "PP reviewer" and event["snapshot"]["before"]["valid_until"] is None
    passed("independent approval atomically supersedes an open period with named audit history")

    action("explode", {"id": previous["id"], "row_version": previous["row_version"], "date": "2027-06-01", "quantity": "100"}, structure=True, expected=422, code="22023")
    calculated = action("explode", {"id": approved["id"], "row_version": approved["row_version"], "date": "2027-06-01", "quantity": "100"}, structure=True)
    assert calculated["totals"][0]["numerator"] == "200" and calculated["totals"][0]["denominator"] == "1"
    assert calculated["bom_id"] == approved["id"] and calculated["quantity"] == "100" and calculated["date"] == "2027-06-01"
    action("explode", {"id": approved["id"], "row_version": 0, "date": "2027-06-01", "quantity": "100"}, structure=True, expected=409, code="40001")
    passed("calculation respects the replacement boundary and exact versioned scope")

    preview = success("/api/v1/admin/modules/Maintenance/preview", {}, tokens["author"])
    success("/api/v1/admin/modules/Maintenance/activate", {"modules": preview["modules"]}, tokens["author"])

    def engineering(domain, name, values=None, role="author", expected=200, code=None):
        data = {**(values or {}), "expected_tenant": tenant}
        if name not in ("context", "list", "history", "read", "calculate", "list_plans", "read_plan", "simulate_sales", "simulate_forecast", "publish_bucket", "publish_mps", "list_mps", "read_mps"):
            data.setdefault("request_id", str(uuid.uuid4()))
        status, result = request(f"/api/v1/production/{domain}/{name}", data, tokens[role])
        assert status == expected, (domain, name, status, result)
        if code:
            assert result.get("code") == code, result
        return result

    forecast_only = engineering("forecasts", "simulate_forecast", {
        "id": forecast_id, "site": "HTTP", "product": "P", "date": "2027-03-02"})
    assert forecast_only["sales"] == "0" and forecast_only["residual"] == "7" and forecast_only["demand"] == "7"
    published_forecast_only = engineering("forecasts", "publish_bucket", {
        "id": forecast_id, "site": "HTTP", "product": "P", "date": "2027-03-02", "lines": []})
    assert Decimal(str(published_forecast_only["demand"])) == Decimal("7"), published_forecast_only
    passed("forecast-only simulation and publication work over Java HTTP with Sales disabled")

    summary = engineering("forecasts", "list_plans", role="reader")
    assert len(summary["rows"]) == 2 and summary["rows"][0]["forecast_filename"] == "http-source.csv"
    source_bucket = next(row for row in summary["rows"] if row["sales_line_count"] == 1)
    detail = engineering("forecasts", "read_plan", {"id": source_bucket["id"]}, "reader")
    assert detail["unit"] and detail["forecast_sources"] == [{"ref": "HTTP-SOURCE", "quantity": "5"}]
    assert detail["sales_lines"] == [{"id": source_line, "remaining": "4"}]
    assert request("/api/v1/production/forecasts/read_plan", {"expected_tenant": other_tenant, "id": detail["id"]}, tokens["outsider"])[0] == 403
    passed("read-only demand plan summary and on-demand source detail retain units and tenant scope over Java HTTP")
    mps = engineering("forecasts", "publish_mps", {"forecast_id": forecast_id})
    assert mps["complete"] is True and mps["expected_bucket_count"] == mps["published_bucket_count"] == 2
    mps_history = engineering("forecasts", "list_mps", role="reader")
    mps_detail = engineering("forecasts", "read_mps", {"id": mps["id"]}, "reader")
    assert len(mps_history["rows"]) == 1 and len(mps_detail["buckets"]) == 2
    assert mps_detail["buckets"][0]["demand_quantity"] == "5" and mps_detail["buckets"][0]["unit"]
    assert mps_detail["buckets"][0]["sales_line_count"] == 1 and mps_detail["buckets"][1]["sales_line_count"] == 0
    assert all(bucket["forecast_source_count"] == 1 for bucket in mps_detail["buckets"])
    assert request("/api/v1/production/forecasts/read_mps", {"expected_tenant": other_tenant, "id": mps["id"]}, tokens["outsider"])[0] == 403
    passed("grouped MPS snapshot and bucket detail preserve coverage, unit and tenant scope over Java HTTP")

    work_center = success("/api/v1/maintenance/actions/maintenance", {"_action": "save_work_center", "_data": {
        "expected_tenant_id": tenant, "request_id": str(uuid.uuid4()), "code": "WC-HTTP", "name": "HTTP work center",
        "hours_per_day": 8, "headcount": 1}}, tokens["author"])["work_center"]
    bound = engineering("resources", "bind", {"site_id": site, "work_center_id": work_center["id"], "source_version": work_center["version"]})
    assert bound["source_snapshot"]["id"] == work_center["id"] and bound["availability"] == "UNKNOWN" and bound["usable"] is True
    passed("Maintenance API creates the source reused by the explicit production site binding")
    engineering("resources", "bind", {"site_id": site, "work_center_id": work_center["id"], "source_version": 1}, "reader", 403, "42501")
    read_context = engineering("resources", "context", role="reader")
    assert read_context["can_manage"] is False and read_context["work_centers"] == [] and len(read_context["bindings"]) == 1
    passed("resource reader sees validated bindings without receiving Maintenance administration")
    routing_input = {"source_bom_id": approved["id"], "source_bom_version": approved["row_version"], "name": "HTTP routing",
                     "operations": [{"name": "Assemble", "binding_id": bound["id"], "binding_version": bound["row_version"],
                                     "setup_minutes": "9007199254740993.123456789", "run_minutes": "0.000000001"}]}
    routing_key = str(uuid.uuid4())
    routing = engineering("routings", "create", {**routing_input, "request_id": routing_key})
    listed = engineering("routings", "list")
    assert any(row["id"] == routing["id"] for row in listed["rows"])
    assert routing["source_bom_snapshot"]["id"] == approved["id"] and routing["base_quantity"] == approved["base_quantity"]
    assert routing["operations"][0]["setup_minutes"] == "9007199254740993.123456789" and routing["operations"][0]["position"] == 10
    assert engineering("routings", "create", {**routing_input, "request_id": routing_key}) == routing
    passed("routing API inherits approved BOM values and replays exact operation time strings")
    time_result = engineering("routings", "calculate", {"id": routing["id"], "row_version": routing["row_version"], "quantity": "1"}, "reader")
    assert time_result["total_minutes"] == {"numerator": "900719925474099312345679", "denominator": "100000000"}
    assert time_result["routing_id"] == routing["id"] and time_result["availability"] == "UNKNOWN"
    engineering("routings", "calculate", {"id": routing["id"], "row_version": 0, "quantity": "1"}, expected=409, code="40001")
    passed("routing reader calculates exact fixed plus proportional minutes with version conflict recovery")
    engineering("routings", "create", routing_input, "reader", 403, "42501")
    assert request("/api/v1/production/routings/read", {"expected_tenant": other_tenant, "id": routing["id"]}, tokens["outsider"])[0] == 403
    passed("routing writes and cross-company document reads remain forbidden")
    changed = success("/api/v1/maintenance/actions/maintenance", {"_action": "save_work_center", "_data": {
        "expected_tenant_id": tenant, "request_id": str(uuid.uuid4()), "id": work_center["id"], "expected_version": work_center["version"],
        "name": "Changed HTTP work center"}}, tokens["author"])["work_center"]
    engineering("routings", "calculate", {"id": routing["id"], "row_version": routing["row_version"], "quantity": "1"}, expected=409, code="55000")
    bound = engineering("resources", "bind", {"site_id": site, "work_center_id": changed["id"], "source_version": changed["version"], "row_version": bound["row_version"]})
    engineering("routings", "save", {"id": routing["id"], "row_version": routing["row_version"], "name": routing["name"],
                                      "operations": routing_input["operations"]}, expected=409, code="40001")
    passed("Maintenance changes invalidate routing calculation and require explicit source acceptance")
    operations = [{**routing_input["operations"][0], "binding_version": bound["row_version"]}]
    saved_routing = engineering("routings", "save", {"id": routing["id"], "row_version": routing["row_version"], "name": "Validated HTTP routing", "operations": operations})
    assert saved_routing["row_version"] == 2 and saved_routing["operations"][0]["resource_snapshot"]["name"] == "Changed HTTP work center"
    history = engineering("routings", "read", {"id": routing["id"]})
    assert len(history["events"]) == 2 and history["events"][0]["actor_name"] == "PP author"
    passed("routing save records the accepted resource snapshot and named audit")

    submitted_routing = engineering("routings", "submit", {"id": routing["id"], "row_version": saved_routing["row_version"],
        "valid_from": "2027-01-01", "valid_until": "2028-01-01"})
    engineering("routings", "save", {"id": routing["id"], "row_version": submitted_routing["row_version"], "name": "Forbidden edit", "operations": operations}, expected=409, code="55000")
    engineering("routings", "approve", {"id": routing["id"], "row_version": submitted_routing["row_version"]}, expected=403, code="42501")
    passed("routing submission freezes content and preparation alone does not grant approval")
    routing_approval_key = str(uuid.uuid4())
    approved_routing = engineering("routings", "approve", {"id": routing["id"], "row_version": submitted_routing["row_version"], "request_id": routing_approval_key}, "reviewer")
    assert approved_routing["state"] == "approved" and approved_routing["approved_by_name"] == "PP reviewer"
    assert engineering("routings", "approve", {"id": routing["id"], "row_version": submitted_routing["row_version"], "request_id": routing_approval_key}, "reviewer") == approved_routing
    passed("independent routing approval and exact replay preserve the named decision")
    template_input = {"template_id": approved_routing["id"], "template_version": approved_routing["row_version"],
                      "source_bom_id": approved["id"], "source_bom_version": approved["row_version"], "request_id": str(uuid.uuid4())}
    copied = engineering("routings", "create_from_template", template_input)
    assert copied["id"] != approved_routing["id"] and copied["code"] != approved_routing["code"] and copied["state"] == "draft"
    assert copied["operations"][0]["setup_minutes"] == approved_routing["operations"][0]["setup_minutes"]
    assert engineering("routings", "create_from_template", template_input) == copied
    trace = engineering("routings", "read", {"id": copied["id"]})["events"][0]["snapshot"]["template_source"]
    assert trace["id"] == approved_routing["id"] and trace["operations"][0]["id"] == approved_routing["operations"][0]["id"]
    passed("an approved routing template creates an independent draft with precise times and source history over HTTP")
    revised_routing = engineering("routings", "revise", {"id": routing["id"], "row_version": approved_routing["row_version"]})
    assert revised_routing["revision"] == 2 and revised_routing["source_id"] == routing["id"] and revised_routing["operations"][0]["setup_minutes"] == "9007199254740993.123456789"
    revised_routing = engineering("routings", "submit", {"id": revised_routing["id"], "row_version": revised_routing["row_version"], "valid_from": "2027-06-01", "valid_until": "2029-01-01"})
    engineering("routings", "approve", {"id": revised_routing["id"], "row_version": revised_routing["row_version"]}, "reviewer", 422, "22023")
    assert engineering("routings", "read", {"id": routing["id"]})["valid_until"] == "2028-01-01"
    passed("routing revision reuses exact times but cannot silently overlap or close its source period")

    version_input = {"bom_id": approved["id"], "bom_version": approved["row_version"],
                     "routing_id": approved_routing["id"], "routing_version": approved_routing["row_version"],
                     "lot_min": "0.000000001", "lot_max": "9007199254740993.123456789"}
    version = engineering("versions", "create", version_input)
    assert version["code"] == "VER-000001" and version["valid_from"] == "2027-06-01" and version["valid_until"] == "2028-01-01"
    assert version["lot_min"] == "0.000000001" and version["lot_max"] == "9007199254740993.123456789"
    assert version["source_snapshot"]["routing"]["operations"][0]["setup_minutes"] == "9007199254740993.123456789"
    passed("production version inherits source intersection and preserves exact lot bounds and snapshots")
    engineering("versions", "create", version_input, "reader", 403, "42501")
    assert request("/api/v1/production/versions/read", {"expected_tenant": other_tenant, "id": version["id"]}, tokens["outsider"])[0] == 403
    engineering("versions", "calculate", {"id": version["id"], "row_version": 1, "date": "2027-07-01", "quantity": "1"}, expected=409, code="55000")
    passed("version writes, cross-company reads and calculation of drafts are refused")
    version = engineering("versions", "submit", {"id": version["id"], "row_version": 1})
    engineering("versions", "save", {**version_input, "id": version["id"], "row_version": 2}, expected=409, code="55000")
    version_approval = {"id": version["id"], "row_version": 2, "request_id": str(uuid.uuid4())}
    version = engineering("versions", "approve", version_approval, "reviewer")
    assert version["check"]["selectable"] is True and version["approved_by_name"] == "PP reviewer"
    assert engineering("versions", "approve", version_approval, "reviewer") == version
    passed("production version is frozen, independently approved and exactly replayable")
    combined = engineering("versions", "calculate", {"id": version["id"], "row_version": 3, "date": "2027-07-01", "quantity": "1"}, "reader")
    assert combined["requirements"]["totals"][0]["numerator"] == "2" and combined["requirements"]["totals"][0]["item_name"] == "C"
    assert combined["times"]["total_minutes"] == time_result["total_minutes"] and combined["version"]["id"] == version["id"]
    engineering("versions", "calculate", {"id": version["id"], "row_version": 3, "date": "2028-01-01", "quantity": "1"}, expected=422, code="22023")
    passed("version report binds the same quantity and business date to exact materials and minutes")
    version = engineering("versions", "deactivate", {"id": version["id"], "row_version": 3, "reason": "HTTP explicit withdrawal"}, "reviewer")
    assert version["active"] is False and version["check"]["selectable"] is False
    engineering("versions", "calculate", {"id": version["id"], "row_version": 4, "date": "2027-07-01", "quantity": "1"}, expected=409, code="55000")
    assert engineering("versions", "read", {"id": version["id"]})["events"][-1]["snapshot"]["reason"] == "HTTP explicit withdrawal"
    passed("reasoned version withdrawal retains history and removes calculation eligibility")

    status, _ = request("/api/v1/admin/modules/Inventory/deactivate", {}, tokens["author"])
    assert status == 422
    success("/api/v1/admin/modules/Production/deactivate", {}, tokens["author"])
    assert request("/api/v1/production/boms/context", {"expected_tenant": tenant}, tokens["author"])[0] == 403
    passed("dependency removal and inactive-module access remain enforced")

    # Logout closes this API test session only, not any demo browser account.
    assert request("/auth/v1/logout", {}, tokens["reader"])[0] in (200,204)
    assert request("/api/v1/authorizations/me", token=tokens["reader"])[0] == 401
    passed("local logout invalidates subsequent use of the closed session")
    out = ROOT / ".tmp_pp_test/qerp_pp_qualification/http.json"
    out.write_text(json.dumps({"base": BASE, "database": DB, "checks": checks, "count": len(checks)}, indent=2), encoding="utf-8")
    print(f"{len(checks)} HTTP scenarios passed. Synthetic fixtures remain only in qualification.")


if __name__ == "__main__":
    main()
