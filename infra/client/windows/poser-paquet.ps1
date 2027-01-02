# Copie le paquet QERP sur la machine Linux, ouvre la console du serveur et rend son code d'ouverture. Appelé par creer-serveur-linux.ps1.
param(
  [Parameter(Mandatory)][string]$Ip, [Parameter(Mandatory)][string]$Paquet, [Parameter(Mandatory)][string]$Cle,
  [Parameter(Mandatory)][ValidatePattern('^[a-z0-9]+$')][string]$MotDePasse,
  # Demander un nouveau mot de passe à la première connexion.
  [switch]$Expirer
)
$ErrorActionPreference = 'Stop'
$options = @('-i', $Cle, '-o', 'StrictHostKeyChecking=accept-new', '-o', "UserKnownHostsFile=$Cle.hotes", '-o', 'BatchMode=yes', '-o', 'LogLevel=ERROR')
for ($n = 0; $n -lt 30; $n++) { ssh @options "qerp@$Ip" 'cloud-init status --wait > /dev/null 2>&1; docker compose version > /dev/null 2>&1'; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 10 }
if ($LASTEXITCODE) { throw 'la machine refuse la connexion' }
try {
  Write-Host 'Copie de QERP sur la machine...'
  scp @options -q -r $Paquet "qerp@${Ip}:qerp-paquet"; if ($LASTEXITCODE) { throw 'copie interrompue' }
  # Le mot de passe passe par l'entrée, jamais par la ligne de commande ; « tr » retire les fins de ligne de Windows.
  $suite = 'chmod 755 qerp-paquet/qerp.sh qerp-paquet/postgres/*.sh && chown -R root:root qerp-paquet && mv qerp-paquet /opt/qerp && /opt/qerp/qerp.sh console 2>&1'
  $sortie = $MotDePasse | ssh @options "qerp@$Ip" "(tr -cd a-z0-9; echo) | sudo -S -p '' bash -c '$suite'"
  if ($LASTEXITCODE -or ($sortie -join "`n") -notmatch 'ouverture : ([A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4})') { $sortie | Write-Host; throw 'console non ouverte' }
  $code = $Matches[1]
} finally {
  # La clé provisoire ne sert plus.
  $fin = if ($Expirer) { 'chage -d 0 qerp' } else { 'true' }
  $MotDePasse | ssh @options "qerp@$Ip" "sed -i '/ qerp-provisoire/d' .ssh/authorized_keys; (tr -cd a-z0-9; echo) | sudo -S -p '' $fin && ! grep -q qerp-provisoire .ssh/authorized_keys"
  if ($LASTEXITCODE) { Write-Warning "Sur la machine, retirer la ligne « qerp-provisoire » de /home/qerp/.ssh/authorized_keys." }
}
$code
