# Personal Android release candidate

## 1.0.2 personal SMS update · code 17

This update keeps the existing package, signing identity, permissions and Room schema. It fixes a missed background delivery during startup and adds optional encrypted SMS capture after login expiry or biometric lock. New Android logins last 30 days once the updated Worker is deployed separately. Installing the APK alone leaves the server deadline unchanged. The [SMS guide](SMS-BETA.md) describes the new status under Manage capture.

The combined 1.0.2 build includes salary cycles, group settlements and the redesigned screens. Verify that its Worker is live with migrations through 0015 before installing. Use the SHA-256 recorded by the build machine for the combined APK. The earlier SMS-only candidate also used code 17 and has a different digest. From the android folder, run the following on the original Windows signing machine with the existing personal identity. Use the signed 1.0.0 or 1.0.1 installer as the previous APK.

```powershell
$ErrorActionPreference = 'Stop'
$hash = Read-Host 'Unsigned APK SHA-256 from the combined build'
$unsigned = '..\v1.0.2\ExpenseTracker-1.0.2-PersonalSMS-unsigned.apk'
$previous = Read-Host 'Full path to the signed previous personal APK'
$output = Join-Path (Split-Path $previous) 'ExpenseTracker-1.0.2-PersonalSMS.apk'
$keyDirectory = Read-Host 'Directory containing the existing personal identity'
& .\tools\Sign-PersonalApk.ps1 -KeyDirectory $keyDirectory -PreviousApk $previous -UnsignedApk $unsigned -ExpectedSha256 $hash -OutputApk $output
```

Verify the signed hash after transfer. Android should offer **Update**. Keep the existing installation and its data. The build is unsigned until the script succeeds.

## Archived releases through 1.0.0

**Unsigned. Hold installation until signing and hosted verification.** The app targets https://expenses.shreyasbuilds.dev/ and expects mobile protocol 1 and D1 through 0009. [Production approval and rollback](../docs/android-rollout.md), [verification results](VERIFICATION.md) and [Galaxy acceptance](GALAXY.md) are separate gates. No synthetic result qualifies an automation rule. Posting stays off.

## Verify the transfer

Use a private transfer to the original Windows machine. Compare the ZIP SHA-256 with the independently supplied digest before extracting. The archive includes the unsigned APKs, SHA256SUMS, instructions and tools. Keep these files outside the key directory. Never transfer passwords, keys, DPAPI files, real records or device backups here.

| Personal SMS APK | Build source | Code | Unsigned SHA-256 |
| --- | --- | --- | --- |
| ExpenseTracker-0.9.0-PersonalSMS-unsigned.apk | ce31a4a | 14 | `f8d4240dca79334d6932ab0c80c9549ac24a641e746b5ccdefba163bd1a033d0` |
| ExpenseTracker-1.0.0-PersonalSMS-unsigned.apk | 58724b1 | 15 | `ca2dc1c48ae721313fce5c8ca04c6b2fe9df4aef0bddb6c165be63d30242eed3` |

Both use dev.expense.tracker.sms, min API 26, target 36, Room 2 and the optional capture channels. Use 1.0.0 for the candidate. A direct 13 → 15 upgrade is intended. Use 14 to check the staged upgrade separately. Never downgrade. Preserve earlier signed APKs.

## Sign on the original machine

Use the original Windows account with the dedicated personal.p12 and password.dpapi, JDK 17, Python 3.10+ as python, ANDROID_HOME and Build Tools 36.0.0. Stop if anything is missing or the certificate differs. Do not initialize a key, use the Play upload key, disable security policy or put secrets on the command line.

From the extracted archive's android directory, use PowerShell. These commands assume the recorded signed code 13 installer. For 14 → 15 use the verified signed code 14 file as the previous APK and check its recorded signed digest instead. For 13 → 14 substitute the version and unsigned digest from the first row.

```powershell
$ErrorActionPreference = 'Stop'
$version = '1.0.0'
$hash = 'ca2dc1c48ae721313fce5c8ca04c6b2fe9df4aef0bddb6c165be63d30242eed3'
$previous = 'E:\expense-android-tools\ExpenseTracker-0.6.0-PersonalSMS.apk'
$priorHash = '7D563990DF164517EFC57EC5D8C395AA3D0AFC0C7CC944F3E7576FAEDB02C8BC'
if ((Get-FileHash -LiteralPath $previous).Hash -ne $priorHash) { throw 'Check previous installer' }
$unsigned = "..\v$version\ExpenseTracker-$version-PersonalSMS-unsigned.apk"
$output = "E:\expense-android-tools\ExpenseTracker-$version-PersonalSMS.apk"
python -B .\tools\check_personal.py $unsigned --sha256 $hash
if ($LASTEXITCODE) { throw 'Check transferred APK' }
$keyDirectory = Read-Host 'Directory containing the existing personal identity'
& .\tools\Sign-PersonalApk.ps1 -KeyDirectory $keyDirectory -PreviousApk $previous -UnsignedApk $unsigned -ExpectedSha256 $hash -OutputApk $output
& "$env:ANDROID_HOME\build-tools\36.0.0\apksigner.bat" verify --verbose --print-certs $output
if ($LASTEXITCODE) { throw 'Do not install' }
Get-FileHash -LiteralPath $output -Algorithm SHA256
```

The script verifies the previous signer and increasing version, stages a new APK, checks one signer, v2 and v3, validates the package and 16 KB alignment and refuses to replace an output file. Require certificate SHA-256 `91074c607f0d96b7d6a926bee94a0aff423d503a4ccb25d66a90b6acf1eecee2`. Record the **signed** file hash separately before transferring it. Compare again after transfer. Keep Play Protect enabled. Stop if Android does not offer Update over an existing installation. Never clear storage or uninstall to force an upgrade.

## Rebuild from source if needed

Use a clean trusted copy of the selected source with the [build prerequisites](README.md#build) and Node 24. From android run

```powershell
npm ci --prefix ..\frontend --no-audit --no-fund
if ($LASTEXITCODE) { throw 'Dependency install failed' }
.\gradlew.bat -PincludeSmsBeta=true "-PexpenseServer=https://expenses.shreyasbuilds.dev/" :app:assembleSmsRelease :app:bundleSmsRelease
if ($LASTEXITCODE) { throw 'Build failed' }
```

Use the reviewed signing tools from the release package. Verify the rebuilt app/build/outputs/apk/sms/release/app-sms-release-unsigned.apk with check_personal.py, record its own SHA-256 and use that specific path and digest for signing after checking the build provenance. Platform differences can change ZIP bytes. Never substitute a newly computed digest to accept a mismatched transfer.
