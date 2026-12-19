"""Append the VS-02 demonstration using normal local APIs, preserving existing documents.

Only the fixed synthetic demo company on 8098/8099 is accepted. Never edits a BOM,
existing work center, binding or routing. Maintenance activation is local only.
"""
import argparse
from fractions import Fraction
import json
import uuid

TENANT = "71000000-0000-4000-8000-000000000001"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qualification", action="store_true")
    args = parser.parse_args()
    # Use fixed local endpoints, never a caller-supplied database or URL.
    import urllib.request
    base = "http://127.0.0.1:8099" if args.qualification else "http://127.0.0.1:8098"

    def request(path, data=None, token=None):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        req = urllib.request.Request(base + path, data=json.dumps(data).encode() if data is not None else None, headers=headers)
        with urllib.request.urlopen(req, timeout=30) as response:
            return json.load(response)

    identity = request("/auth/v1/token?grant_type=password", {"email": "preparateur@pp.test", "password": "DemoPP2026!"})
    token = identity["access_token"]
    assert request("/api/v1/company/setup", token=token)["tenant_id"] == TENANT
    preview = request("/api/v1/admin/modules/Maintenance/preview", {}, token)
    request("/api/v1/admin/modules/Maintenance/activate", {"modules": preview["modules"]}, token)

    def maintenance(action, data=None):
        return request("/api/v1/maintenance/actions/maintenance", {"_action": action, "_data": {
            **(data or {}), "expected_tenant_id": TENANT,
            **({"request_id": str(uuid.uuid4())} if not action.startswith("read_") else {})}}, token)

    def production(domain, action, data=None):
        return request(f"/api/v1/production/{domain}/{action}", {**(data or {}), "expected_tenant": TENANT,
            **({"request_id": str(uuid.uuid4())} if action in ("create", "bind") else {})}, token)

    engineering = maintenance("read_engineering")
    work_center = next((w for w in engineering["work_centers"] if w["code"] == "PP-ASSEMBLAGE"), None)
    if not work_center:
        work_center = maintenance("save_work_center", {"code": "PP-ASSEMBLAGE", "name": "Assemblage Production", "hours_per_day": 8, "headcount": 1})["work_center"]
    resources = production("resources", "context")
    binding = next((b for b in resources["bindings"] if b["work_center_id"] == work_center["id"]), None)
    routing_context = production("routings", "context")
    # These approved BOMs were created by the preceding demo; no user BOM is modified.
    source = max((s for s in routing_context["sources"] if s["code"] == "BOM-000001"), key=lambda s: s["revision"], default=None)
    if not source:
        raise SystemExit("No approved demo BOM available. Existing data preserved; complete its approval first.")
    if not binding:
        binding = production("resources", "bind", {"site_id": source["site_id"], "work_center_id": work_center["id"],
            "source_version": work_center["version"], "calendar_version": next(w["calendar_version"] for w in resources["work_centers"] if w["id"] == work_center["id"])})
    if not binding["usable"] or binding["site_id"] != source["site_id"]:
        raise SystemExit("Existing resource binding requires explicit validation. It was preserved.")
    rows = []
    after = None
    while True:
        page = production("routings", "list", {"after": after} if after else {})["rows"]
        rows.extend(page)
        if len(page) < 100:
            break
        after = {"code": page[-1]["code"], "id": page[-1]["id"]}
    name = "Gamme demonstration assemblage"
    routing = next((r for r in rows if r["name"] == name), None)
    if not routing:
        routing = production("routings", "create", {"source_bom_id": source["id"], "source_bom_version": source["row_version"], "name": name,
            "operations": [{"name": "Assembler le sous-ensemble", "binding_id": binding["id"], "binding_version": binding["row_version"], "setup_minutes": "30", "run_minutes": "2"}]})
        result = production("routings", "calculate", {"id": routing["id"], "row_version": routing["row_version"], "quantity": "100"})
        expected = Fraction(30) + Fraction(2) * 100 / Fraction(source["base_quantity"])
        actual = Fraction(int(result["total_minutes"]["numerator"]), int(result["total_minutes"]["denominator"]))
        assert actual == expected
        print("New routing verified independently:", str(actual), "minutes for 100 units.")
    else:
        preserved = production("routings", "read", {"id": routing["id"]})
        if any(not operation["resource_valid"] for operation in preserved["operations"]):
            raise SystemExit("Existing routing needs explicit resource validation. It was preserved.")
        print("Existing routing preserved; no content was overwritten.")
    print("Engineering demo ready:", routing["code"], "; existing BOMs and documents preserved.")
    print("Frontend:", "http://localhost:8089" if args.qualification else "http://localhost:8088", "/production/master-data?tab=routings", sep="")


if __name__ == "__main__":
    main()
