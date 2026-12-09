param([switch]$OpenBrowser)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $projectRoot
$python = (Get-Command python -ErrorAction Stop).Source
& $python -c "import cryptography, openpyxl, qrcode" 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Instalando bibliotecas do painel...' -ForegroundColor Yellow
    & $python -m pip install -r requirements.txt
    if ($LASTEXITCODE -ne 0) { throw 'Não foi possível instalar as dependências do painel.' }
}
if ($OpenBrowser) { $env:MADEIRA_OPEN_BROWSER = '1' }
& $python server.py
