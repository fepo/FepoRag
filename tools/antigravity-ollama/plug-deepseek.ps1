param(
  [string]$Model = "deepseek-r1:8b",
  [string]$BaseUrl = "http://127.0.0.1:11434",
  [switch]$SkipPull
)

$ErrorActionPreference = "Stop"

Write-Host "== FepoRag Studio: Plugando DeepSeek local via Ollama ==" -ForegroundColor Cyan

if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
  Write-Error "Ollama não encontrado no PATH. Instale em https://ollama.com/download"
  exit 1
}

try {
  $tags = Invoke-RestMethod -Uri "$($BaseUrl.TrimEnd('/'))/api/tags" -Method Get -TimeoutSec 5
} catch {
  Write-Host "Servidor Ollama offline. Iniciando 'ollama serve' em segundo plano..." -ForegroundColor Yellow
  Start-Process -FilePath "ollama" -ArgumentList "serve" -WindowStyle Hidden | Out-Null
  Start-Sleep -Seconds 3
  $tags = Invoke-RestMethod -Uri "$($BaseUrl.TrimEnd('/'))/api/tags" -Method Get -TimeoutSec 10
}

$installed = @($tags.models | ForEach-Object { $_.name })
if (-not $SkipPull -and ($installed -notcontains $Model)) {
  Write-Host "Baixando modelo local '$Model' (sem limite de uso, roda na sua RTX 2060)..." -ForegroundColor Cyan
  ollama pull $Model
  if ($LASTEXITCODE -ne 0) {
    Write-Error "Falha ao baixar $Model"
    exit $LASTEXITCODE
  }
} else {
  Write-Host "Modelo '$Model' já está instalado (ou download ignorado)." -ForegroundColor Green
}

Write-Host "Testando resposta local de '$Model'..." -ForegroundColor Cyan
$body = @{
  model = $Model
  stream = $false
  messages = @(
    @{ role = "system"; content = "Responda em português brasileiro em uma frase curta." },
    @{ role = "user"; content = "Confirme que você está rodando localmente para a agência FepoRag." }
  )
  options = @{ num_ctx = 4096; num_predict = 512; temperature = 0.2 }
} | ConvertTo-Json -Depth 6

$res = Invoke-RestMethod -Uri "$($BaseUrl.TrimEnd('/'))/api/chat" -Method Post -ContentType "application/json" -Body $body -TimeoutSec 180
$reply = ($res.message.content -replace '(?is)<think>.*?</think>', '').Trim()

Write-Host "`nResposta do DeepSeek local:" -ForegroundColor Green
Write-Host $reply
Write-Host "`nPronto! Como usar na agência FepoRag:" -ForegroundColor Cyan
Write-Host "  1) MCP studio_local_assist: passe model='$Model'"
Write-Host "  2) Agente local:  python tools/antigravity-ollama/agent.py --model $Model"
Write-Host "  3) Padrão global: `$env:OLLAMA_MODEL='$Model'"
Write-Host "  4) Alternar rápido: qwen2.5-coder:7b (código) | qwen3:8b (design/geral) | $Model (raciocínio)"
