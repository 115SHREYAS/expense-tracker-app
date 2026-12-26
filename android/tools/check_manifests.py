"""Check merged manifests and optionally the packaged capture code in each APK."""
import argparse
from pathlib import Path
from xml.etree import ElementTree
from zipfile import ZipFile

ANDROID = "{http://schemas.android.com/apk/res/android}"
BUILD = Path(__file__).resolve().parents[1] / "app/build"
ROOT = BUILD / "intermediates/merged_manifests"
VARIANTS = ("personalDebug", "personalRelease", "playDebug", "playRelease", "personalBenchmark")
EXTRACTION_RULES = BUILD.parent / "src/main/res/xml/data_extraction_rules.xml"


def check(variant):
    files = list((ROOT / variant).glob("process*Manifest/AndroidManifest.xml"))
    if len(files) != 1:
        raise SystemExit(f"{variant} needs one merged manifest. Run the process manifest tasks first.")
    root = ElementTree.parse(files[0]).getroot()
    permissions = {e.get(ANDROID + "name") for e in root if e.tag.startswith("uses-permission")}
    components = {e.get(ANDROID + "name"): e for e in root.find("application")}
    actions = {e.get(ANDROID + "name") for e in root.iter("action")}
    personal_debug = variant == "personalDebug"
    sms_beta = variant == "smsRelease"
    receives_sms = personal_debug or sms_beta
    services = root.findall("application/service")
    listeners = [e.get(ANDROID + "name") for e in services
                 if e.get(ANDROID + "permission") == "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"]
    sms = {p for p in permissions if "SMS" in p or "MMS" in p or "WAP_PUSH" in p}

    def require(ok, what):
        if not ok:
            raise SystemExit(f"{variant} failed the {what} check")

    require(not any((name or "").startswith("com.google.android.datatransport.") for name in components),
            "offline OCR")
    app = root.find("application")
    require(app.get(ANDROID + "allowBackup") == "false" and app.get(ANDROID + "fullBackupContent") == "false",
            "backup disabled")
    require(app.get(ANDROID + "dataExtractionRules") == "@xml/data_extraction_rules", "data extraction rules")
    rules = ElementTree.parse(EXTRACTION_RULES).getroot()
    domains = {"root", "file", "database", "sharedpref", "external",
               "device_root", "device_file", "device_database", "device_sharedpref"}
    for mode in ("cloud-backup", "device-transfer"):
        excluded = {e.get("domain") for e in rules.findall(mode + "/exclude") if e.get("path") == "."}
        require(excluded == domains, mode + " exclusions")
    for component in app:
        if component.get(ANDROID + "exported") != "true":
            continue
        name = component.get(ANDROID + "name")
        if component.tag == "activity":
            if name == "dev.expense.tracker.MainActivity":
                continue
            # compose.ui:ui-test-manifest contributes the empty host for debug tests.
            if variant.endswith("Debug") and name == "androidx.activity.ComponentActivity":
                continue
        require(component.get(ANDROID + "permission") in {
            "android.permission." + permission for permission in (
                "DUMP", "BIND_JOB_SERVICE", "BIND_QUICK_SETTINGS_TILE",
                "BROADCAST_SMS", "BIND_NOTIFICATION_LISTENER_SERVICE")
        }, "protected exported components")
    widget = components.get("dev.expense.tracker.ExpenseWidget")
    tile = components.get("dev.expense.tracker.ExpenseTile")
    require(widget is not None and widget.get(ANDROID + "exported") == "false", "private widget")
    require(tile is not None and tile.tag == "service" and tile.get(ANDROID + "exported") == "true"
            and tile.get(ANDROID + "permission") == "android.permission.BIND_QUICK_SETTINGS_TILE"
            and any(action.get(ANDROID + "name") == "android.service.quicksettings.action.QS_TILE"
                    for action in tile.findall("intent-filter/action")), "tile binding")
    # Retrofit, WorkManager and the optional AndroidX biometric prompt.
    allowed = {"android.permission." + p for p in (
        "INTERNET", "ACCESS_NETWORK_STATE", "WAKE_LOCK", "RECEIVE_BOOT_COMPLETED",
        "FOREGROUND_SERVICE", "USE_BIOMETRIC", "USE_FINGERPRINT")}
    if receives_sms:
        allowed.update({"android.permission.POST_NOTIFICATIONS", "android.permission.RECEIVE_SMS"})
    if sms_beta:
        require(root.get("package") == "dev.expense.tracker.sms", "separate SMS package")
        require(root.find("application").get(ANDROID + "debuggable") != "true", "non-debuggable SMS build")
        require(root.find("uses-sdk").get(ANDROID + "targetSdkVersion") == "36", "SMS target SDK")
    require("android.permission.INTERNET" in permissions, "ledger access")
    require(all(p in allowed or p == root.get("package") + ".DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"
                for p in permissions), "permission allowlist")
    if variant.endswith("Release"):
        require(app.get(ANDROID + "debuggable") != "true", "release debugging")
        app = root.find("application")
        require(app.get(ANDROID + "usesCleartextTraffic") == "false" and
                app.get(ANDROID + "networkSecurityConfig") is None, "release TLS")
    if variant.startswith("play") or sms_beta:
        require(not any(e.get(ANDROID + "permission") == "android.permission.BIND_ACCESSIBILITY_SERVICE"
                        for e in services), "Play accessibility services")
    telephony = [e for e in root.findall("uses-feature")
                 if e.get(ANDROID + "name") == "android.hardware.telephony"]
    require(len(telephony) == int(receives_sms) and
            all(e.get(ANDROID + "required") == "false" for e in telephony), "optional telephony")
    require(sms == ({"android.permission.RECEIVE_SMS"} if receives_sms else set()), "SMS permissions")
    sms_receivers = [r for r in root.findall("application/receiver")
                     if any(e.get(ANDROID + "name") == "android.provider.Telephony.SMS_RECEIVED"
                            for e in r.iter("action"))]
    expected_receiver = "BankSmsReceiver" if sms_beta else "SampleSmsReceiver"
    require(len(sms_receivers) == int(receives_sms) and
            all(r.get(ANDROID + "name") == "dev.expense.tracker.capture." + expected_receiver
                and r.get(ANDROID + "permission") == "android.permission.BROADCAST_SMS"
                and r.get(ANDROID + "exported") == "true" for r in sms_receivers), "SMS delivery")
    require(("android.permission.POST_NOTIFICATIONS" in permissions) == receives_sms, "personal reminder permission")
    action = "android.service.notification.NotificationListenerService"
    expected = "dev.expense.tracker.capture." + ("PaymentListener" if sms_beta else "TestListener")
    advertised = [s.get(ANDROID + "name") for s in services
                  if any(e.get(ANDROID + "name") == action for e in s.iter("action"))]
    require((action in actions) == receives_sms, "listener action")
    require(listeners == advertised == ([expected] if receives_sms else []), "listener binding")
    if receives_sms:
        require(components[expected].get(ANDROID + "exported") == "true", "system listener binding")
    for name, expected, permission in (
        ("capture.SampleSmsReceiver", personal_debug, "BROADCAST_SMS"),
        ("capture.BankSmsReceiver", sms_beta, "BROADCAST_SMS"),
        ("capture.PaymentListener", sms_beta, "BIND_NOTIFICATION_LISTENER_SERVICE"),
        ("capture.TestListener", personal_debug, "BIND_NOTIFICATION_LISTENER_SERVICE"),
        ("BurstReceiver", variant == "personalBenchmark", "DUMP"),
    ):
        component = components.get("dev.expense.tracker." + name)
        require((component is not None) == expected, name)
        if component is not None:
            require(component.get(ANDROID + "permission") == "android.permission." + permission, permission)
    print(variant, "manifest passed")


def check_package(variant, build_type, path, prefix=""):
    # These prototype variants are unminified. Check for their DEX type descriptors,
    # including fixture code that would be invisible in the manifest.
    with ZipFile(path) as apk:
        if prefix + "assets/statement.js" not in apk.namelist():
            raise SystemExit(f"{variant} missing the local statement reader")
        if not any(name.startswith(prefix + "assets/mlkit-google-ocr-models/") and name.endswith(".tflite")
                   for name in apk.namelist()) or prefix + "lib/arm64-v8a/libmlkit_google_ocr_pipeline.so" not in apk.namelist():
            raise SystemExit(f"{variant} missing bundled recognition models or ARM64 engine")
        if any(name.endswith((".xls", ".xlsx")) for name in apk.namelist()):
            raise SystemExit(f"{variant} contains a test workbook")
        code = b"".join(apk.read(name) for name in apk.namelist() if name.endswith(".dex"))
    expected = {
        "MainActivity": True,
        "ExpenseWidget": True,
        "ExpenseTile": True,
        "capture/ScanKt": True,
        "ImageReaderTest": False,
        "CaptureJourneyTest": False,
        "HostJourneyTest": False,
        "capture/Fixture": build_type != "release",
        "capture/AlertParser": build_type != "release",
        "capture/PersonalCaptureKt": variant == "personalDebug",
        "capture/TestListener": variant == "personalDebug",
        "capture/TestListenerKt": variant == "personalDebug",
        "capture/SampleSmsReceiver": variant == "personalDebug",
        "capture/BankSms": variant == "smsRelease" or build_type == "debug",
        "capture/PaymentListener": variant == "smsRelease",
        "capture/PaymentAlerts": variant == "smsRelease" or build_type == "debug",
        "capture/BankSmsReceiver": variant == "smsRelease",
        "BurstReceiver": build_type == "benchmark",
    }
    for name, allowed in expected.items():
        descriptor = f"Ldev/expense/tracker/{name};".encode("ascii")
        if (descriptor in code) != allowed:
            raise SystemExit(f"{variant} expected {name} to be {'present' if allowed else 'absent'}")
    print(path.name, "code passed")


def check_apk(variant):
    flavor = next(f for f in ("personal", "play", "sms") if variant.startswith(f))
    build_type = variant[len(flavor):].lower()
    files = list((BUILD / "outputs/apk" / flavor / build_type).glob("*.apk"))
    if len(files) != 1:
        raise SystemExit(f"Expected one APK for {variant}. Assemble the app variants first.")
    check_package(variant, build_type, files[0])
    if variant == "smsRelease":
        check_package(variant, build_type, BUILD / "outputs/bundle/smsRelease/app-sms-release.aab", "base/")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apks", action="store_true", help="Also inspect assembled app APKs")
    parser.add_argument("--sms", action="store_true", help="Include the opt-in SMS review build")
    options = parser.parse_args()
    for name in VARIANTS + (("smsRelease",) if options.sms else ()):
        check(name)
        if options.apks:
            check_apk(name)
