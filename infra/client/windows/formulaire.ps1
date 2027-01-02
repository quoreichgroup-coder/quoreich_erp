# Fenêtres de creer-serveur-linux.ps1 : la demande (aucun paramètre donné) et le compte rendu final.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()

# Message à afficher, ou rien si tout convient.
function Test-Reponses($r) {
  if (-not $r.Iso -or -not (Test-Path $r.Iso -PathType Leaf)) { return "Choisir l'image d'Ubuntu Server (fichier .iso)." }
  $ipv4 = '^((25[0-5]|2[0-4]\d|1?\d?\d)(\.|$)){4}$'
  foreach ($c in @($r.Ip, $r.Passerelle) + $r.Dns) { if ($c -notmatch $ipv4) { return "Adresse invalide : « $c »" } }
  $enNombre = { param($ip) $o = ([Net.IPAddress]$ip).GetAddressBytes(); [Array]::Reverse($o); [BitConverter]::ToUInt32($o, 0) }
  $taille = [uint32][Math]::Pow(2, 32 - $r.Masque)
  if ([Math]::Floor((& $enNombre $r.Ip) / $taille) -ne [Math]::Floor((& $enNombre $r.Passerelle) / $taille)) { return "L'adresse et la passerelle ne sont pas sur le même réseau." }
  if (Test-Connection $r.Ip -Count 1 -Quiet -ErrorAction SilentlyContinue) { return "L'adresse $($r.Ip) est déjà utilisée par une autre machine." }
}

function New-Formulaire {
  $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1
  $ici = if ($route) { Get-NetIPAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1 }
  $dns = if ($route) { (Get-DnsClientServerAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4).ServerAddresses -join ', ' } else { '' }
  $libre = (Get-CimInstance Win32_OperatingSystem).TotalVisibleMemorySize / 1MB

  $f = New-Object Windows.Forms.Form -Property @{ Text = 'QERP : préparer le serveur'; ClientSize = '620,520'; StartPosition = 'CenterScreen'; FormBorderStyle = 'FixedDialog'; MaximizeBox = $false
    Font = (New-Object Drawing.Font 'Segoe UI', 10); BackColor = 'White'; AutoScaleMode = 'Dpi' }
  $f.Controls.Add((New-Object Windows.Forms.Label -Property @{ Text = 'Préparer le serveur QERP'; Font = (New-Object Drawing.Font 'Segoe UI Semibold', 16); ForeColor = [Drawing.Color]::FromArgb(0, 98, 219); Location = '24,16'; AutoSize = $true }))
  $f.Controls.Add((New-Object Windows.Forms.Label -Property @{ Text = "QERP tourne dans une machine Linux, créée ici par Hyper-V. Elle a sa propre adresse sur votre réseau."; Location = '26,54'; Size = '570,40' }))
  $c = @{}; $script:haut = 100
  $ligne = { param($cle, $titre, $valeur, $aide, $largeur = 330)
    $f.Controls.Add((New-Object Windows.Forms.Label -Property @{ Text = $titre; Location = "26,$($script:haut + 3)"; Size = '210,24' }))
    $c[$cle] = New-Object Windows.Forms.TextBox -Property @{ Text = $valeur; Location = "240,$script:haut"; Width = $largeur; AccessibleName = $titre }; $f.Controls.Add($c[$cle])
    $f.Controls.Add((New-Object Windows.Forms.Label -Property @{ Text = $aide; Location = "240,$($script:haut + 27)"; Size = '360,20'; ForeColor = [Drawing.Color]::FromArgb(75, 85, 99); Font = (New-Object Drawing.Font 'Segoe UI', 8.5) })); $script:haut += 54 }
  & $ligne Iso "Image d'Ubuntu Server 24.04" '' 'Fichier .iso, à télécharger sur ubuntu.com/download/server' 236
  $parcourir = New-Object Windows.Forms.Button -Property @{ Text = 'Parcourir...'; Location = '484,99'; Size = '96,29' }; $f.Controls.Add($parcourir)
  $parcourir.Add_Click({ $d = New-Object Windows.Forms.OpenFileDialog -Property @{ Filter = "Image d'Ubuntu (*.iso)|*.iso" }; if ($d.ShowDialog() -eq 'OK') { $c.Iso.Text = $d.FileName } }.GetNewClosure())
  & $ligne Ip 'Adresse du serveur QERP' '' "Une adresse libre de votre réseau$(if ($ici) { ", différente de celle de Windows ($($ici.IPAddress))" })"
  & $ligne Masque 'Masque (longueur)' "$(if ($ici) { $ici.PrefixLength } else { 24 })" '24 = 255.255.255.0' 80
  & $ligne Passerelle 'Passerelle' "$(if ($route) { $route.NextHop })" 'La box ou le routeur'
  & $ligne Dns 'Serveurs DNS' $dns 'Séparés par des virgules'
  & $ligne Memoire 'Mémoire (Go)' "$(if ($libre -ge 24) { 12 } else { 8 })" ("Ce serveur a {0:N0} Go ; 8 Go au moins pour QERP" -f $libre) 80
  & $ligne Disque 'Disque (Go)' '100' 'Place maximale, prise au fur et à mesure' 80
  $f.Controls.Add(($erreur = New-Object Windows.Forms.Label -Property @{ Location = '26,474'; Size = '360,40'; ForeColor = [Drawing.Color]::FromArgb(180, 35, 24) }))
  $ok = New-Object Windows.Forms.Button -Property @{ Text = 'Installer'; Location = '396,474'; Size = '96,32'; BackColor = [Drawing.Color]::FromArgb(0, 98, 219); ForeColor = 'White'; FlatStyle = 'Flat' }
  $annuler = New-Object Windows.Forms.Button -Property @{ Text = 'Annuler'; Location = '500,474'; Size = '96,32'; DialogResult = 'Cancel' }
  $f.Controls.AddRange(@($ok, $annuler)); $f.AcceptButton = $ok; $f.CancelButton = $annuler
  $controler = ${function:Test-Reponses} # un gestionnaire ne voit que ce que la fonction a gardé
  $ok.Add_Click({
    $nombre = { param($t, $min, $max) $n = 0; if ([int]::TryParse($t.Trim(), [ref]$n) -and $n -ge $min -and $n -le $max) { $n } }
    $r = @{ Iso = $c.Iso.Text.Trim('" '); Ip = $c.Ip.Text.Trim(); Passerelle = $c.Passerelle.Text.Trim(); Dns = @($c.Dns.Text -split '[,; ]+' | Where-Object { $_ })
      Masque = & $nombre $c.Masque.Text 8 30; Memoire = & $nombre $c.Memoire.Text 4 256; Disque = & $nombre $c.Disque.Text 30 4000 }
    $m = if (-not $r.Masque) { 'Masque : un nombre de 8 à 30.' } elseif (-not $r.Memoire) { 'Mémoire : de 4 à 256 Go.' } elseif (-not $r.Disque) { 'Disque : de 30 à 4000 Go.' } elseif (-not $r.Dns) { 'Donner un serveur DNS.' } else { & $controler $r }
    if ($m) { $erreur.Text = $m } else { $f.Tag = $r; $f.DialogResult = 'OK' }
  }.GetNewClosure())
  $f | Add-Member NoteProperty Champs $c; $f | Add-Member NoteProperty Erreur $erreur; $f | Add-Member NoteProperty Valider $ok
  $f
}

# Le texte reste sélectionnable : le mot de passe et le code se recopient sans erreur.
function Show-Resultat([string]$texte, [string]$adresse) {
  $f = New-Object Windows.Forms.Form -Property @{ Text = 'QERP : le serveur est prêt'; ClientSize = '600,340'; StartPosition = 'CenterScreen'; FormBorderStyle = 'FixedDialog'; MaximizeBox = $false; BackColor = 'White'; AutoScaleMode = 'Dpi' }
  $t = New-Object Windows.Forms.TextBox -Property @{ Multiline = $true; ReadOnly = $true; ScrollBars = 'Vertical'; Text = $texte; Location = '20,20'; Size = '560,250'; BackColor = 'White'; Font = (New-Object Drawing.Font 'Consolas', 10.5) }
  $b = New-Object Windows.Forms.Button -Property @{ Text = 'Ouvrir la console'; Location = '440,290'; Size = '140,32' }; $b.Add_Click({ Start-Process $adresse }.GetNewClosure())
  $f.Controls.AddRange(@($t, $b)); $f.Add_Shown({ $t.Select(0, 0); $b.Focus() }.GetNewClosure()); [void]$f.ShowDialog()
}
