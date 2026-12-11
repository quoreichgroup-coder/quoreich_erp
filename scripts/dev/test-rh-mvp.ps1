param([string]$Tests = 'PaiePostingPreviewIT', [string]$Log = 'tmp/rh-mvp-java.log', [string]$ExcludeVersions = '')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$testNetwork = 'qerp-rh-mvp-local'
$testDatabase = 'qerp-rh-mvp-test-pg'
$cache = 'qerp-rh-mvp-maven-cache'
if ($ExcludeVersions -and $ExcludeVersions -notmatch '^\d+( \d+)*$') { throw 'Liste de versions de test invalide.' }
Push-Location $root
try {
    $knownNetworks = @(docker network ls --format '{{.Name}}')
    if ($knownNetworks -notcontains $testNetwork) { docker network create --internal $testNetwork | Out-Null }
    $knownContainers = @(docker ps -a --format '{{.Names}}')
    if ($knownContainers -notcontains $testDatabase) {
        docker run --detach --pull never --network $testNetwork --name $testDatabase `
          --label 'qerp.purpose=synthetic-rh-mvp-test' -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=qerp_bootstrap `
          postgres:18.6-alpine postgres -c max_connections=200 | Out-Null
    }
    docker start $testDatabase | Out-Null
    docker network disconnect $testNetwork $testDatabase 2>$null
    docker network connect --alias qerp-catalog-pg-20261130 $testNetwork $testDatabase
    $ready = $false
    for ($i=0; $i -lt 25; $i++) {
        docker exec $testDatabase pg_isready -U postgres | Out-Null
        if (!$LASTEXITCODE) { $ready=$true; break }
        Start-Sleep -Seconds 1
    }
    if (!$ready) { throw 'PostgreSQL de test indisponible.' }
    New-Item -ItemType Directory -Force -Path (Split-Path $Log) | Out-Null
    $source = Join-Path $root 'services/api'
    $seed = 'C:/Users/Abdouramane/.m2/repository'
    # Source and dependency seed are read-only. Each class creates its own synthetic database.
    $ErrorActionPreference = 'Continue'
    docker run --name qerp-rh-mvp-java-run --rm --pull never --network $testNetwork `
      --mount "type=bind,source=$source,target=/input,readonly" `
      --mount "type=bind,source=$seed,target=/seed,readonly" `
      --mount "type=volume,source=$cache,target=/root/.m2/repository" `
      -e 'QERP_IT_EXTERNAL_TEST_POSTGRES=true' `
      -e "QERP_IT_EXTERNAL_POSTGRES_BASE=jdbc:postgresql://${testDatabase}:5432/" `
      -e "MVP_EXCLUDE_VERSIONS=$ExcludeVersions" `
      -e "MVP_TESTS=$Tests" maven:3.9.11-eclipse-temurin-25 sh -ec `
      'mkdir -p /work; cp -a /input/pom.xml /input/src /input/openapi /input/.mvn /work/; for v in $MVP_EXCLUDE_VERSIONS; do for f in /work/src/main/resources/db/migration/V${v}__*.sql; do test ! -f "$f" || mv "$f" /work/; done; done; if ! test -f /root/.m2/repository/.qerp_seeded; then cp -a /seed/. /root/.m2/repository/; touch /root/.m2/repository/.qerp_seeded; fi; cd /work; mvn -B -o -Dit.test="$MVP_TESTS" verify' 2>&1 |
      Tee-Object -FilePath $Log | Where-Object { $_ -match '\[ERROR\]|Tests run:|BUILD (SUCCESS|FAILURE)' }
    $result = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($result) { throw "Recette Java échouée, voir $Log" }
} finally { Pop-Location }
