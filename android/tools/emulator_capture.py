"""Exercise both Android transports on a disposable emulator with the personal debug APK."""
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

APP = "dev.expense.tracker.personal.debug"
TREE = "/data/local/tmp/expense-tracker-test.xml"
LISTENER = APP + "/dev.expense.tracker.capture.TestListener"
SMS = "INR 600 debited A/c XX4321 at Kaveri Restaurant via UPI Ref DEMO-001"
if len(sys.argv) != 2 or not re.fullmatch(r"emulator-\d+", sys.argv[1]):
    raise SystemExit("Provide a disposable Android 15 AVD serial such as emulator-5554")


def adb(*args):
    return subprocess.check_output(["adb", "-s", sys.argv[1], *args], timeout=60).decode("utf8", "replace")


def shell(*args):
    return adb("shell", *args)


def find(text):
    for _ in range(10):
        try:
            summary = shell("uiautomator", "dump", TREE)
            result = adb("exec-out", "cat", TREE) if "dumped" in summary else ""
        except subprocess.CalledProcessError:
            result = ""
        if "<hierarchy" not in result:
            time.sleep(0.5)
            continue
        tree = ET.fromstring(result[result.index("<hierarchy"):result.index("</hierarchy>") + len("</hierarchy>")])
        for node in tree.iter("node"):
            if text in (node.get("resource-id"), node.get("text"), node.get("content-desc")):
                return node
        time.sleep(0.4)
    raise AssertionError(f"Missing {text!r}")


def tap(text):
    bounds = find(text).get("bounds")
    x, y, right, bottom = map(int, re.findall(r"\d+", bounds))
    shell("input", "tap", str((x + right) // 2), str((y + bottom) // 2))
    time.sleep(0.45)


def send_sms():
    response = adb("emu", "sms", "send", "5550", SMS)
    if "OK" not in response:
        raise RuntimeError("Emulator rejected the SMS command")


if shell("getprop", "ro.kernel.qemu").strip() != "1" or shell("getprop", "ro.build.version.sdk").strip() != "35":
    raise SystemExit("Use a disposable API 35 emulator")
if APP not in shell("pm", "list", "packages", APP):
    raise SystemExit("Install personalDebug first")

granted = []
listener_enabled = LISTENER in shell("settings", "get", "secure", "enabled_notification_listeners")
try:
    for permission in ("android.permission.POST_NOTIFICATIONS", "android.permission.RECEIVE_SMS"):
        if permission + ": granted=true" not in shell("dumpsys", "package", APP):
            shell("pm", "grant", APP, permission)
            granted.append(permission)
    if not listener_enabled:
        shell("cmd", "notification", "allow_listener", LISTENER)
    shell("am", "start", "-W", "-S", "-n", APP + "/dev.expense.tracker.MainActivity")
    tap("Open demo")
    before = find("spending").get("text")
    if not before or "₹" not in before:
        raise AssertionError("Visible spending total required")
    tap("inbox-link")
    find("Inbox (1)")
    tap("Test alerts")
    tap("Test notification")
    find("Kaveri Restaurant")
    find("Inbox (2)")
    print("Samsung Pay test notification reached Inbox")
    send_sms()
    find("2 alerts grouped")
    find("Inbox (2)")
    print("HDFC emulator SMS grouped with Samsung Pay")
    tap("Replay alert")
    tap("HDFC · Bank")
    find("3 alerts grouped")
    find("Inbox (2)")
    tap("tab-Overview")
    if find("spending").get("text") != before:
        raise AssertionError("Unconfirmed draft changed spending")
    print("One draft from three sources, spending unchanged")
finally:
    shell("rm", "-f", TREE)
    if not listener_enabled:
        shell("cmd", "notification", "disallow_listener", LISTENER)
    for permission in granted:
        shell("pm", "revoke", APP, permission)
