"""Rebuild schema from a Git snapshot plus local PP migrations, then qualify PP.

Only connects to the disposable database on 127.0.0.1:55438. No real data is read.
Start it with: docker compose -f infra/compose.pp-test.yml up -d --wait
Run: python scripts/schema/test-production-isolated.py --prepare
Repeat qualification: python scripts/schema/test-production-isolated.py
Reset: docker compose -f infra/compose.pp-test.yml down
"""

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import zipfile

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / ".tmp_pp_test"
ENV = os.environ.copy()
for key in ("PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE"):
    ENV.pop(key, None)
ENV.update(PGHOST="127.0.0.1", PGPORT="55438", PGDATABASE="qerp_pp_test",
           PGUSER="postgres", PGPASSWORD="pp-test-only", PGSSLMODE="disable",
           PGCONNECT_TIMEOUT="5", PGCLIENTENCODING="UTF8", PGOPTIONS="")
PSQL = ["psql", "-X", "-w", "-h", "127.0.0.1", "-p", "55438",
        "-U", "postgres", "-d", "qerp_pp_test", "-v", "ON_ERROR_STOP=1", "-At"]


def psql(sql, database="qerp_pp_test"):
    command = PSQL.copy()
    command[command.index("-d") + 1] = database
    return subprocess.run(command, input=sql, env=ENV, cwd=ROOT,
                          capture_output=True, text=True, encoding="utf-8", timeout=300)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare", action="store_true", help="Initialize an empty test database")
    parser.add_argument("--base-ref", default="origin/main")
    parser.add_argument("--database", choices=("qerp_pp_test", "qerp_pp_qualification"), default="qerp_pp_test")
    parser.add_argument("--apply-pending-pp", action="store_true", help="Apply only new local PP migrations after the pinned manifest")
    args = parser.parse_args()
    out = OUT if args.database == "qerp_pp_test" else OUT / args.database
    out.mkdir(parents=True, exist_ok=True)
    identity = psql("SELECT current_database(),inet_server_port();", args.database)
    if identity.returncode or identity.stdout.strip() != args.database + "|5432":
        raise SystemExit("Disposable PostgreSQL is unavailable or has an unexpected identity")

    if args.prepare:
        empty = psql("SELECT count(*) FROM pg_tables WHERE schemaname='public';", args.database)
        if empty.returncode or empty.stdout.strip() != "0":
            raise SystemExit("Refusing initialization: test database is not empty. Reset the test container first.")
        ref = subprocess.check_output(["git", "rev-parse", args.base_ref], cwd=ROOT, text=True).strip()
        archive = subprocess.check_output(["git", "archive", "--format=zip", ref,
                                            "services/api/src/main/resources/db/migration"], cwd=ROOT)
        entries = []
        with zipfile.ZipFile(io.BytesIO(archive)) as snapshot:
            for name in snapshot.namelist():
                match = re.match(r"V(\d+)__.*\.sql$", Path(name).name)
                if match:
                    entries.append((int(match[1]), Path(name).name, snapshot.read(name).decode("utf-8")))
        for path in (ROOT / "services/api/src/main/resources/db/migration").glob("V*__production_*.sql"):
            version = int(re.match(r"V(\d+)__", path.name)[1])
            # The application enables Flyway out-of-order because the on-site
            # baseline has already applied V325 while PP owns V271..V308.
            # Build a clean schema in the same numeric order Flyway uses when
            # those pending migrations are first applied.
            entries.append((version, path.name, path.read_text(encoding="utf-8")))
        entries.sort()
        versions = [v for v, _, _ in entries]
        if len(versions) != len(set(versions)):
            raise SystemExit("Duplicate migration versions")
        manifest = {"base_ref": ref, "host": "127.0.0.1", "port": 55438,
                    "database": args.database, "migrations": []}
        chunks = []
        for version, name, sql in entries:
            manifest["migrations"].append({"version": version, "name": name,
                                          "sha256": hashlib.sha256(sql.encode()).hexdigest()})
            chunks.append("\\echo Applying " + name + "\nBEGIN;\nSET LOCAL search_path TO public, extensions;\n"
                          + sql + "\nCOMMIT;\n")
        migration = psql("\n".join(chunks), args.database)
        (out / "migrations.log").write_text(migration.stdout + migration.stderr, encoding="utf-8")
        if migration.returncode:
            print((migration.stdout + migration.stderr)[-5000:])
            raise SystemExit("Migration failed; see .tmp_pp_test/migrations.log")
        (out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        print(f"Applied {len(entries)} migrations from {ref[:8]} plus local PP; synthetic schema only.")

    manifest_path = out / "manifest.json"
    if not manifest_path.exists():
        raise SystemExit("Missing initialization manifest; run with --prepare first.")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for entry in manifest["migrations"]:
        if "__production_" in entry["name"]:
            path = ROOT / "services/api/src/main/resources/db/migration" / entry["name"]
            if hashlib.sha256(path.read_text(encoding="utf-8").encode()).hexdigest() != entry["sha256"]:
                raise SystemExit("PP migration changed since initialization. Reset the test container and prepare again.")
    recorded = {entry["name"] for entry in manifest["migrations"]}
    pending = sorted((path for path in (ROOT / "services/api/src/main/resources/db/migration").glob("V*__production_*.sql")
                      if path.name not in recorded), key=lambda p: int(re.match(r"V(\d+)__", p.name)[1]))
    if pending and not args.apply_pending_pp:
        raise SystemExit("New PP migrations are pending. Use --apply-pending-pp or rebuild the isolated database.")
    for path in pending:
        version = int(re.match(r"V(\d+)__", path.name)[1])
        if any(entry["version"] == version for entry in manifest["migrations"]):
            raise SystemExit("Refusing a duplicate migration version: " + path.name)
        sql = path.read_text(encoding="utf-8")
        applied = psql("BEGIN; SET LOCAL search_path TO public, extensions;\n" + sql + "\nCOMMIT;", args.database)
        (out / (path.stem + ".log")).write_text(applied.stdout + applied.stderr, encoding="utf-8")
        if applied.returncode:
            print(applied.stdout + applied.stderr)
            raise SystemExit("Pending PP migration failed: " + path.name)
        manifest["migrations"].append({"version": version, "name": path.name, "sha256": hashlib.sha256(sql.encode()).hexdigest()})
        manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        print("Applied pending PP migration:", path.name)

    checks = 0
    for suite, filename in (("qualification", "production-bom-qualification.sql"), ("contracts", "production-bom-contracts.sql"),
                            ("limits", "production-bom-limits.sql"), ("supersession", "production-bom-supersession.sql"),
                            ("pagination", "production-bom-pagination.sql"), ("resources", "production-resources.sql"),
                            ("routings", "production-routings.sql"), ("review-defaults", "production-bom-review-defaults.sql"),
                            ("routing-review", "production-routing-review.sql"), ("versions", "production-versions.sql"),
                            ("forecasts", "production-forecasts.sql"),
                            ("routing-supersede", "production-routing-supersede.sql")):
        qualification = psql((ROOT / "scripts/schema/tests" / filename).read_text(encoding="utf-8"), args.database)
        log = qualification.stdout + qualification.stderr
        (out / (suite + ".log")).write_text(log, encoding="utf-8")
        count = log.count('NOTICE:  PASS')
        if qualification.returncode:
            print(log)
            raise SystemExit("PP " + suite + " failed; all fixture writes were rolled back on disconnect.")
        checks += count
        print(f"PP {suite} passed: {count} checks; fixture transaction rolled back.")
    print(f"Total: {checks} PostgreSQL contract checks passed in {args.database}.")


if __name__ == "__main__":
    main()
