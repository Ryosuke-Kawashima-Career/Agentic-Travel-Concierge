<#
.SYNOPSIS
  Builds and deploys Meridian to Google Cloud Run.

.DESCRIPTION
  Reads credentials from .env, stores server-side secrets in Secret Manager,
  builds the image with Cloud Build, deploys it to Cloud Run, and sets APP_URL
  to the deployed URL. Safe to re-run: existing resources are reused and each
  run adds a new secret version only when the value changed.

.EXAMPLE
  ./deploy.ps1 -ProjectId my-gcp-project
  ./deploy.ps1 -ProjectId my-gcp-project -Region us-central1 -Service meridian
#>
param(
  [Parameter(Mandatory = $true)][string]$ProjectId,
  [string]$Region = 'asia-northeast1',
  [string]$Service = 'meridian',
  [string]$Repository = 'meridian',
  [string]$EnvFile = '.env'
)

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Read-DotEnv([string]$Path) {
  if (-not (Test-Path $Path)) { throw "Env file '$Path' not found. Copy .env.example to .env and fill it in." }
  $values = @{}
  foreach ($line in Get-Content $Path) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$') {
      $values[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'")
    }
  }
  return $values
}

function Invoke-Gcloud {
  & gcloud @args
  if ($LASTEXITCODE -ne 0) { throw "gcloud $($args -join ' ') failed (exit $LASTEXITCODE)" }
}

function Set-Secret([string]$Name, [string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value)) {
    Write-Warning "$Name is empty in $EnvFile; skipping."
    return $false
  }
  & gcloud secrets describe $Name --project $ProjectId *> $null
  if ($LASTEXITCODE -ne 0) {
    Invoke-Gcloud secrets create $Name --project $ProjectId --replication-policy automatic | Out-Null
  } else {
    $current = & gcloud secrets versions access latest --secret $Name --project $ProjectId 2>$null
    if ($LASTEXITCODE -eq 0 -and $current -eq $Value) { return $true }
  }
  $tmp = New-TemporaryFile
  try {
    [IO.File]::WriteAllText($tmp.FullName, $Value)
    Invoke-Gcloud secrets versions add $Name --project $ProjectId --data-file $tmp.FullName | Out-Null
  } finally {
    Remove-Item $tmp -Force
  }
  return $true
}

$envValues = Read-DotEnv $EnvFile
$image = "$Region-docker.pkg.dev/$ProjectId/$Repository/$Service" + ':' + (Get-Date -Format 'yyyyMMdd-HHmmss')

Write-Host '==> Enabling required APIs'
Invoke-Gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com --project $ProjectId

Write-Host '==> Ensuring Artifact Registry repository'
& gcloud artifacts repositories describe $Repository --location $Region --project $ProjectId *> $null
if ($LASTEXITCODE -ne 0) {
  Invoke-Gcloud artifacts repositories create $Repository --repository-format docker --location $Region --project $ProjectId
}

Write-Host '==> Syncing secrets to Secret Manager'
$secretNames = @('GEMINI_API_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET')
$secretBindings = @()
foreach ($name in $secretNames) {
  if (Set-Secret $name $envValues[$name]) { $secretBindings += "$name=${name}:latest" }
}

$projectNumber = (& gcloud projects describe $ProjectId --format 'value(projectNumber)')
$runServiceAccount = "$projectNumber-compute@developer.gserviceaccount.com"
foreach ($binding in $secretBindings) {
  $name = $binding.Split('=')[0]
  Invoke-Gcloud secrets add-iam-policy-binding $name --project $ProjectId `
    --member "serviceAccount:$runServiceAccount" --role roles/secretmanager.secretAccessor --quiet *> $null
}

Write-Host "==> Building image $image"
$mapsKey = $envValues['VITE_GOOGLE_MAPS_API_KEY']
Invoke-Gcloud builds submit --project $ProjectId --config cloudbuild.yaml `
  --substitutions "_IMAGE=$image,_MAPS_KEY=$mapsKey" .

Write-Host "==> Deploying Cloud Run service $Service"
$plainEnv = @()
foreach ($name in @('STRIPE_PUBLIC_KEY', 'STRIPE_EMAIL')) {
  if ($envValues[$name]) { $plainEnv += "$name=$($envValues[$name])" }
}
$deployArgs = @(
  'run', 'deploy', $Service,
  '--image', $image,
  '--project', $ProjectId,
  '--region', $Region,
  '--allow-unauthenticated',
  # In-memory trip/payment state: keep exactly one warm instance.
  '--min-instances', '1',
  '--max-instances', '1',
  '--memory', '1Gi',
  '--cpu', '1',
  '--timeout', '300'
)
if ($secretBindings.Count -gt 0) { $deployArgs += @('--set-secrets', ($secretBindings -join ',')) }
if ($plainEnv.Count -gt 0) { $deployArgs += @('--update-env-vars', ($plainEnv -join ',')) }
Invoke-Gcloud @deployArgs

$url = (& gcloud run services describe $Service --project $ProjectId --region $Region --format 'value(status.url)')
Write-Host "==> Setting APP_URL=$url"
Invoke-Gcloud run services update $Service --project $ProjectId --region $Region --update-env-vars "APP_URL=$url"

Write-Host ''
Write-Host "Deployed: $url"
Write-Host "Next: add '$url/*' to the Google Maps key's HTTP referrer restrictions."
