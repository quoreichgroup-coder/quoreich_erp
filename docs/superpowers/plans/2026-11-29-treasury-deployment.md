# Treasury V164 local deployment

**Authorization:** The user explicitly requested « deploie » after the completed Treasury review described the coordinated local deployment of V164, API and frontend. This authorizes updating the existing local installation, including a short API interruption, the V164 migration and restarts if required. It supersedes the earlier review's no-live-deployment constraint for this operation. No cloud deployment or Git integration is requested.

**Scope:** Existing PostgreSQL/API containers and frontend on ports 8093/8081. Preserve business records, identities, modules and signing keys.

- [x] Package the verified API source and build the frontend for the local API.
- [x] Back up the running installation and restore its database into an isolated internal Docker network.
- [x] Apply only V164 on the copy; compare data fingerprints, test HTTP forecasts and validate rollback restoration.
- [x] Stop the local API, take a final consistent backup and repeat the checked migration on the actual database.
- [x] Install the API in its existing container, preserving its identity/data; publish frontend assets with the index switched last.
- [x] Check migration version, data fingerprints, signing key, health, frontend assets and new endpoints; clean up temporary services.

## Recovery

Keep the old API JAR, full database dump, API data and frontend backup in the ignored deployment directory. If a live gate fails, stop the new API, restore the pre-deployment database/API/frontend and restart the preserved installation. Rehearse restoration on the isolated copy first. Never delete or replace the live containers or their data.

## Evidence

The Treasury review passed 901 unit tests, 37 API/SQL checks and 45 browser scenarios. The API production source matches the verified test archive. Current deployment progress and private backups live under `output/treasury-deployment-*`; do not stage or print credentials, signing keys or raw customer records.
