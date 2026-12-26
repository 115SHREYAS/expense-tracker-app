# Windows only. Use the existing personal identity. Never initialize or replace keys here.
param(
    [Parameter(Mandatory)][string]$KeyDirectory,
    [Parameter(Mandatory)][string]$PreviousApk,
    [Parameter(Mandatory)][string]$OutputApk,
    [string]$UnsignedApk,
    [ValidatePattern('^[0-9a-fA-F]{64}$')][string]$ExpectedSha256
)
$ErrorActionPreference = 'Stop'
$tools = Join-Path $env:ANDROID_HOME 'build-tools/36.0.0'
$source = Join-Path $PSScriptRoot '../app/build/outputs/apk/sms/release/app-sms-release-unsigned.apk'
if ($UnsignedApk) {
    if (!$ExpectedSha256) { throw 'Supply the recorded SHA-256 for an external APK.' }
    $source = (Resolve-Path -LiteralPath $UnsignedApk).Path
}
$sourceHash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
if ($ExpectedSha256 -and $sourceHash -ne $ExpectedSha256) { throw 'Unexpected unsigned APK hash.' }
$store = Join-Path $KeyDirectory 'personal.p12'
$protected = Join-Path $KeyDirectory 'password.dpapi'
$stage = Join-Path $env:TEMP ("expense-" + [guid]::NewGuid() + ".apk")
if ((Test-Path -LiteralPath $OutputApk) -or !$OutputApk.EndsWith('.apk')) { throw 'Choose a new APK path.' }
function Test-PersonalSignature([string]$File) {
    $details = & "$tools/apksigner.bat" verify --verbose --print-certs $File
    if ($LASTEXITCODE) { throw 'Signature verification failed.' }
    foreach ($line in @('Verified using v2 scheme (APK Signature Scheme v2): true',
                         'Verified using v3 scheme (APK Signature Scheme v3): true',
                         'Number of signers: 1',
                         'Signer #1 certificate SHA-256 digest: 91074c607f0d96b7d6a926bee94a0aff423d503a4ccb25d66a90b6acf1eecee2')) {
        if ($line -notin $details) { throw "Missing signature property $line" }
        Write-Output $line
    }
}
function Get-PersonalVersion([string]$File) {
    $details = & "$tools/aapt.exe" dump badging $File
    if ($LASTEXITCODE -or $details -match '^application-debuggable' -or
        $details[0] -notmatch "^package: name='dev\.expense\.tracker\.sms' versionCode='(\d+)'") {
        throw 'Expected a non-debuggable personal SMS app.'
    }
    return [int]$Matches[1]
}
$oldHash = (Get-FileHash -LiteralPath $PreviousApk).Hash
Test-PersonalSignature $PreviousApk
if ((Get-PersonalVersion $source) -le (Get-PersonalVersion $PreviousApk)) { throw 'Version code must increase.' }
& python -B "$PSScriptRoot/check_personal.py" $source
if ($LASTEXITCODE) { throw 'Personal release validation failed.' }
try {
    $secret = Get-Content -LiteralPath $protected | ConvertTo-SecureString
    try {
        $env:EXPENSE_PERSONAL_SIGNING_PASSWORD = [Net.NetworkCredential]::new('', $secret).Password
        & "$tools/apksigner.bat" sign --ks $store --ks-type PKCS12 --ks-key-alias personal --ks-pass env:EXPENSE_PERSONAL_SIGNING_PASSWORD --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --out $stage $source
        if ($LASTEXITCODE) { throw 'Signing failed.' }
    } finally {
        Remove-Item Env:EXPENSE_PERSONAL_SIGNING_PASSWORD -ErrorAction SilentlyContinue
        $secret.Dispose()
    }
    if ((Get-FileHash -LiteralPath $source).Hash -ne $sourceHash) { throw 'Unsigned APK changed.' }
    Test-PersonalSignature $stage
    if ((Get-PersonalVersion $stage) -ne (Get-PersonalVersion $source)) { throw 'Version mismatch.' }
    & "$tools/zipalign.exe" -c -P 16 4 $stage
    if ($LASTEXITCODE) { throw 'Alignment verification failed.' }
    & python -B "$PSScriptRoot/check_personal.py" $stage
    if ($LASTEXITCODE) { throw 'Signed release validation failed.' }
    if ((Get-FileHash -LiteralPath $PreviousApk).Hash -ne $oldHash) { throw 'Previous APK changed.' }
    [IO.File]::Copy($stage, $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputApk), $false)
    Get-FileHash -LiteralPath $OutputApk -Algorithm SHA256
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage }
}
