"""Capture real keyboard insets on the disposable API 35 AVD using only sample data."""
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

if len(sys.argv) < 2 or sys.argv[2:] not in ([], ["--sections"]) or not re.fullmatch(r"emulator-\d+", sys.argv[1]):
    raise SystemExit("Pass the disposable emulator serial")

app = "dev.expense.tracker.debug"
output = Path(__file__).resolve().parents[1] / "app/build/keyboard"
output.mkdir(parents=True, exist_ok=True)


def adb(*args):
    return subprocess.check_output(["adb", "-s", sys.argv[1], *args], timeout=60)


def shell(*args):
    return adb("shell", *args).decode().strip()


def tap(label):
    for _ in range(8):
        tree_file = "/data/local/tmp/et-kbd.xml"
        if "dumped" not in shell("uiautomator", "dump", tree_file):
            time.sleep(.5)
            continue
        data = adb("exec-out", "cat", tree_file).decode()
        if "<hierarchy" not in data:
            continue
        tree = ET.fromstring(data[data.index("<hierarchy"):data.index("</hierarchy>") + 12])
        for node in tree.iter("node"):
            if label in (node.get("text"), node.get("resource-id")):
                x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
                shell("input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))
                time.sleep(.5)
                return
    raise AssertionError(label)


assert adb("emu", "avd", "name").splitlines()[0] == b"Expense_API_35"
assert shell("getprop", "ro.build.version.sdk") == "35"
assert shell("wm", "density").endswith("320")
old_size = shell("wm", "size")
size = old_size.split("Override size: ")[1] if "Override size:" in old_size else "reset"
scale = shell("settings", "get", "system", "font_scale")
keyboard = shell("settings", "get", "secure", "show_ime_with_hard_keyboard")
night = shell("cmd", "uimode", "night").split()[-1]
assert night in ("yes", "no", "auto")
try:
    shell("settings", "put", "system", "font_scale", "1.4")
    shell("settings", "put", "secure", "show_ime_with_hard_keyboard", "1")
    for width, height in ((360, 800), (412, 892)):
        shell("wm", "size", f"{2 * width}x{2 * height}")
        for mode, theme in (("no", "light"), ("yes", "dark")):
            shell("cmd", "uimode", "night", mode)
            shell("am", "start", "-W", "-S", "-n", app + "/dev.expense.tracker.MainActivity")
            tap("Open demo")
            if "--sections" in sys.argv:
                for tab in ("Overview", "Accounts", "People", "Plan", "Activity", "inbox-link"):
                    tap(tab if tab == "inbox-link" else "tab-" + tab)
                    time.sleep(.4)
                    name = output / f"{tab}-{width}-{theme}.png"
                    name.write_bytes(adb("exec-out", "screencap", "-p"))
                    print(name, flush=True)
                tap("tab-Activity")
            tap("add")
            tap("amount")
            shell("input", "text", "123456.78")
            time.sleep(1)
            assert "mInputShown=true" in shell("dumpsys", "input_method")
            name = output / f"ime-{width}-{theme}.png"
            name.write_bytes(adb("exec-out", "screencap", "-p"))
            print(name, flush=True)
finally:
    shell("rm", "-f", "/data/local/tmp/et-kbd.xml")
    shell("wm", "size", size)
    shell("cmd", "uimode", "night", night)
    for area, key, previous in (("system", "font_scale", scale), ("secure", "show_ime_with_hard_keyboard", keyboard)):
        if previous == "null":
            shell("settings", "delete", area, key)
        else:
            shell("settings", "put", area, key, previous)
