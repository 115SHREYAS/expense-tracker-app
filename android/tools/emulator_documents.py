"""Run from android-journey.ts documents with the disposable API 35 Play debug account."""
import csv
import io
import re
import subprocess
import sys
import tempfile
import time
import uuid
import xml.etree.ElementTree as ET
from pathlib import Path

if len(sys.argv) != 2 or not re.fullmatch(r"emulator-\d+", sys.argv[1]):
    raise SystemExit("Provide a disposable API 35 emulator serial")

APP = "dev.expense.tracker.debug"


def adb(*args):
    return subprocess.check_output(["adb", "-s", sys.argv[1], *args], timeout=45)


def shell(*args):
    return adb("shell", *args).decode("utf8").strip()


if (adb("emu", "avd", "name").splitlines()[0] != b"Expense_API_35"
        or shell("getprop", "ro.kernel.qemu") != "1"
        or shell("getprop", "ro.build.version.sdk") != "35"):
    raise SystemExit("Use the disposable Expense_API_35 emulator")

name = "phase4" + uuid.uuid4().hex[:8]
source = f"/sdcard/Download/{name}.csv"
destination = f"/sdcard/Download/{name}out.csv"
tree = f"/data/local/tmp/{name}.xml"


def find(*labels, tries=7):
    seen = []
    for _ in range(tries):
        if "dumped" not in shell("uiautomator", "dump", tree):
            time.sleep(.5)
            continue
        xml = adb("exec-out", "cat", tree)
        root = ET.fromstring(xml[xml.index(b"<hierarchy"):xml.index(b"</hierarchy>") + 12])
        seen = []
        for node in root.iter("node"):
            values = (node.get("text"), node.get("resource-id"), node.get("content-desc"))
            if any(label in values for label in labels):
                return node
            if node.get("text"):
                seen.append(node.get("text"))
        time.sleep(.4)
    raise AssertionError(f"Missing {labels!r}, visible {seen!r}")


def tap(*labels, tries=7):
    node = find(*labels, tries=tries)
    x, y, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
    shell("input", "tap", str((x + right) // 2), str((y + bottom) // 2))
    time.sleep(.5)


try:
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "sample.csv"
        path.write_text("Date,Description,Amount,Type,Reference,App\n"
                        "2026-01-01,Picker sample,42.07,DEBIT,00075918,Samsung Wallet\n", encoding="utf8")
        adb("push", str(path), source)
        shell("am", "broadcast", "-a", "android.intent.action.MEDIA_SCANNER_SCAN_FILE", "-d", "file://" + source)
    shell("am", "start", "-W", "-n", APP + "/dev.expense.tracker.MainActivity")
    tap("tab-Activity")
    tap("Import statement")
    tap("HDFC · XLS or XLSX")
    tap("Manual UPI · CSV")
    tap("Funding account")
    tap("Dinner bank")
    tap("Choose file")
    try:
        tap(name + ".csv", tries=2)
    except AssertionError:
        tap("Show roots", "Open navigation drawer")
        tap("Downloads")
        tap(name + ".csv")
    find("File selected · Change")
    tap("Preview import")
    find("Picker sample")
    tap("Confirm import")
    find("Export CSV")
    find("Picker sample")
    tap("Export CSV")
    tap("Choose destination")
    # DocumentsUI starts in Downloads and preselects the basename.
    tap("transactions.csv")
    shell("input", "keyevent", "KEYCODE_MOVE_END", *(["KEYCODE_DEL"] * len("transactions.csv")))
    shell("input", "text", name + "out.csv")
    find(name + "out.csv")
    tap("SAVE", "Save")
    find("Destination selected · Change")
    tap("Write CSV")
    find("Export CSV")
    contents = adb("exec-out", "cat", destination).decode("utf8")
    rows = list(csv.DictReader(io.StringIO(contents)))
    assert len(rows) == 1 and rows[0]["Amount"] == "42.07"
    assert rows[0]["Reference"] == "00075918" and rows[0]["App"] == "Samsung Wallet"
    print("Android file picker, UPI preview, confirmation and exported CSV passed")
finally:
    shell("rm", "-f", tree, source, destination)
