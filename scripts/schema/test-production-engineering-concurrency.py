"""Real concurrent transactions for VS-02 on the qualification DB only (55438).

Reuses the observed-lock harness from VS-01. Synthetic committed fixtures only.
"""
import json
from pathlib import Path
import runpy
import subprocess
import uuid
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parents[2]
harness = runpy.run_path(str(ROOT / "scripts/schema/test-production-concurrency.py"))
checked, race = harness["checked"], harness["race"]


def call(function, action, data):
    body = json.dumps(data).replace("'", "''")
    return f"SELECT 'PP_RESULT:'||public.{function}('{action}','{body}'::jsonb)::text;"


def main():
    assert checked("SELECT current_database(),inet_server_port();") == "qerp_pp_qualification|5432"
    tenant, actor, site, other_site, wc, bom, product, reviewer, review_role = [str(uuid.uuid4()) for _ in range(9)]
    checked(f"""BEGIN;
INSERT INTO public.tenants(id,name,currency) VALUES('{tenant}','PP Engineering concurrency','XOF');
UPDATE public.company_setup SET status='complete' WHERE tenant_id='{tenant}';
INSERT INTO auth.users(id) VALUES('{actor}'),('{reviewer}');
INSERT INTO public.profiles(id,tenant_id,full_name) VALUES('{actor}','{tenant}','Engineering concurrency author'),('{reviewer}','{tenant}','Engineering independent reviewer');
INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
SELECT '{actor}',id,'{tenant}' FROM public.erp_roles WHERE tenant_id='{tenant}' AND code='admin';
INSERT INTO public.erp_roles(id,tenant_id,name) VALUES('{review_role}','{tenant}','Engineering reviewer');
INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES('{review_role}','production.read'),('{review_role}','production.approve');
INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES('{reviewer}','{review_role}','{tenant}');
INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES('{tenant}','Production','active'),('{tenant}','Inventory','active'),('{tenant}','Maintenance','active')
ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by)
VALUES('{site}','{tenant}','RACE-1','Race site one','UTC','{actor}'),('{other_site}','{tenant}','RACE-2','Race site two','UTC','{actor}');
INSERT INTO public.eam_work_centers(id,tenant_id,code,name) VALUES('{wc}','{tenant}','RACE-WC','Race resource');
INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode)
SELECT '{product}','{tenant}','RACE-P','Race product',id,'manufactured' FROM public.inventory_units WHERE tenant_id='{tenant}' ORDER BY code LIMIT 1;
INSERT INTO public.production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from)
SELECT '{bom}','{tenant}','RACE-BOM','{site}','{product}',unit_id,1,'{actor}','{actor}','approved','2027-01-01' FROM public.items WHERE id='{product}';
WITH component AS (
 INSERT INTO public.items(tenant_id,code,name,unit_id,procurement_mode)
 SELECT '{tenant}','RACE-C','Race component',unit_id,'purchased' FROM public.items WHERE id='{product}' RETURNING id,unit_id
) INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity)
 SELECT '{tenant}','{bom}',10,id,unit_id,1 FROM component;
COMMIT;""")
    checks = []

    def passed(label):
        checks.append(label)
        print("PASS", label, flush=True)

    bind = {"expected_tenant": tenant, "request_id": str(uuid.uuid4()), "site_id": site, "work_center_id": wc, "source_version": 1}
    first, replay = race(actor, tenant, call("production_resources", "bind", bind), call("production_resources", "bind", bind))
    assert first == replay and first["row_version"] == 1 and first["usable"] is True, (first, replay)
    assert checked(f"SELECT count(*) FROM public.production_resource_events WHERE tenant_id='{tenant}';") == "1"
    passed("simultaneous identical bindings create one identity and one audit event")
    same_site = {**bind, "request_id": str(uuid.uuid4()), "row_version": 1}
    different_site = {**same_site, "request_id": str(uuid.uuid4()), "site_id": other_site}
    validated, stale = race(actor, tenant, call("production_resources", "bind", same_site), call("production_resources", "bind", different_site))
    assert validated["site_id"] == site and validated["row_version"] == 2 and stale.get("error") == "40001", (validated, stale)
    passed("competing site changes cannot overwrite a binding validated from the same version")
    create = {"expected_tenant": tenant, "request_id": str(uuid.uuid4()), "source_bom_id": bom, "source_bom_version": 1, "name": "Race routing",
              "operations": [{"name": "Prepare", "binding_id": first["id"], "binding_version": 2, "setup_minutes": "1", "run_minutes": "2"}]}
    document, replay = race(actor, tenant, call("production_routing", "create", create), call("production_routing", "create", create))
    assert document == replay and document["state"] == "draft", (document, replay)
    assert checked(f"SELECT count(*) FROM public.production_routing_events WHERE tenant_id='{tenant}';") == "1"
    passed("simultaneous routing retries create one document and one audit event")
    save = {"expected_tenant": tenant, "request_id": str(uuid.uuid4()), "id": document["id"], "row_version": 1,
            "name": "First edit", "operations": create["operations"]}
    saved, stale = race(actor, tenant, call("production_routing", "save", save), call("production_routing", "save", {**save, "request_id": str(uuid.uuid4()), "name": "Lost edit"}))
    assert saved["row_version"] == 2 and stale.get("error") == "40001", (saved, stale)
    assert checked(f"SELECT name FROM public.production_routings WHERE id='{document['id']}';") == "First edit"
    passed("simultaneous routing edits commit one version and expose the stale editor")
    submit = {"expected_tenant": tenant, "request_id": str(uuid.uuid4()), "id": document["id"], "row_version": 2,
              "valid_from": "2027-01-01", "valid_until": "2028-01-01"}
    submitted, stale = race(actor, tenant, call("production_routing", "submit", submit),
                            call("production_routing", "save", {**save, "request_id": str(uuid.uuid4()), "row_version": 2}))
    assert submitted["state"] == "submitted" and stale.get("error") == "40001", (submitted, stale)
    passed("routing submission and content editing serialize without changing submitted operations")
    approve = {"expected_tenant": tenant, "request_id": str(uuid.uuid4()), "id": document["id"], "row_version": 3}
    approved, stale = race(reviewer, tenant, call("production_routing", "approve", approve),
                           call("production_routing", "reject", {**approve, "request_id": str(uuid.uuid4()), "reason": "Concurrent rejection"}))
    assert approved["state"] == "approved" and stale.get("error") == "40001", (approved, stale)
    replay = harness["result_document"](harness["execute"](harness["transaction"](reviewer, call("production_routing", "approve", approve))))
    assert replay == approved
    passed("competing routing review decisions commit once and the successful request replays exactly")
    revise = {"expected_tenant": tenant, "request_id": str(uuid.uuid4()), "id": document["id"], "row_version": 4}
    revision, fork = race(actor, tenant, call("production_routing", "revise", revise),
                          call("production_routing", "revise", {**revise, "request_id": str(uuid.uuid4())}))
    assert revision["revision"] == 2 and revision["source_id"] == document["id"] and fork.get("error") == "55000", (revision, fork)
    passed("concurrent routing revisions cannot fork an approved source")
    version_input = {"expected_tenant": tenant, "request_id": str(uuid.uuid4()), "bom_id": bom, "bom_version": 1,
                     "routing_id": approved["id"], "routing_version": approved["row_version"]}
    version, replay = race(actor, tenant, call("production_version", "create", version_input),
                           call("production_version", "create", version_input))
    assert version == replay and version["code"] == "VER-000001"
    assert checked(f"SELECT count(*) FROM public.production_version_events WHERE tenant_id='{tenant}';") == "1"
    passed("concurrent version creation retries return one numbered document and one audit event")
    target = {"expected_tenant": tenant, "id": version["id"], "row_version": 1, "request_id": str(uuid.uuid4())}
    submitted_version, stale = race(actor, tenant, call("production_version", "submit", target),
        call("production_version", "save", {**version_input, **target, "request_id": str(uuid.uuid4()), "lot_min": "10"}))
    assert submitted_version["state"] == "submitted" and submitted_version["lot_min"] is None and stale.get("error") == "40001"
    passed("concurrent submission prevents a stale editor changing the version lot range")
    decision = {**target, "row_version": submitted_version["row_version"], "request_id": str(uuid.uuid4())}
    approved_version, stale = race(reviewer, tenant, call("production_version", "approve", decision),
        call("production_version", "reject", {**decision, "request_id": str(uuid.uuid4()), "reason": "Second decision"}))
    assert approved_version["check"]["selectable"] is True and stale.get("error") == "40001"
    passed("concurrent version approval and rejection produce one effective decision")
    # Hold the successful PP binding transaction open while Maintenance edits the
    # same source. The edit must wait, then invalidate the recorded provenance.
    tag = "pp-resource-held-" + uuid.uuid4().hex[:12]
    update_tag = "eam-source-wait-" + uuid.uuid4().hex[:12]
    held_bind = {**bind, "request_id": str(uuid.uuid4()), "row_version": 2}
    maintenance_update = {"expected_tenant_id": tenant, "request_id": str(uuid.uuid4()), "id": wc,
                          "expected_version": 1, "name": "Source changed after validation"}
    process = subprocess.Popen(harness["COMMAND"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               env=harness["ENV"], cwd=ROOT, text=True, encoding="utf-8")
    try:
        process.stdin.write(harness["transaction"](actor, call("production_resources", "bind", held_bind) + "SELECT pg_sleep(2);", tag))
        process.stdin.close()
        process.stdin = None
        harness["wait_for"](tag, "wait_event='PgSleep'")
        with ThreadPoolExecutor(max_workers=1) as executor:
            future = executor.submit(harness["execute"], harness["transaction"](actor, call("maintenance", "save_work_center", maintenance_update), update_tag))
            harness["wait_for"](update_tag, "wait_event_type='Lock'")
            stdout, stderr = process.communicate(timeout=15)
            assert process.returncode == 0, stderr
            updated = harness["result_document"](future.result(timeout=15))
        assert updated["work_center"]["version"] == 2, updated
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate()
    result = harness["result_document"](harness["execute"](harness["transaction"](actor,
        call("production_resources", "context", {"expected_tenant": tenant}))))
    resource = result["bindings"][0]
    assert resource["source_snapshot"]["version"] == 1 and resource["current_source"]["version"] == 2
    assert resource["source_changed"] is True and resource["usable"] is False
    passed("concurrent Maintenance edits wait for PP validation and then expose source drift without deadlock")
    out = ROOT / ".tmp_pp_test/qerp_pp_qualification/engineering-concurrency.json"
    out.write_text(json.dumps({"database": "qerp_pp_qualification", "checks": checks, "count": len(checks)}, indent=2), encoding="utf-8")
    print(f"{len(checks)} VS-02 concurrency scenarios passed.")


if __name__ == "__main__":
    main()
