"""Exercise concurrent PP transactions on qerp_pp_qualification only (port 55438).

Fixtures are synthetic and committed so separate connections can observe them.
They never touch the demo database qerp_pp_test. Results go to .tmp_pp_test.
"""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import runpy
import subprocess
import time
import uuid

ROOT = Path(__file__).resolve().parents[2]
helper = runpy.run_path(str(ROOT / "scripts/schema/test-production-isolated.py"))
ENV = helper["ENV"]
COMMAND = helper["PSQL"].copy()
COMMAND[COMMAND.index("-d") + 1] = "qerp_pp_qualification"
OUT = ROOT / ".tmp_pp_test/qerp_pp_qualification"


def execute(sql):
    return subprocess.run(COMMAND, input="\\set VERBOSITY verbose\n" + sql, env=ENV, cwd=ROOT,
                          capture_output=True, text=True, encoding="utf-8", timeout=30)


def checked(sql):
    result = execute(sql)
    if result.returncode:
        raise AssertionError(result.stderr)
    return result.stdout.strip()


def result_document(result):
    if result.returncode:
        match = re.search(r"ERROR:\s+([0-9A-Z]{5}):", result.stderr)
        return {"error": match[1] if match else "unknown", "detail": result.stderr}
    values = [line.removeprefix("PP_RESULT:") for line in result.stdout.splitlines() if line.startswith("PP_RESULT:")]
    if not values:
        raise AssertionError("No PP result in " + result.stdout)
    return json.loads(values[-1])


def sql_call(action, payload, structure=False):
    function = "production_bom_structure" if structure else "production_bom"
    value = json.dumps(payload).replace("'", "''")
    return f"SELECT 'PP_RESULT:'||public.{function}('{action}','{value}'::jsonb)::text;"


def forecast_sql_call(action, payload):
    value = json.dumps(payload).replace("'", "''")
    return f"SELECT 'PP_RESULT:'||public.production_forecast('{action}','{value}'::jsonb)::text;"


def transaction(actor, sql, application="pp-race", prelock=None, advisory_lock=None):
    lock = f"SELECT id FROM public.tenants WHERE id='{prelock}' FOR UPDATE; SELECT pg_sleep(2);" if prelock else ""
    if advisory_lock:
        lock = f"SELECT pg_advisory_xact_lock(hashtextextended('{advisory_lock}',0)); SELECT pg_sleep(2);"
    return f"""BEGIN;
SELECT set_config('application_name','{application}',true);
SELECT set_config('request.jwt.claims','{{"sub":"{actor}"}}',true);
{lock}
SET LOCAL ROLE authenticated;
{sql}
COMMIT;"""


def wait_for(application, event):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        count = checked(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='{application}' AND {event};")
        if count == "1":
            return
        time.sleep(0.03)
    raise AssertionError("Did not observe expected server state: " + application + " " + event)


def race(actor, tenant, first, second, advisory_lock=None):
    tag = uuid.uuid4().hex[:12]
    first_name, second_name = "pp-first-" + tag, "pp-second-" + tag
    process = subprocess.Popen(COMMAND, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               env=ENV, cwd=ROOT, text=True, encoding="utf-8")
    try:
        process.stdin.write("\\set VERBOSITY verbose\n" + transaction(actor, first, first_name,
                                                                      advisory_lock=advisory_lock) if advisory_lock
                            else "\\set VERBOSITY verbose\n" + transaction(actor, first, first_name, tenant))
        process.stdin.close()
        process.stdin = None
        wait_for(first_name, "wait_event='PgSleep'")
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(execute, transaction(actor, second, second_name))
            wait_for(second_name, "wait_event_type='Lock'")
            first_out, first_err = process.communicate(timeout=20)
            second_result = pending.result(timeout=20)
        return (result_document(subprocess.CompletedProcess(COMMAND, process.returncode, first_out, first_err)),
                result_document(second_result))
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate()


def main():
    assert checked("SELECT current_database(),inet_server_port();") == "qerp_pp_qualification|5432"
    tenant, second_tenant, actor, other_actor, reviewer, review_role, site, other_site, item, component, other_item, other_component = [str(uuid.uuid4()) for _ in range(12)]
    customer, sales_order, sales_line, sales_line2 = [str(uuid.uuid4()) for _ in range(4)]
    fixture = f"""BEGIN;
INSERT INTO public.tenants(id,name,currency) VALUES ('{tenant}','PP concurrency synthetic','XOF'),('{second_tenant}','PP independent tenant synthetic','XOF');
UPDATE public.company_setup SET status='complete' WHERE tenant_id IN ('{tenant}','{second_tenant}');
INSERT INTO auth.users(id) VALUES('{actor}'),('{other_actor}'),('{reviewer}');
INSERT INTO public.profiles(id,tenant_id,full_name) VALUES('{actor}','{tenant}','PP author'),('{other_actor}','{second_tenant}','Other author'),('{reviewer}','{tenant}','PP reviewer');
INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id)
SELECT v.user_id::uuid,r.id,r.tenant_id FROM (VALUES('{actor}','{tenant}'),('{other_actor}','{second_tenant}')) v(user_id,tenant_id)
JOIN public.erp_roles r ON r.tenant_id=v.tenant_id::uuid AND r.code='admin';
INSERT INTO public.erp_roles(id,tenant_id,name) VALUES('{review_role}','{tenant}','Concurrency reviewer');
INSERT INTO public.erp_role_permissions(role_id,permission_code) VALUES('{review_role}','production.read'),('{review_role}','production.approve');
INSERT INTO public.user_role_assignments(user_id,role_id,tenant_id) VALUES('{reviewer}','{review_role}','{tenant}');
INSERT INTO public.tenant_modules(tenant_id,module_name,status)
SELECT t::uuid,m,'active' FROM (VALUES('{tenant}'),('{second_tenant}')) ts(t) CROSS JOIN (VALUES('Production'),('Inventory')) ms(m)
ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
INSERT INTO public.tenant_modules(tenant_id,module_name,status) VALUES('{tenant}','Sales','active')
ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
INSERT INTO public.core_sites(id,tenant_id,code,name,timezone,created_by) VALUES('{site}','{tenant}','RACE','Race site','UTC','{actor}'),('{other_site}','{second_tenant}','RACE','Other race site','UTC','{other_actor}');
INSERT INTO public.items(id,tenant_id,code,name,unit_id,procurement_mode)
SELECT v.id::uuid,v.tenant_id::uuid,v.code,v.code,u.id,v.mode FROM
(VALUES('{item}','{tenant}','P','manufactured'),('{component}','{tenant}','C','purchased'),('{other_item}','{second_tenant}','P','manufactured'),('{other_component}','{second_tenant}','C','purchased')) v(id,tenant_id,code,mode)
CROSS JOIN LATERAL (SELECT id FROM public.inventory_units WHERE tenant_id=v.tenant_id::uuid ORDER BY code LIMIT 1) u;
INSERT INTO public.customers(id,tenant_id,name) VALUES('{customer}','{tenant}','PP race customer');
INSERT INTO public.sales_orders(id,tenant_id,so_number,customer_id,order_date,status,created_by)
VALUES('{sales_order}','{tenant}','PP-RACE-SO','{customer}','2034-12-01','confirmed','{actor}');
INSERT INTO public.so_lines(id,so_id,item_id,description,quantity,quantity_delivered)
VALUES('{sales_line}','{sales_order}','{item}','PP race demand one',10,0),('{sales_line2}','{sales_order}','{item}','PP race demand two',10,0);
COMMIT;"""
    checked(fixture)
    results = []

    def passed(label):
        print("PASS", label, flush=True)
        results.append(label)

    def create_payload(t=tenant, s=site, p=item, c=component):
        return {"expected_tenant": t, "request_id": str(uuid.uuid4()), "site_id": s, "item_id": p,
                "base_quantity": "1", "lines": [{"item_id": c, "quantity": "2"}]}

    def call(action, payload, who=actor):
        value = result_document(execute(transaction(who, sql_call(action, payload))))
        assert "error" not in value, value
        return value

    payload = create_payload()
    left, right = race(actor, tenant, sql_call("create", payload), sql_call("create", payload))
    assert left == right and "id" in left, (left, right)
    assert checked(f"SELECT count(*) FROM public.production_bom_events WHERE tenant_id='{tenant}' AND bom_id='{left['id']}' AND action='create';") == "1"
    passed("simultaneous identical create requests produce one document and one audit event")

    payload2 = create_payload()
    changed = {**payload2, "base_quantity": "2"}
    left2, right2 = race(actor, tenant, sql_call("create", payload2), sql_call("create", changed))
    assert "id" in left2 and right2.get("error") == "22023", (left2, right2)
    passed("simultaneous conflicting reuse of a request key is refused")

    save = {"expected_tenant": tenant, "id": left["id"], "row_version": left["row_version"], "request_id": str(uuid.uuid4()),
            "base_quantity": "1", "lines": [{"item_id": component, "quantity": "3"}]}
    other_save = {**save, "request_id": str(uuid.uuid4()), "lines": [{"item_id": component, "quantity": "4"}]}
    saved, refused = race(actor, tenant, sql_call("save", save), sql_call("save", other_save))
    assert saved.get("row_version") == 2 and refused.get("error") == "40001", (saved, refused)
    assert checked(f"SELECT quantity::integer FROM public.production_bom_lines WHERE bom_id='{left['id']}';") == "3"
    passed("two saves from the same version commit one edit and expose the stale write")

    payloads = [create_payload() for _ in range(8)]
    with ThreadPoolExecutor(max_workers=8) as pool:
        documents = list(pool.map(lambda data: call("create", data), payloads))
    assert len({doc["id"] for doc in documents}) == 8 and len({doc["code"] for doc in documents}) == 8
    passed("eight concurrent creates receive distinct server numbers")

    approved_candidates = []
    for _ in range(2):
        draft = call("create", create_payload())
        approved_candidates.append(call("submit", {"expected_tenant": tenant, "id": draft["id"], "row_version": draft["row_version"],
                                                     "request_id": str(uuid.uuid4()), "valid_from": "2050-01-01", "valid_until": "2051-01-01"}))
    approvals = [{"expected_tenant": tenant, "request_id": str(uuid.uuid4()), "id": doc["id"], "row_version": doc["row_version"]} for doc in approved_candidates]
    approved, overlap = race(reviewer, tenant, sql_call("approve", approvals[0]), sql_call("approve", approvals[1]))
    assert approved.get("state") == "approved" and overlap.get("error") == "22023", (approved, overlap)
    assert checked(f"SELECT count(*) FROM public.production_boms WHERE tenant_id='{tenant}' AND state='approved';") == "1"
    passed("simultaneous overlapping approvals cannot release two applicable revisions")

    revision = {"expected_tenant": tenant, "id": approved["id"], "row_version": approved["row_version"], "request_id": str(uuid.uuid4())}
    successor, branch = race(actor, tenant, sql_call("revise", revision), sql_call("revise", {**revision, "request_id": str(uuid.uuid4())}))
    assert successor.get("source_id") == approved["id"] and branch.get("error") == "55000", (successor, branch)
    assert checked(f"SELECT count(*) FROM public.production_boms WHERE source_id='{approved['id']}';") == "1"
    passed("simultaneous revision requests cannot fork the approved source")

    unit = checked(f"SELECT unit_id FROM public.items WHERE tenant_id='{tenant}' AND id='{item}';")
    forecast_request = {"expected_tenant": tenant, "request_id": str(uuid.uuid4()), "filename": "race.csv", "lines": [
        {"ref": "RACE-1", "site_id": site, "site": "RACE", "item_id": item, "product": "P", "unit_id": unit,
         "date": "2035-01-01", "quantity": "5"},
        {"ref": "RACE-2", "site_id": site, "site": "RACE", "item_id": item, "product": "P", "unit_id": unit,
         "date": "2035-01-02", "quantity": "5"},
    ]}
    forecast = result_document(execute(transaction(actor, forecast_sql_call("save", forecast_request))))
    assert "id" in forecast, forecast
    selected = [{"id": sales_line, "remaining": "10"}]
    first_bucket = {"expected_tenant": tenant, "id": forecast["id"], "site": "RACE", "product": "P", "date": "2035-01-01", "lines": selected}
    second_bucket = {**first_bucket, "date": "2035-01-02"}
    first_plan, duplicate_plan = race(actor, tenant, forecast_sql_call("publish_bucket", first_bucket),
                                      forecast_sql_call("publish_bucket", second_bucket),
                                      advisory_lock=f"pp-plan-version:{tenant}")
    assert "version" in first_plan and duplicate_plan.get("error") == "55000", (first_plan, duplicate_plan)
    assert checked(f"SELECT count(*) FROM public.production_demand_plans p, LATERAL jsonb_array_elements(p.simulation->'lines') l WHERE p.tenant_id='{tenant}' AND p.forecast_id='{forecast['id']}' AND l->>'id'='{sales_line}';") == "1"
    passed("concurrent forecast buckets cannot consume the same sales line twice")

    mps_payload = {"expected_tenant": tenant, "forecast_id": forecast["id"]}
    mps_call = forecast_sql_call("publish_mps", mps_payload)
    first_mps, replay_mps = race(actor, tenant, mps_call, mps_call, advisory_lock=f"pp-mps:{tenant}")
    assert first_mps.get("version") == replay_mps.get("version") == 1 and first_mps.get("id") == replay_mps.get("id"), (first_mps, replay_mps)
    assert checked(f"SELECT count(*) FROM public.production_mps_releases WHERE tenant_id='{tenant}' AND forecast_id='{forecast['id']}';") == "1"
    passed("concurrent identical MPS snapshot requests create one immutable release")

    def save_one_forecast(date, ref):
        body = {"expected_tenant": tenant, "request_id": str(uuid.uuid4()), "filename": ref + ".csv", "lines": [
            {"ref": ref, "site_id": site, "site": "RACE", "item_id": item, "product": "P", "unit_id": unit,
             "date": date, "quantity": "5"}]}
        saved = result_document(execute(transaction(actor, forecast_sql_call("save", body))))
        assert "id" in saved, saved
        return {"expected_tenant": tenant, "id": saved["id"], "site": "RACE", "product": "P", "date": date,
                "lines": [{"id": sales_line2, "remaining": "10"}]}

    third_bucket = save_one_forecast("2035-02-01", "RACE-3")
    fourth_bucket = save_one_forecast("2035-02-02", "RACE-4")
    third_plan, fourth_plan = race(actor, tenant, forecast_sql_call("publish_bucket", third_bucket),
                                   forecast_sql_call("publish_bucket", fourth_bucket),
                                   advisory_lock=f"pp-plan-version:{tenant}")
    assert {third_plan.get("version"), fourth_plan.get("version")} == {2, 3}, (third_plan, fourth_plan)
    passed("concurrent publications from separate forecasts receive distinct tenant-wide versions")

    third_mps = {"expected_tenant": tenant, "forecast_id": third_bucket["id"]}
    fourth_mps = {"expected_tenant": tenant, "forecast_id": fourth_bucket["id"]}
    third_release, fourth_release = race(actor, tenant, forecast_sql_call("publish_mps", third_mps),
                                         forecast_sql_call("publish_mps", fourth_mps),
                                         advisory_lock=f"pp-mps:{tenant}")
    assert {third_release.get("version"), fourth_release.get("version")} == {2, 3}, (third_release, fourth_release)
    passed("concurrent MPS releases from separate forecasts receive distinct tenant-wide versions")

    tag = "pp-independent-" + uuid.uuid4().hex[:12]
    process = subprocess.Popen(COMMAND, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=ENV,
                               cwd=ROOT, text=True, encoding="utf-8")
    try:
        process.stdin.write(transaction(actor, sql_call("create", create_payload()), tag, tenant))
        process.stdin.close()
        process.stdin = None
        wait_for(tag, "wait_event='PgSleep'")
        independent = call("create", create_payload(second_tenant, other_site, other_item, other_component), other_actor)
        assert independent["tenant_id"] == second_tenant and process.poll() is None
        stdout, stderr = process.communicate(timeout=20)
        assert process.returncode == 0, stderr
        assert result_document(subprocess.CompletedProcess(COMMAND, 0, stdout, stderr))["tenant_id"] == tenant
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate()
    passed("one tenant's write lock does not block another tenant's document")

    OUT.mkdir(exist_ok=True)
    (OUT / "concurrency.json").write_text(json.dumps({"checks": results, "count": len(results),
                                                     "database": "qerp_pp_qualification", "synthetic_fixture_tenant": tenant}, indent=2), encoding="utf-8")
    print(f"{len(results)} concurrency scenarios passed; synthetic fixtures remain only in the qualification database.")


if __name__ == "__main__":
    main()
