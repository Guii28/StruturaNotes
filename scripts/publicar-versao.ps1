# Publica uma versão nova do StruturaNotes no GitHub.
# Os apps instalados encontram a versão sozinhos (latest.json) e se atualizam sem reinstalar.
#
#   powershell -ExecutionPolicy Bypass -File scripts\publicar-versao.ps1 -Versao 0.2.0 -NotasArquivo notas.md
#
# Notas curtas e sem aspas também podem ir direto em -Notas "O que mudou". Com -SoConferir nada é alterado nem publicado.
# Precisa: a chave de assinatura em %USERPROFILE%\.tauri\struturanotes.key e o login do GitHub salvo no git.
[CmdletBinding(PositionalBinding = $false)]  # texto solto (aspas partidas nas notas) vira erro, não outro parâmetro
param(
  [Parameter(Mandatory = $true)][string]$Versao,
  [string]$Notas = '',
  [string]$NotasArquivo = '',
  [switch]$SoConferir,
  [string]$Repo = 'Guii28/StruturaNotes'
)
$ErrorActionPreference = 'Continue'  # git e cargo escrevem progresso no stderr
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
if ($Versao -notmatch '^\d+\.\d+\.\d+$') { throw "Versão inválida: $Versao (use 1.2.3)" }
if ($Repo -notmatch '^[\w.-]+/[\w.-]+$') { throw "Repositório inválido: $Repo" }
$utf8 = New-Object System.Text.UTF8Encoding($false)
if ($NotasArquivo) { $Notas = [IO.File]::ReadAllText((Resolve-Path $NotasArquivo -ErrorAction Stop).Path, $utf8) }
$Notas = ($Notas -replace "`r", '').Trim()

# 0. login e versão, antes de compilar (login lido do gerenciador de credenciais do git, nunca impresso)
$tmp = [IO.Path]::GetTempFileName()
[IO.File]::WriteAllText($tmp, "protocol=https`nhost=github.com`n`n", $utf8)
$cred = cmd /c "git credential fill < `"$tmp`""
Remove-Item $tmp
$token = ($cred | Where-Object { $_ -like 'password=*' }) -replace '^password=', ''
if (-not $token) { throw 'Login do GitHub não encontrado no git' }
$h = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'struturanotes-release' }
$api = "https://api.github.com/repos/$Repo"
try {
  if (-not (Invoke-RestMethod "$api" -Headers $h).permissions.push) { throw 'a conta não pode publicar neste repositório' }
  $existe = @(Invoke-RestMethod "$api/releases?per_page=30" -Headers $h | ForEach-Object { $_ } | Where-Object { $_.tag_name -eq "v$Versao" })
} catch { throw "GitHub: $($_.Exception.Message)" }
if ($existe.Count) { throw "A versão $Versao já existe no GitHub (publicada ou em rascunho)" }
if ($SoConferir) { Write-Host "Tudo certo para publicar $Versao em $Repo. Notas:"; Write-Host $Notas; exit 0 }

# 1. troca a versão
$conf = Join-Path $root 'src-tauri\tauri.conf.json'
$txt = [IO.File]::ReadAllText($conf)
$txt = [regex]::Replace($txt, '"version":\s*"[^"]+"', "`"version`": `"$Versao`"", 1)
[IO.File]::WriteAllText($conf, $txt, $utf8)
$cargo = Join-Path $root 'src-tauri\Cargo.toml'
$txt = [IO.File]::ReadAllText($cargo)
$txt = [regex]::Replace($txt, '(?m)^version\s*=\s*"[^"]+"', "version = `"$Versao`"", 1)
[IO.File]::WriteAllText($cargo, $txt, $utf8)
Write-Host "Versão: $Versao"

# 2. compila e assina
& powershell -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-installer.ps1')
if ($LASTEXITCODE -ne 0) { throw 'Falha no build' }
$nsis = Join-Path $root 'src-tauri\target\release\bundle\nsis'
$exeName = "StruturaNotes_${Versao}_x64-setup.exe"
$exe = Join-Path $nsis $exeName
$sig = "$exe.sig"
if (-not (Test-Path $sig)) { throw "Assinatura não encontrada: $sig (a chave foi carregada?)" }

# 3. latest.json
$url = "https://github.com/$Repo/releases/download/v$Versao/$exeName"
$latest = [ordered]@{
  version   = $Versao
  notes     = $Notas
  pub_date  = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
  platforms = [ordered]@{ 'windows-x86_64' = [ordered]@{ signature = (Get-Content $sig -Raw).Trim(); url = $url } }
}
$latestFile = Join-Path $nsis 'latest.json'
[IO.File]::WriteAllText($latestFile, ($latest | ConvertTo-Json -Depth 5), $utf8)

# 4. commit da versão
$msgFile = [IO.Path]::GetTempFileName(); [IO.File]::WriteAllText($msgFile, "Versão $Versao`n`n$Notas`n", $utf8)
git add -A; git commit -q -F $msgFile; Remove-Item $msgFile; git push -q origin HEAD; if ($LASTEXITCODE -ne 0) { throw "Falha no git push" }

# 5. release no GitHub: nasce como rascunho e só aparece para os apps com os 3 arquivos conferidos
$ErrorActionPreference = 'Stop'
$sha = git rev-parse HEAD
$body = @{ tag_name = "v$Versao"; target_commitish = $sha; name = "StruturaNotes $Versao"; draft = $true; body = $(if ($Notas) { $Notas } else { "Versão $Versao" }) } | ConvertTo-Json
$rel = Invoke-RestMethod -Method Post -Uri "$api/releases" -Headers $h -Body ($utf8.GetBytes($body)) -ContentType 'application/json'
$up = $rel.upload_url -replace '\{.*\}$', ''
foreach ($f in @($exe, $sig, $latestFile)) {
  $n = Split-Path $f -Leaf
  $a = Invoke-RestMethod -Method Post -Uri "$up`?name=$n" -Headers $h -InFile $f -ContentType 'application/octet-stream'
  if ($a.state -ne 'uploaded' -or $a.size -ne (Get-Item $f).Length) { throw "Envio incompleto: $n (a release ficou em rascunho)" }
  Write-Host "  enviado: $n"
}
$rel = Invoke-RestMethod -Method Patch -Uri "$api/releases/$($rel.id)" -Headers $h -Body '{"draft":false,"make_latest":"true"}' -ContentType 'application/json'
if ($rel.draft -or -not $rel.html_url) { throw 'A release não saiu do rascunho' }
Copy-Item $exe (Join-Path $root 'dist') -Force
Write-Host "Publicado: $($rel.html_url)"
