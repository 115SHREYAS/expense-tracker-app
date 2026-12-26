"""Negative checks against a copy of the real merged Play manifest."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree as ET

import check_manifests as manifests


class PlayPermissions(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.copy = Path(self.temp.name) / "playDebug/processPlayDebugManifest/AndroidManifest.xml"
        self.copy.parent.mkdir(parents=True)
        self.manifest = ET.parse(next((manifests.ROOT / "playDebug").glob("process*Manifest/AndroidManifest.xml")))

    def rejected(self):
        self.manifest.write(self.copy)
        with patch.object(manifests, "ROOT", Path(self.temp.name)):
            with self.assertRaises(SystemExit):
                manifests.check("playDebug")

    def test_sensitive_permissions(self):
        for name in ("RECEIVE_SMS", "READ_SMS", "POST_NOTIFICATIONS", "READ_CONTACTS"):
            with self.subTest(name=name):
                root = self.manifest.getroot()
                element = ET.SubElement(root, "uses-permission", {manifests.ANDROID + "name": "android.permission." + name})
                self.rejected()
                root.remove(element)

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


if __name__ == "__main__":
    unittest.main()
