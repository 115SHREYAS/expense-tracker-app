"""Check merged manifests and optionally the packaged capture code in each APK."""
import argparse
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

ANDROID = "{http://schemas.android.com/apk/res/android}"
BUILD = Path(__file__).resolve().parents[1] / "app/build"
ROOT = BUILD / "intermediates/merged_manifests"
VARIANTS = ("personalDebug", "personalRelease", "playDebug", "playRelease", "personalBenchmark")


def check(variant):
    files = list((ROOT / variant).glob("process*Manifest/AndroidManifest.xml"))
    if len(files) != 1:
        raise SystemExit(f"{variant} needs one merged manifest. Run the process manifest tasks first.")
    root = ElementTree.parse(files[0]).getroot()
    permissions = {e.get(ANDROID + "name") for e in root if e.tag.startswith("uses-permission")}
    components = {e.get(ANDROID + "name"): e for e in root.find("application")}
    actions = {e.get(ANDROID + "name") for e in root.iter("action")}
    personal_debug = variant == "personalDebug"
    services = root.findall("application/service")
    listeners = [e.get(ANDROID + "name") for e in services
                 if e.get(ANDROID + "permission") == "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"]
    sms = {p for p in permissions if "SMS" in p or "MMS" in p or "WAP_PUSH" in p}

    def require(ok, what):
        if not ok:
            raise SystemExit(f"{variant} failed the {what} check")

    # Retrofit, WorkManager and the optional AndroidX biometric prompt.
    allowed = {"android.permission." + p for p in (
        "INTERNET", "ACCESS_NETWORK_STATE", "WAKE_LOCK", "RECEIVE_BOOT_COMPLETED",
        "FOREGROUND_SERVICE", "USE_BIOMETRIC", "USE_FINGERPRINT")}
    if personal_debug:
        allowed.update({"android.permission.POST_NOTIFICATIONS", "android.permission.RECEIVE_SMS"})
    require("android.permission.INTERNET" in permissions, "ledger access")
    require(all(p in allowed or p == root.get("package") + ".DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"
                for p in permissions), "permission allowlist")
    if variant.endswith("Release"):
        app = root.find("application")
        require(app.get(ANDROID + "usesCleartextTraffic") == "false" and
                app.get(ANDROID + "networkSecurityConfig") is None, "release TLS")
    if variant.startswith("play"):
        require(not any(e.get(ANDROID + "permission") == "android.permission.BIND_ACCESSIBILITY_SERVICE"
                        for e in services), "Play accessibility services")
    telephony = [e for e in root.findall("uses-feature")
                 if e.get(ANDROID + "name") == "android.hardware.telephony"]
    require(len(telephony) == int(personal_debug) and
            all(e.get(ANDROID + "required") == "false" for e in telephony), "optional telephony")
    require(sms == ({"android.permission.RECEIVE_SMS"} if personal_debug else set()), "SMS permissions")
    require(("android.provider.Telephony.SMS_RECEIVED" in actions) == personal_debug, "SMS action")
    require(("android.permission.POST_NOTIFICATIONS" in permissions) == personal_debug, "test notification permission")
    require(("android.service.notification.NotificationListenerService" in actions) == personal_debug, "listener action")
    require(listeners == (["dev.expense.tracker.capture.TestListener"] if personal_debug else []), "listener binding")
    for name, expected, permission in (
        ("capture.SampleSmsReceiver", personal_debug, "BROADCAST_SMS"),
        ("capture.TestListener", personal_debug, "BIND_NOTIFICATION_LISTENER_SERVICE"),
        ("BurstReceiver", variant == "personalBenchmark", "DUMP"),
    ):
        component = components.get("dev.expense.tracker." + name)
        require((component is not None) == expected, name)
        if component is not None:
            require(component.get(ANDROID + "permission") == "android.permission." + permission, permission)
    print(variant, "manifest passed")


def check_apk(variant):
    flavor = "personal" if variant.startswith("personal") else "play"
    build_type = variant[len(flavor):].lower()
    files = list((BUILD / "outputs/apk" / flavor / build_type).glob("*.apk"))
    if len(files) != 1:
        raise SystemExit(f"Expected one APK for {variant}. Assemble the app variants first.")
    # These prototype variants are unminified. Check for their DEX type descriptors,
    # including fixture code that would be invisible in the manifest.
    with ZipFile(files[0]) as apk:
        if "assets/statement.js" not in apk.namelist():
            raise SystemExit(f"{variant} missing the local statement reader")
        if any(name.endswith((".xls", ".xlsx")) for name in apk.namelist()):
            raise SystemExit(f"{variant} contains a test workbook")
        code = b"".join(apk.read(name) for name in apk.namelist() if name.endswith(".dex"))
    expected = {
        "MainActivity": True,
        "capture/Fixture": build_type != "release",
        "capture/AlertParser": build_type != "release",
        "capture/PersonalCaptureKt": variant == "personalDebug",
        "capture/TestListener": variant == "personalDebug",
        "capture/TestListenerKt": variant == "personalDebug",
        "capture/SampleSmsReceiver": variant == "personalDebug",
        "BurstReceiver": build_type == "benchmark",
    }
    for name, allowed in expected.items():
        descriptor = f"Ldev/expense/tracker/{name};".encode("ascii")
        if (descriptor in code) != allowed:
            raise SystemExit(f"{variant} expected {name} to be {'present' if allowed else 'absent'}")
    print(files[0].name, "code passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apks", action="store_true", help="Also inspect all five assembled app APKs")
    options = parser.parse_args()
    for name in VARIANTS:
        check(name)
        if options.apks:
            check_apk(name)
