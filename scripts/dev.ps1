# Abre o StruturaNotes em modo de desenvolvimento (npx tauri dev)
# Uso: powershell -ExecutionPolicy Bypass -File scripts\dev.ps1

$ErrorActionPreference = 'Stop'

# Garante que cargo (Rust) esteja no PATH desta sessao
$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
if (Test-Path $cargoBin) {
    $env:Path = $cargoBin + ';' + $env:Path
}

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

if (-not (Test-Path (Join-Path $root 'node_modules'))) {
    Write-Host 'node_modules nao encontrado. Rodando npm install...'
    npm install
    if ($LASTEXITCODE -ne 0) { throw "npm install falhou (codigo $LASTEXITCODE)." }
}

npx tauri dev
