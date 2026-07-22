param(
  [string]$EnvPath = ".env",
  [string]$CsvPath = "dataset/semiconductor_yield_forecasting_data.csv",
  [switch]$SkipRiskAnalysis
)

$ErrorActionPreference = "Stop"

function Read-EnvFile {
  param([string]$Path)

  if (-not (Test-Path -LiteralPath $Path)) {
    throw "Environment file not found: $Path"
  }

  $map = @{}
  foreach ($line in Get-Content -LiteralPath $Path) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith("#")) {
      continue
    }

    if ($trimmed -match '^\s*([^=]+)=(.*)$') {
      $key = $matches[1].Trim()
      $value = $matches[2].Trim()
      $map[$key] = $value
    }
  }

  return $map
}

$envMap = Read-EnvFile -Path $EnvPath

$supabaseUrl = $envMap["SUPABASE_URL"]
if (-not $supabaseUrl) {
  throw "SUPABASE_URL is missing in $EnvPath"
}

$anonKey = $envMap["VITE_SUPABASE_ANON_KEY"]
if (-not $anonKey) {
  $anonKey = $envMap["SUPABASE_ANON_KEY"]
}
if (-not $anonKey) {
  throw "VITE_SUPABASE_ANON_KEY or SUPABASE_ANON_KEY is missing in $EnvPath"
}

if (-not (Test-Path -LiteralPath $CsvPath)) {
  throw "Dataset CSV not found: $CsvPath"
}

$csvText = Get-Content -LiteralPath $CsvPath -Raw
$functionBase = $supabaseUrl.TrimEnd("/")
$commonHeaders = @{
  apikey = $anonKey
  Authorization = "Bearer $anonKey"
}

Write-Host "Importing dataset CSV into Supabase..."
$importResponse = Invoke-RestMethod `
  -Method Post `
  -Uri "$functionBase/functions/v1/fetch-wafer-data" `
  -Headers ($commonHeaders + @{ "Content-Type" = "text/csv; charset=utf-8" }) `
  -Body $csvText

$importResponse | ConvertTo-Json -Depth 8

if (-not $SkipRiskAnalysis) {
  Write-Host "Rebuilding yield risk results..."
  $riskResponse = Invoke-RestMethod `
    -Method Post `
    -Uri "$functionBase/functions/v1/analyze-yield-risk" `
    -Headers ($commonHeaders + @{ "Content-Type" = "application/json" }) `
    -Body "{}"

  $riskResponse | ConvertTo-Json -Depth 8
}

Write-Host "Dataset import complete."
