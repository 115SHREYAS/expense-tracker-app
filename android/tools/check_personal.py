"""Check an external release APK before signing or installing it."""
import argparse
import hashlib
import os
import re
import subprocess
from pathlib import Path
from zipfile import ZipFile

import check_manifests
import check_profile

ORIGIN = b"https://expenses.shreyasbuilds.dev/"
VERSIONS = {14: "0.9.0", 15: "1.0.0", 16: "1.0.1", 17: "1.0.2"}


def check(apk, expected):
    digest = hashlib.sha256(apk.read_bytes()).hexdigest()
    if expected and digest != expected.lower():
        raise SystemExit("Unexpected APK digest")
    tools = Path(os.environ["ANDROID_HOME"]) / "build-tools/36.0.0"
    ext = ".exe" if os.name == "nt" else ""

    def dump(kind, *args):
        return subprocess.check_output([tools / ("aapt" + ext), "dump", kind, apk, *args]).decode("utf8")

    badging = dump("badging")
    package = re.match(r"package: name='dev\.expense\.tracker\.sms' versionCode='(\d+)' versionName='([^']+)'", badging)
    if not package or VERSIONS.get(int(package[1])) != package[2] or "application-debuggable" in badging:
        raise SystemExit("Unexpected package, build type or version")
    if "sdkVersion:'26'" not in badging or "targetSdkVersion:'36'" not in badging:
        raise SystemExit("Unexpected SDK levels")
    permissions = set(re.findall(r"uses-permission[^:]*: name='([^']+)'", dump("permissions")))
    expected_permissions = {"android.permission." + name for name in (
        "RECEIVE_SMS", "POST_NOTIFICATIONS", "INTERNET", "WAKE_LOCK", "ACCESS_NETWORK_STATE",
        "RECEIVE_BOOT_COMPLETED", "FOREGROUND_SERVICE", "USE_BIOMETRIC", "USE_FINGERPRINT")}
    expected_permissions.add("dev.expense.tracker.sms.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION")
    if permissions != expected_permissions:
        raise SystemExit("Unexpected personal APK permissions")
    manifest = dump("xmltree", "AndroidManifest.xml")
    for flag in ("allowBackup", "usesCleartextTraffic"):
        if not re.search(r"android:" + flag + r"\(0x[0-9a-f]+\)=\(type 0x12\)0x0\s", manifest):
            raise SystemExit(f"Expected {flag} disabled")
    blocks = re.split(r"\n\s*E: ", manifest)
    for component, permission in (("PaymentListener", "BIND_NOTIFICATION_LISTENER_SERVICE"),
                                  ("BankSmsReceiver", "BROADCAST_SMS")):
        matches = [block for block in blocks if f'"dev.expense.tracker.capture.{component}"' in block]
        if len(matches) != 1 or f'"android.permission.{permission}"' not in matches[0]:
            raise SystemExit(f"Missing protected {component}")
    subprocess.run([tools / ("zipalign" + ext), "-c", "-P", "16", "4", apk], check=True)
    check_manifests.check_package("smsRelease", "release", apk)
    with ZipFile(apk) as archive:
        check_profile.check(archive)
        dex = [archive.read(f) for f in archive.namelist() if f.endswith(".dex")]
        if not any(ORIGIN in data for data in dex) or any(
                b"ledger.example.test" in data or b"127.0.0.1:8787" in data for data in dex):
            raise SystemExit("Expected the personal HTTPS origin and no demo URL")
    print(package[0], digest)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("--sha256", help="Expected digest of the transferred APK")
    args = parser.parse_args()
    check(args.apk, args.sha256)
