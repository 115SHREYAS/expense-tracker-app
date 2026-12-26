# Windows only. Keep the upload key outside the checkout and out of installer folders.
param(
    [Parameter(Mandatory)][string] $KeyDirectory,
    [Parameter(Mandatory)][string] $OutputBundle,
    [switch] $InitializeUploadKey
)
$ErrorActionPreference = 'Stop'
$bundle = Join-Path $PSScriptRoot '../app/build/outputs/bundle/smsRelease/app-sms-release.aab'
if (!(Test-Path -LiteralPath $bundle -PathType Leaf)) { throw 'Build :app:bundleSmsRelease first.' }
if ((Test-Path -LiteralPath $OutputBundle) -or !$OutputBundle.EndsWith('.aab')) {
    throw 'Choose an unused .aab output name.'
}
$store = Join-Path $KeyDirectory 'sms-upload.p12'
$protected = Join-Path $KeyDirectory 'password.dpapi'
if ($InitializeUploadKey) {
    if (Test-Path -LiteralPath $KeyDirectory) { throw 'Choose a new key directory for initial setup.' }
    $directory = New-Item -ItemType Directory -Path $KeyDirectory
    $acl = Get-Acl -LiteralPath $directory.FullName
    $acl.SetAccessRuleProtection($true, $false)
    $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $owner, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
    Set-Acl -LiteralPath $directory.FullName -AclObject $acl
    $random = [byte[]]::new(36)
    $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($random) } finally { $generator.Dispose() }
    $secret = ConvertTo-SecureString ([Convert]::ToBase64String($random)) -AsPlainText -Force
    ConvertFrom-SecureString $secret | Set-Content -LiteralPath $protected
} else {
    $secret = Get-Content -LiteralPath $protected | ConvertTo-SecureString
}
try {
    $env:EXPENSE_SMS_UPLOAD_PASSWORD = [Net.NetworkCredential]::new('', $secret).Password
    if ($InitializeUploadKey) {
        & keytool -genkeypair -keystore $store -storetype PKCS12 -alias upload -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Expense Tracker SMS Upload' -storepass:env EXPENSE_SMS_UPLOAD_PASSWORD
        if ($LASTEXITCODE) { throw 'Could not create the upload key.' }
    }
    & jarsigner -keystore $store -storepass:env EXPENSE_SMS_UPLOAD_PASSWORD -signedjar $OutputBundle $bundle upload
    if ($LASTEXITCODE) { throw 'Bundle signing failed.' }
    & jarsigner -verify -strict -keystore $store -storepass:env EXPENSE_SMS_UPLOAD_PASSWORD $OutputBundle upload
    if ($LASTEXITCODE) { throw 'Bundle signature verification failed.' }
    Get-FileHash -LiteralPath $OutputBundle -Algorithm SHA256
} finally {
    Remove-Item Env:EXPENSE_SMS_UPLOAD_PASSWORD -ErrorAction SilentlyContinue
    $secret.Dispose()
}
