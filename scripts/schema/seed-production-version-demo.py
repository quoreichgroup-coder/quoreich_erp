"""Create and qualify one reproducible production version on the local disposable demo."""
import json
import uuid
from urllib.request import Request, urlopen

TENANT = "71000000-0000-4000-8000-000000000001"
BASE = "http://127.0.0.1:8098"


def request(path, data, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    with urlopen(Request(BASE + path, data=json.dumps(data).encode(), headers=headers), timeout=30) as response:
        return json.load(response)


def main():
    def login(email):
        return request("/auth/v1/token?grant_type=password", {"email": email, "password": "DemoPP2026!"})["access_token"]

    preparer, reviewer = login("preparateur@pp.test"), login("approbateur@pp.test")

    def production(domain, action, data, token=preparer):
        payload = {**data, "expected_tenant": TENANT}
        if action in ("create", "submit", "approve"):
            payload["request_id"] = str(uuid.uuid5(uuid.UUID(TENANT), f"version-demo-01/{domain}/{action}"))
        return request(f"/api/v1/production/{domain}/{action}", payload, token)

    context = production("routings", "context", {})
    bom = next(b for b in context["sources"] if b["code"] == "BOM-000001" and b["revision"] == 1)
    binding = next(b for b in context["bindings"] if b["usable"] and b["site_id"] == bom["site_id"]
                   and b["source_snapshot"]["code"] == "PP-ASSEMBLAGE")
    routing = production("routings", "create", {
        "name": "Assemblage – exemple de version productive", "source_bom_id": bom["id"],
        "source_bom_version": bom["row_version"], "operations": [{"name": "Assembler le sous-ensemble",
            "binding_id": binding["id"], "binding_version": binding["row_version"], "setup_minutes": "30", "run_minutes": "2"}]})

    def approve(domain, doc, **period):
        submitted = production(domain, "submit", {"id": doc["id"], "row_version": doc["row_version"], **period})
        return production(domain, "approve", {"id": submitted["id"], "row_version": submitted["row_version"]}, reviewer)

    routing = approve("routings", routing, valid_from="2027-01-01", valid_until="2028-01-01")
    version = production("versions", "create", {"name": "Assemblage de démonstration", "bom_id": bom["id"],
        "bom_version": bom["row_version"], "routing_id": routing["id"], "routing_version": routing["row_version"]})
    version = approve("versions", version)
    report = production("versions", "calculate", {"id": version["id"], "row_version": version["row_version"],
                                                 "date": "2027-01-01", "quantity": "100"})
    assert report["version"]["id"] == version["id"] and report["requirements"]["totals"]
    print(json.dumps({"version": version["code"], "routing": routing["code"], "date": report["date"],
                      "quantity": report["quantity"], "minutes": report["times"]["total_minutes"],
                      "components": report["requirements"]["totals"]}, ensure_ascii=True))


if __name__ == "__main__":
    main()
