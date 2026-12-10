# Gera o instalador NSIS do StruturaNotes e copia para dist\
# Uso: powershell -ExecutionPolicy Bypass -File scripts\build-installer.ps1

$ErrorActionPreference = 'Stop'

# Garante que cargo (Rust) esteja no PATH desta sessao
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
if (Test-Path $cargoBin) {
    $env:Path = $cargoBin + ';' + $env:Path
}

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
Write-Host "Raiz do projeto: $root"

if (-not (Test-Path (Join-Path $root 'node_modules'))) {
    Write-Host 'node_modules nao encontrado. Rodando npm install...'
    npm install
    if ($LASTEXITCODE -ne 0) { throw "npm install falhou (codigo $LASTEXITCODE)." }
}

# Chave que assina as atualizacoes (fica so neste PC, nunca no GitHub)
$keyFile = Join-Path $env:USERPROFILE '.tauri\struturanotes.key'
if (Test-Path $keyFile) {
    $env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content $keyFile -Raw).Trim()
    if (-not $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) { $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = '' }
} else {
    Write-Warning "Chave de assinatura nao encontrada em $keyFile"
}

Write-Host 'Rodando npx tauri build (pode demorar bastante na primeira vez)...'
npx tauri build
if ($LASTEXITCODE -ne 0) { throw "tauri build falhou (codigo $LASTEXITCODE)." }

$bundleDir = Join-Path $root 'src-tauri\target\release\bundle\nsis'
$setup = Get-ChildItem -Path $bundleDir -Filter '*-setup.exe' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
if (-not $setup) { throw "Instalador *-setup.exe nao encontrado em $bundleDir" }

$distDir = Join-Path $root 'dist'
New-Item -ItemType Directory -Force -Path $distDir | Out-Null
$dest = Join-Path $distDir $setup.Name
Copy-Item -Path $setup.FullName -Destination $dest -Force

$sizeMB = [math]::Round((Get-Item $dest).Length / 1MB, 2)
Write-Host ''
Write-Host "Instalador gerado: $dest"
Write-Host "Tamanho: $sizeMB MB"
