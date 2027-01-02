# Essai du kit seulement : écran de la machine « QERP », en PNG base64 dans le journal. Absent du paquet remis au client.
$vm = Get-CimInstance -Namespace root\virtualization\v2 -ClassName Msvm_ComputerSystem -Filter "ElementName='QERP'"
if (-not $vm) { return }
$reglage = Get-CimAssociatedInstance $vm -ResultClassName Msvm_VirtualSystemSettingData | Where-Object { $_.VirtualSystemType -eq 'Microsoft:Hyper-V:System:Realized' }
$service = Get-CimInstance -Namespace root\virtualization\v2 -ClassName Msvm_VirtualSystemManagementService
$r = Invoke-CimMethod $service GetVirtualSystemThumbnailImage -Arguments @{ TargetSystem = $reglage; WidthPixels = [uint16]800; HeightPixels = [uint16]600 }
Write-Output ("ECRAN {0:HH:mm:ss} etat={1} disque={2:N1} Go" -f (Get-Date), (Get-VM QERP).State, ((Get-Item C:\QERP\QERP\qerp.vhdx).Length / 1GB))
if (-not $r.ImageData) { return }
Add-Type -AssemblyName System.Drawing
$image = New-Object Drawing.Bitmap 800, 600, ([Drawing.Imaging.PixelFormat]::Format16bppRgb565)
$zone = $image.LockBits((New-Object Drawing.Rectangle 0, 0, 800, 600), 'WriteOnly', 'Format16bppRgb565')
[Runtime.InteropServices.Marshal]::Copy([byte[]]$r.ImageData, 0, $zone.Scan0, 960000); $image.UnlockBits($zone)
$flux = New-Object IO.MemoryStream; $image.Save($flux, [Drawing.Imaging.ImageFormat]::Png)
Write-Output "PNG:$([Convert]::ToBase64String($flux.ToArray())):FIN"
