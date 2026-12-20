# ZecBrew in Telegram: opens an HTTPS tunnel to this PC and starts the till with the bot.
# First put BOT_TOKEN and OWNER_TG_IDS into env.testnet. Stop with Ctrl+C.
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)

if (-not (Select-String -Path env.testnet -Pattern '^BOT_TOKEN=\S+' -Quiet)) {
  Write-Host 'Add BOT_TOKEN=... (from @BotFather) and OWNER_TG_IDS=... to env.testnet first.'
  exit 1
}
if (Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue) {
  Write-Host 'Port 3001 is busy: stop the local till first.'
  exit 1
}

$log = Join-Path $env:TEMP 'zecbrew-tunnel.log'
$tunnel = Start-Process cloudflared -ArgumentList 'tunnel', '--url', 'http://127.0.0.1:3001' -RedirectStandardError $log -WindowStyle Hidden -PassThru
try {
  $url = $null
  foreach ($i in 1..40) {
    Start-Sleep -Milliseconds 750
    $hit = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($hit) { $url = $hit.Matches[0].Value; break }
  }
  if (-not $url) { throw "Tunnel did not start, see $log" }
  Write-Host "Public address: $url"
  $env:PUBLIC_URL = $url
  $env:DEV_AUTH = '0'
  $env:PORT = '3001'
  $env:DB_PATH = './data/telegram.db'
  npm.cmd run testnet
}
finally {
  Stop-Process -Id $tunnel.Id -ErrorAction SilentlyContinue
}
