"""Negative checks against copies of merged manifests."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree as ET

import check_manifests as manifests


class ManifestCase(unittest.TestCase):
    variant = "playDebug"

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.copy = Path(self.temp.name) / self.variant / "processTestManifest/AndroidManifest.xml"
        self.copy.parent.mkdir(parents=True)
        self.manifest = ET.parse(next((manifests.ROOT / self.variant).glob("process*Manifest/AndroidManifest.xml")))

    def rejected(self):
        self.manifest.write(self.copy)
        with patch.object(manifests, "ROOT", Path(self.temp.name)):
            with self.assertRaises(SystemExit):
                manifests.check(self.variant)


class PlayPermissions(ManifestCase):

    def test_sensitive_permissions(self):
        for name in ("RECEIVE_SMS", "READ_SMS", "POST_NOTIFICATIONS", "READ_CONTACTS", "RECORD_AUDIO", "READ_MEDIA_IMAGES"):
            with self.subTest(name=name):
                root = self.manifest.getroot()
                element = ET.SubElement(root, "uses-permission", {manifests.ANDROID + "name": "android.permission." + name})
                self.rejected()
                root.remove(element)

    def test_exported_entry_points(self):
        app = self.manifest.getroot().find("application")
        for tag in ("provider", "receiver", "activity", "activity-alias", "service"):
            with self.subTest(tag=tag):
                component = ET.SubElement(app, tag, {
                    manifests.ANDROID + "name": "unexpected", manifests.ANDROID + "exported": "true"})
                self.rejected()
                app.remove(component)

    def test_backup_disabled(self):
        self.manifest.getroot().find("application").set(manifests.ANDROID + "allowBackup", "true")
        self.rejected()

    def test_backup_rules_required(self):
        del self.manifest.getroot().find("application").attrib[manifests.ANDROID + "dataExtractionRules"]
        self.rejected()

    def test_partial_exclusions(self):
        path = self.copy.parent / "rules.xml"
        for mode in ("cloud-backup", "device-transfer"):
            with self.subTest(mode=mode):
                rules = ET.parse(manifests.EXTRACTION_RULES)
                rules.find(mode + "/exclude[@domain='database']").set("path", "ledger.db")
                rules.write(path)
                with patch.object(manifests, "EXTRACTION_RULES", path):
                    self.rejected()

    def test_tile_binding(self):
        service = next(s for s in self.manifest.getroot().findall("application/service")
                       if s.get(manifests.ANDROID + "name").endswith(".ExpenseTile"))
        del service.attrib[manifests.ANDROID + "permission"]
        self.rejected()

    def test_tile_discovery(self):
        tile = next(s for s in self.manifest.getroot().findall("application/service")
                    if s.get(manifests.ANDROID + "name").endswith(".ExpenseTile"))
        tile.set(manifests.ANDROID + "exported", "false")
        self.rejected()
        tile.set(manifests.ANDROID + "exported", "true")
        tile.find("intent-filter/action").set(manifests.ANDROID + "name", "unexpected")
        self.rejected()

    def test_unexpected_service(self):
        for name in ("BIND_ACCESSIBILITY_SERVICE", "BIND_NOTIFICATION_LISTENER_SERVICE"):
            with self.subTest(name=name):
                app = self.manifest.getroot().find("application")
                service = ET.SubElement(app, "service", {
                    manifests.ANDROID + "name": "unexpected",
                    manifests.ANDROID + "permission": "android.permission." + name,
                })
                self.rejected()
                app.remove(service)


@unittest.skipUnless((manifests.ROOT / "smsRelease").exists(), "Opt-in SMS build not assembled")
class SmsPermissions(ManifestCase):
    variant = "smsRelease"

    def test_no_compose_test_host(self):
        ET.SubElement(self.manifest.getroot().find("application"), "activity", {
            manifests.ANDROID + "name": "androidx.activity.ComponentActivity",
            manifests.ANDROID + "exported": "true"})
        self.rejected()

    def test_no_history_sending_or_exact_alarm(self):
        root = self.manifest.getroot()
        for name in ("READ_SMS", "SEND_SMS", "SCHEDULE_EXACT_ALARM"):
            with self.subTest(name=name):
                element = ET.SubElement(root, "uses-permission", {manifests.ANDROID + "name": "android.permission." + name})
                self.rejected()
                root.remove(element)

    def test_protected_listener_required(self):
        service = next(s for s in self.manifest.getroot().findall("application/service")
                       if s.get(manifests.ANDROID + "name").endswith(".PaymentListener"))
        del service.attrib[manifests.ANDROID + "permission"]
        self.rejected()

    def test_protected_receiver_required(self):
        receiver = next(r for r in self.manifest.getroot().findall("application/receiver")
                        if r.get(manifests.ANDROID + "name").endswith(".BankSmsReceiver"))
        del receiver.attrib[manifests.ANDROID + "permission"]
        self.rejected()

    def test_debugging_disabled(self):
        self.manifest.getroot().find("application").set(manifests.ANDROID + "debuggable", "true")
        self.rejected()


if __name__ == "__main__":
    unittest.main()
