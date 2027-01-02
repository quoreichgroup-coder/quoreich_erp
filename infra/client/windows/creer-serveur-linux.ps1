<#
.SYNOPSIS
  Prépare, sur un serveur Windows, la machine Linux qui fera tourner QERP (Hyper-V), y copie le paquet et y ouvre la console du serveur.
  La machine démarre et s'arrête avec Windows.
.DESCRIPTION
  Le plus simple : double-cliquer sur « Installer QERP.cmd ». Sans paramètre, un formulaire s'ouvre. Il faut l'image officielle d'Ubuntu Server 24.04 (https://ubuntu.com/download/server),
  une adresse IP libre sur le réseau, et Internet pendant cette étape. Guide : LISEZ-MOI.md, partie Windows.
.EXAMPLE
  .\creer-serveur-linux.ps1 -Iso C:\ubuntu-24.04-live-server-amd64.iso -Adresse 192.168.1.50/24 -Passerelle 192.168.1.1 -Dns 192.168.1.10
#>
[CmdletBinding()]
param(
  [ValidateScript({ Test-Path $_ -PathType Leaf })][string]$Iso,
  # Adresse fixe du serveur QERP, avec son masque.
  [ValidatePattern('^\d{1,3}(\.\d{1,3}){3}/\d{1,2}$')][string]$Adresse,
  [ValidatePattern('^\d{1,3}(\.\d{1,3}){3}$')][string]$Passerelle,
  [ValidatePattern('^\d{1,3}(\.\d{1,3}){3}$')][string[]]$Dns,
  [string]$Dossier = "$env:SystemDrive\QERP",
  [ValidateRange(4, 256)][int]$MemoireGo = 8,
  [ValidateRange(30, 4000)][int]$DisqueGo = 100,
  [ValidateRange(2, 64)][int]$Coeurs = 4,
  # Commutateur Hyper-V existant ; sinon « QERP » est créé sur la carte réseau qui a Internet.
  [string]$Commutateur,
  # Clé SSH publique admise (facultatif).
  [string]$CleSsh,
  [string]$Fuseau = 'Africa/Ouagadougou'
)
$ErrorActionPreference = 'Stop'
$Nom = 'QERP'

$moi = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $moi.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw "Ouvrir PowerShell en tant qu'administrateur." }
if ($CleSsh -and $CleSsh -notmatch '^[\w@.-]+ [A-Za-z0-9+/=]+( [\w@. -]*)?$') { throw 'Clé SSH invalide.' }
if ($Fuseau -notmatch '^[A-Za-z_]+(/[A-Za-z_+-]+)*$') { throw 'Fuseau invalide.' }

# 1. Hyper-V
if (-not (Get-Service vmms -ErrorAction SilentlyContinue) -or -not (Get-Command New-VM -ErrorAction SilentlyContinue)) {
  Write-Host "Activation d'Hyper-V..."
  if (Get-Command Install-WindowsFeature -ErrorAction SilentlyContinue) { Install-WindowsFeature Hyper-V -IncludeManagementTools | Out-Null }
  else { Enable-WindowsOptionalFeature -Online -FeatureName Microsoft-Hyper-V-All -NoRestart | Out-Null }
  Write-Host 'Redémarrer Windows, puis recommencer : rien d''autre n''a été fait.' -ForegroundColor Yellow
  return
}
if (Get-VM -Name $Nom -ErrorAction SilentlyContinue) { throw "La machine « $Nom » existe déjà dans Hyper-V. Rien n'a changé." }

$fenetre = -not $Iso
if ($fenetre) {
  . "$PSScriptRoot\formulaire.ps1"; $f = New-Formulaire
  if ($f.ShowDialog() -ne 'OK') { Write-Host "Rien n'a changé."; return }
  $Iso = $f.Tag.Iso; $Adresse = "$($f.Tag.Ip)/$($f.Tag.Masque)"; $Passerelle = $f.Tag.Passerelle; $Dns = $f.Tag.Dns; $MemoireGo = $f.Tag.Memoire; $DisqueGo = $f.Tag.Disque
} elseif (-not ($Adresse -and $Passerelle -and $Dns)) { throw 'Donner aussi -Adresse, -Passerelle et -Dns.' }
$ip = $Adresse.Split('/')[0]
# Le paquet QERP, si ce script est lancé depuis le paquet décompressé.
$paquet = Split-Path $PSScriptRoot
if (-not (Test-Path "$paquet\images.tar.gz") -or -not (Get-Command ssh, scp, ssh-keygen -ErrorAction SilentlyContinue)) { $paquet = $null }

# 2. Réseau : la machine a sa propre adresse sur le réseau de l'entreprise.
if (-not $Commutateur) {
  $Commutateur = $Nom
  if (-not (Get-VMSwitch -Name $Nom -ErrorAction SilentlyContinue)) {
    $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric | Select-Object -First 1
    $existant = Get-VMSwitch -SwitchType External | Where-Object { $route.InterfaceAlias -eq "vEthernet ($($_.Name))" } | Select-Object -First 1
    if ($existant) { $Commutateur = $existant.Name }
    else {
      Write-Host "Raccordement à la carte « $($route.InterfaceAlias) » : le réseau de Windows peut se couper quelques secondes."
      New-VMSwitch -Name $Nom -NetAdapterName $route.InterfaceAlias -AllowManagementOS $true | Out-Null
    }
  }
}

# 3. Réponses pour l'installation d'Ubuntu, sur un petit disque « CIDATA ».
$lettres = 'abcdefghjkmnpqrstuvwxyz23456789'.ToCharArray(); $alea = [Security.Cryptography.RandomNumberGenerator]::Create()
$motDePasse = -join (1..16 | ForEach-Object { $o = New-Object byte[] 4; $alea.GetBytes($o); $lettres[[BitConverter]::ToUInt32($o, 0) % $lettres.Length] })
# Clé provisoire, pour copier le paquet sans rien demander ; elle est retirée à la fin.
$admises = @($CleSsh | Where-Object { $_ }); $acces = Join-Path $env:TEMP ('qerp-' + [Guid]::NewGuid())
if ($paquet) { New-Item -ItemType Directory $acces | Out-Null; ssh-keygen -q -t ed25519 -N '""' -C qerp-provisoire -f "$acces\cle"; $admises += (Get-Content "$acces\cle.pub").Trim() }
$expire = if ($admises) { 'false' } else { 'true' }
$cles = if ($admises) { "`n        ssh_authorized_keys: [$(($admises | ForEach-Object { "'$_'" }) -join ', ')]" } else { '' }
$reponses = @"
#cloud-config
autoinstall:
  version: 1
  locale: fr_FR.UTF-8
  keyboard: {layout: fr}
  timezone: $Fuseau
  network:
    version: 2
    ethernets:
      principale:
        match: {driver: hv_netvsc}
        dhcp4: false
        addresses: ['$Adresse']
        routes: [{to: default, via: $Passerelle}]
        nameservers: {addresses: [$($Dns -join ', ')]}
  storage: {layout: {name: direct}}
  ssh: {install-server: true, allow-pw: true}
  packages: [docker.io, docker-compose-v2, openssl, curl]
  updates: security
  shutdown: poweroff
  user-data:
    hostname: qerp
    users:
      - name: qerp
        groups: [adm, sudo]
        shell: /bin/bash
        lock_passwd: false$cles
    chpasswd:
      expire: $expire
      users: [{name: qerp, password: $motDePasse, type: text}]
"@ -replace "`r", ''

Add-Type -TypeDefinition @'
using System; using System.IO; using System.Runtime.InteropServices; using System.Runtime.InteropServices.ComTypes;
public static class QerpIso {
  public static void Ecrire(object image, string chemin) {
    IStream s = (IStream)image; System.Runtime.InteropServices.ComTypes.STATSTG i; s.Stat(out i, 1); long reste = i.cbSize; byte[] b = new byte[65536]; IntPtr lu = Marshal.AllocHGlobal(4);
    try { using (FileStream f = File.Create(chemin)) { while (reste > 0) { s.Read(b, b.Length, lu); int n = Marshal.ReadInt32(lu); if (n == 0) break; f.Write(b, 0, n); reste -= n; } } }
    finally { Marshal.FreeHGlobal(lu); }
  }
}
'@
$vm = Join-Path $Dossier $Nom; New-Item -ItemType Directory -Force $vm | Out-Null
$temp = Join-Path $env:TEMP ('qerp-' + [Guid]::NewGuid()); New-Item -ItemType Directory $temp | Out-Null; $graine = Join-Path $vm 'reponses.iso'
try {
  $utf8 = New-Object Text.UTF8Encoding($false)
  [IO.File]::WriteAllText("$temp\user-data", $reponses, $utf8); [IO.File]::WriteAllText("$temp\meta-data", "instance-id: qerp`n", $utf8)
  $disque = New-Object -ComObject IMAPI2FS.MsftFileSystemImage; $disque.FileSystemsToCreate = 3; $disque.VolumeName = 'CIDATA'
  $disque.Root.AddTree($temp, $false); [QerpIso]::Ecrire($disque.CreateResultImage().ImageStream, $graine)
} finally { Remove-Item -Recurse -Force $temp }

# 4. Machine : démarre avec Windows, s'arrête proprement avec lui.
New-VM -Name $Nom -Generation 2 -MemoryStartupBytes ($MemoireGo * 1GB) -NewVHDPath (Join-Path $vm 'qerp.vhdx') -NewVHDSizeBytes ($DisqueGo * 1GB) -Path $Dossier -SwitchName $Commutateur | Out-Null
Set-VM -Name $Nom -ProcessorCount $Coeurs -StaticMemory -AutomaticStartAction Start -AutomaticStartDelay 30 -AutomaticStopAction ShutDown -CheckpointType Disabled
Add-VMDvdDrive -VMName $Nom -Path (Resolve-Path $Iso).Path; Add-VMDvdDrive -VMName $Nom -Path $graine
# Disque d'abord : vide, il laisse la main à Ubuntu ; installé, il évite de recommencer.
Set-VMFirmware -VMName $Nom -EnableSecureBoot On -SecureBootTemplate MicrosoftUEFICertificateAuthority -BootOrder (Get-VMHardDiskDrive -VMName $Nom), (Get-VMDvdDrive -VMName $Nom)[0]
Start-VM $Nom

# 5. Ubuntu demande une confirmation (« Continue with autoinstall? ») : elle est tapée pour vous. La machine s'éteint une fois prête.
$debut = Get-Date
Write-Host "Ubuntu et Docker s'installent, de 10 à 40 minutes. Laisser cette fenêtre ouverte."
Write-Host "Pour suivre : Gestionnaire Hyper-V, double-clic sur « $Nom ». Si l'écran attend « yes », le taper."
$systeme = Get-CimInstance -Namespace root\virtualization\v2 -ClassName Msvm_ComputerSystem -Filter "ElementName='$Nom'"
while ((Get-VM $Nom).State -ne 'Off') {
  $minutes = ((Get-Date) - $debut).TotalMinutes
  if ($minutes -gt 90) { throw "L'installation dure trop longtemps : ouvrir « $Nom » dans le Gestionnaire Hyper-V pour lire l'écran. Supprimer ensuite « $graine » : il contient le mot de passe de la machine." }
  # Pas avant : le menu de démarrage prendrait ces touches pour lui.
  if ($minutes -gt 1.5 -and $minutes -lt 12) {
    $clavier = Get-CimAssociatedInstance $systeme -ResultClassName Msvm_Keyboard -ErrorAction SilentlyContinue
    # Y, E, S, Entrée, touche par touche : TypeText n'atteint pas cet écran.
    if ($clavier) { foreach ($touche in 0x59, 0x45, 0x53, 0x0D) { Invoke-CimMethod $clavier TypeKey -Arguments @{ keyCode = [uint32]$touche } | Out-Null; Start-Sleep -Milliseconds 200 } }
  }
  Start-Sleep 20
}
# Ubuntu éjecte ses disques en s'éteignant ; Remove-VMDvdDrive garde en mémoire ceux d'avant et échoue. Le service Hyper-V est donc interrogé directement.
$id = (Get-VM $Nom).Id; $espace = 'root\virtualization\v2'
function Get-Lecteurs { # disques d'abord, lecteurs ensuite
  Get-WmiObject -Namespace $espace -Class Msvm_StorageAllocationSettingData | Where-Object { $_.InstanceID -like "Microsoft:$id*" -and $_.ResourceSubType -eq 'Microsoft:Hyper-V:Virtual CD/DVD Disk' }
  Get-WmiObject -Namespace $espace -Class Msvm_ResourceAllocationSettingData | Where-Object { $_.InstanceID -like "Microsoft:$id*" -and $_.ResourceSubType -eq 'Microsoft:Hyper-V:Synthetic DVD Drive' }
}
$service = Get-WmiObject -Namespace $espace -Class Msvm_VirtualSystemManagementService
for ($essai = 0; $essai -lt 10 -and ($reste = @(Get-Lecteurs)); $essai++) {
  foreach ($l in $reste) { try { [void]$service.RemoveResourceSettings(@($l.__PATH)) } catch { $refus = $_ } }
  Start-Sleep 3
}
Remove-Item -Force $graine # contient le mot de passe
if (@(Get-Lecteurs)) { throw "Ubuntu est installé. Retirer les lecteurs de DVD de « $Nom » dans le Gestionnaire Hyper-V, puis démarrer la machine. $refus" }
if ((Get-VHD (Join-Path $vm 'qerp.vhdx')).FileSize -lt 2GB) { throw "Ubuntu ne s'est pas installé. Supprimer la machine « $Nom » dans Hyper-V, puis recommencer." }
Start-VM $Nom

$pret = $false; $fin = (Get-Date).AddMinutes(10)
while (-not $pret -and (Get-Date) -lt $fin) {
  Start-Sleep 5; $client = New-Object Net.Sockets.TcpClient
  try { $pret = $client.ConnectAsync($ip, 22).Wait(3000) } catch { } finally { $client.Dispose() }
}
if (-not $pret) { throw "La machine est installée mais ne répond pas à l'adresse $ip : vérifier l'adresse, le masque et la passerelle." }

# 6. Paquet copié, console ouverte : la suite se fait dans le navigateur.
$code = $null; $expire = -not $admises
if ($paquet) {
  try {
    $options = @('-i', "$acces\cle", '-o', 'StrictHostKeyChecking=accept-new', '-o', "UserKnownHostsFile=$acces\hotes", '-o', 'BatchMode=yes', '-o', 'LogLevel=ERROR')
    for ($n = 0; $n -lt 30; $n++) { ssh @options "qerp@$ip" 'cloud-init status --wait > /dev/null 2>&1; docker compose version > /dev/null 2>&1'; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 10 }
    if ($LASTEXITCODE) { throw 'la machine refuse la connexion' }
    Write-Host 'Copie de QERP sur la machine...'
    scp @options -q -r $paquet "qerp@${ip}:qerp-paquet"; if ($LASTEXITCODE) { throw 'copie interrompue' }
    $suite = 'chmod 755 qerp-paquet/qerp.sh qerp-paquet/postgres/*.sh && chown -R root:root qerp-paquet && mv qerp-paquet /opt/qerp && /opt/qerp/qerp.sh console 2>&1'
    $sortie = $motDePasse | ssh @options "qerp@$ip" "(tr -cd a-z0-9; echo) | sudo -S -p '' bash -c '$suite'"
    $reussi = $LASTEXITCODE -eq 0
    if (($sortie -join "`n") -match 'ouverture : ([A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4})') { $code = $Matches[1] }
    $fin = if ($CleSsh) { 'true' } else { 'chage -d 0 qerp' }
    $motDePasse | ssh @options "qerp@$ip" "sed -i '/ qerp-provisoire`$/d' .ssh/authorized_keys; (tr -cd a-z0-9; echo) | sudo -S -p '' $fin"; $expire = -not $CleSsh -and $LASTEXITCODE -eq 0
    if (-not $reussi -or -not $code) { $sortie | Write-Host; throw 'console non ouverte' }
  } catch { Write-Warning "Le paquet n'est pas en place ($_). Suivre LISEZ-MOI.md, « Copier le paquet à la main »." }
  finally { Remove-Item -Recurse -Force $acces -ErrorAction SilentlyContinue }
}

$texte = @("Serveur Linux        : $ip", 'Utilisateur          : qerp', "Mot de passe         : $motDePasse")
if ($expire) { $texte += '  (à changer à la première connexion sur la machine)' }
if ($code) {
  $texte += @('', "Console du serveur   : https://${ip}:8443", "Code d'ouverture     : $code", '', "Le navigateur avertit que le certificat est inconnu : c'est normal ici, continuer.",
    'Dans la console : choisir un mot de passe, puis installer QERP.')
} else { $texte += @('', 'Suite : LISEZ-MOI.md, « Copier le paquet à la main ».') }
$texte += @('', 'Garder ces informations dans un coffre.')
Write-Host ''; $texte | Write-Host
if ($fenetre) { Show-Resultat ($texte -join "`r`n") "https://${ip}:8443" }
