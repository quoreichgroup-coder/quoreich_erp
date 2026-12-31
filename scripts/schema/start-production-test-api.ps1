param([switch]$Qualification)
$ErrorActionPreference = 'Stop'
$taskRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
Set-Location -LiteralPath $taskRoot
$javaPath = 'C:/Users/Abdouramane/tools/jdk-25.0.5+8/bin/java.exe'
$dependencyFile = Join-Path $taskRoot '.tmp_pp_test/api-classpath.txt'
if (!(Test-Path -LiteralPath $dependencyFile)) {
  throw 'Generate .tmp_pp_test/api-classpath.txt with Maven dependency:build-classpath first.'
}
$testDatabase = if ($Qualification) { 'qerp_pp_qualification' } else { 'qerp_pp_test' }
$testPort = if ($Qualification) { '8099' } else { '8098' }
$env:QERP_DB_URL = "jdbc:postgresql://127.0.0.1:55438/$testDatabase"
$env:QERP_DB_USER = 'qerp_api'
$env:QERP_DB_PASSWORD = 'pp-api-test-only'
# The isolated schema runner has already applied the pinned main snapshot and local PP.
$env:SPRING_FLYWAY_ENABLED = 'false'
$env:QERP_IDENTITY_MODE = 'local'
$env:QERP_IDENTITY_SIGNUP_ENABLED = 'true'
$env:QERP_IDENTITY_PASSWORD_MIN_LENGTH = '10'
$env:QERP_IDENTITY_KEY_FILE = if ($Qualification) { '.tmp_pp_test/identity/qualification-signing-key.json' } else { '.tmp_pp_test/identity/signing-key.json' }
$env:QERP_API_CORS_ALLOWED_ORIGINS = if ($Qualification) { 'http://localhost:8089,http://127.0.0.1:8089' } else { 'http://localhost:8088,http://127.0.0.1:8088' }
$env:SERVER_PORT = $testPort
$env:SERVER_ADDRESS = '127.0.0.1'
$runtimeClasspath = (Join-Path $taskRoot 'services/api/target/classes') + ';' + (Get-Content -LiteralPath $dependencyFile -Raw).Trim()
& $javaPath -Xmx768m -cp $runtimeClasspath com.quoreich.qerp.QerpApiApplication
exit $LASTEXITCODE
