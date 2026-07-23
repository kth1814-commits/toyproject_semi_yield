param(
  [string]$EnvPath = ".env",
  [string]$CsvPath = "dataset/semiconductor_yield_forecasting_data.csv",
  [string]$PdfPath = "dataset/yield.pdf",
  [string]$NotebookPath = "dataset/[yield-code].ipynb",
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

function Get-NotebookText {
  param([string]$Path)

  try {
    $notebook = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
  } catch {
    return "Jupyter Notebook analysis note. Core topic: yield EDA, logistic regression, scatter plots, feature analysis, and class imbalance experiments."
  }

  $parts = @()
  foreach ($cell in $notebook.cells) {
    $source = ($cell.source -join "").Trim()
    if (-not $source) {
      continue
    }

    if ($cell.cell_type -eq "markdown") {
      $parts += "## Markdown`n$source"
    } elseif ($cell.cell_type -eq "code") {
      $parts += "## Code`n$source"
    }
  }

  $text = ($parts -join "`n`n").Trim()
  if (-not $text) {
    return "Jupyter Notebook analysis note. Core topic: yield EDA, logistic regression, scatter plots, feature analysis, and class imbalance experiments."
  }

  return $text
}

function Get-PdfText {
  param([string]$Path)

  $fallback = @"
Toy Project report on semiconductor yield degradation analysis and prediction.
Key topics:
- 1,250 wafer observations across a 50-day process window.
- Yield range 0.15 to 0.98.
- Main explanatory variables: critical dimension, Vth, oxide thickness, defect density, resistance.
- Correlation insight: critical dimension, Vth, and oxide thickness are prominent candidates.
- Random Forest outperforms linear regression in the report.
- ADASYN improves minority-class recall in the classification experiment.
"@

  $escapedPath = $Path.Replace("\", "\\")
  $python = @"
from pathlib import Path

try:
    from pypdf import PdfReader
    path = Path(r"$escapedPath")
    reader = PdfReader(str(path))
    text = "\n\n".join(page.extract_text() or "" for page in reader.pages).strip()
    if text:
        print(text)
except Exception:
    pass
"@

  $result = $python | python - 2>$null
  if (-not $result) {
    return $fallback.Trim()
  }

  return (($result -join "`n").Trim())
}

function Build-YieldDocuments {
  param(
    [string]$PdfText,
    [string]$NotebookText
  )

  return @(
    @{
      id = "00000000-0000-0000-0000-000000000101"
      document_type = "yield_report"
      title = "1st Yield Degradation Analysis Report"
      source_path = "yield.pdf"
      source_uri = "/yield.pdf"
      content_hash = "yield-pdf-v1"
      summary = "Report covering yield degradation drivers across 1,250 wafers and the process variables most strongly associated with yield loss."
      metadata = @{
        lot_id = "LOT_0001"
        yield_grade = "medium"
        related_process_variables = @("critical_dimension", "vth", "oxide_thickness", "defect_density", "resistance")
        source_kind = "pdf"
        content = $PdfText
      }
    },
    @{
      id = "00000000-0000-0000-0000-000000000102"
      document_type = "analysis_note"
      title = "Yield Analysis Jupyter Notebook"
      source_path = "yield-code.ipynb"
      source_uri = "https://colab.research.google.com/drive/1cz92tfLeBK5IyVjmw56b85khFxSZeKMX?usp=drive_link"
      content_hash = "yield-code-ipynb-v1"
      summary = "Notebook covering EDA, logistic regression, correlation analysis, scatter plots, and class imbalance experiments."
      metadata = @{
        lot_id = "LOT_0001"
        yield_grade = "medium"
        related_process_variables = @("critical_dimension", "vth", "defect_density", "resistance", "oxide_thickness")
        source_kind = "notebook"
        content = $NotebookText
      }
    }
  )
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

if (-not (Test-Path -LiteralPath $PdfPath)) {
  throw "PDF file not found: $PdfPath"
}

if (-not (Test-Path -LiteralPath $NotebookPath)) {
  throw "Notebook file not found: $NotebookPath"
}

$csvText = Get-Content -LiteralPath $CsvPath -Raw
$pdfText = Get-PdfText -Path $PdfPath
$notebookText = Get-NotebookText -Path $NotebookPath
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

$documents = Build-YieldDocuments -PdfText $pdfText -NotebookText $notebookText

Write-Host "Synchronizing yield documents to Supabase and Pinecone..."
$syncHeaders = $commonHeaders.Clone()
if ($envMap["VECTOR_SYNC_SECRET"]) {
  $syncHeaders["x-function-secret"] = $envMap["VECTOR_SYNC_SECRET"]
}

$syncResponse = Invoke-RestMethod `
  -Method Post `
  -Uri "$functionBase/functions/v1/sync-yield-vectors" `
  -Headers ($syncHeaders + @{ "Content-Type" = "application/json" }) `
  -Body (@{ action = "upsert"; reindex = $true; limit = 100; documents = $documents } | ConvertTo-Json -Depth 16)

$syncResponse | ConvertTo-Json -Depth 8

Write-Host "Dataset import complete."
