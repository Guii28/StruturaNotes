# Gera as capturas de tela do README em docs\img (Edge headless + dados de exemplo).
# Uso: powershell -ExecutionPolicy Bypass -File scripts\shots\make-shots.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$site = Join-Path $env:TEMP 'sn-shots-site'
$prof = Join-Path $env:TEMP 'sn-shots-profile'
$out = Join-Path $root 'docs\img'
Remove-Item $site, $prof -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item (Join-Path $root 'ui') $site -Recurse
Copy-Item (Join-Path $PSScriptRoot 'seed.js'), (Join-Path $PSScriptRoot 'shoot.html') $site
# nas fotos: sem animação, para não capturar telas no meio da transição
$idx = Join-Path $site 'index.html'
(Get-Content $idx -Raw -Encoding UTF8).Replace('</head>', '<style>*,*::before,*::after{animation:none!important;transition:none!important}</style></head>') | Set-Content $idx -Encoding UTF8
New-Item -ItemType Directory -Force $out | Out-Null

$port = 5199
$srv = Start-Process -FilePath 'cmd.exe' -ArgumentList "/c npx --yes http-server `"$site`" -p $port -c-1 -s" -PassThru -WindowStyle Hidden
Start-Sleep 5
$edge = (Get-ChildItem 'C:\Program Files*\Microsoft\Edge\Application\msedge.exe' | Select-Object -First 1).FullName

$shots = @(
  @{ n = '01-documento';  q = 'to=ata&theme=light' },
  @{ n = '02-tabela';     q = 'to=obr&view=vTab&theme=light' },
  @{ n = '03-kanban';     q = 'to=obr&view=vKan&theme=dark' },
  @{ n = '04-relacoes';   q = 'to=cli&theme=light' },
  @{ n = '05-dashboard';  q = 'to=dash&theme=dark' },
  @{ n = '06-pasta';      q = 'to=folder&theme=light' },
  @{ n = '07-galeria';    q = 'to=obr&view=vGal&theme=dark' }
)
try {
  foreach ($s in $shots) {
    $file = Join-Path $out ($s.n + '.png')
    $ErrorActionPreference = 'Continue'
    & $edge --headless=new --disable-gpu --hide-scrollbars --user-data-dir="$prof" --window-size=1440,900 --force-device-scale-factor=1.5 --force-prefers-reduced-motion --virtual-time-budget=12000 --screenshot="$file" "http://localhost:$port/shoot.html?$($s.q)" 2>$null | Out-Null
    Start-Sleep 1
    Write-Host ("{0}  {1:N0} KB" -f $s.n, ((Get-Item $file).Length / 1KB))
  }
} finally {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*http-server*$port*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue
}
