"""Control build timing without using private photos or running SIFT."""

import base64
import json
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from types import SimpleNamespace
from unittest.mock import Mock, patch

import cv2
import numpy as np

from backend import vision_server
from backend.recognition_index import RecognitionIndex


class Registry:
    directory = None
    revision = 1
    illustration_revision = 0

    def retail_illustrations(self):
        return []

    def camera_settings(self):
        return {"settings": {}, "referenceProfile": self.profile}

    profile = "en"
    photo = "first.png"

    def __init__(self):
        self.lock = threading.RLock()

    def reference_profile(self):
        return self.profile

    def set_reference_profile(self, profile, *, seed=False):
        with self.lock:
            self.profile = profile

    def has_artwork(self):
        return False

    def cards(self):
        return [{"id": "one", "images": ["cover.png"]}, {"id": "disabled", "recognitionEnabled": False}]

    def reference_entries(self, profile):
        return [{"cardId": "one", "image": self.photo, "profile": profile}]


class RecognitionIndexTests(unittest.TestCase):
    def setUp(self):
        self.registry = Registry()
        self.factory = Mock(side_effect=self.build)
        self.scan_lock = threading.Lock()
        self.index = RecognitionIndex(self.registry, self.factory, self.scan_lock)
        self.addCleanup(self.index.close)
        self.original = self.index.for_scan()

    @staticmethod
    def build(cards, entries, directory, *, profile, illustrations):
        return SimpleNamespace(
            illustrations=SimpleNamespace(count=len(illustrations), matcher=None),
            refs=entries,
            gpu=None,
            gpu_error=None,
            profile=profile,
            scan=Mock(return_value=[]),
            last_profile={},
        )

    def pause_next_build(self, fail=False):
        entered, release = threading.Event(), threading.Event()
        self.addCleanup(release.set)

        def paused(*args, **kwargs):
            self.factory.side_effect = self.build
            entered.set()
            if not release.wait(5):
                raise TimeoutError("test did not release the build")
            if fail:
                raise ValueError("failed candidate")
            return self.build(*args, **kwargs)

        self.factory.side_effect = paused
        self.registry.photo = "second.png"
        self.registry.revision += 1
        self.index.request()
        self.assertTrue(entered.wait(5))
        self.assertEqual(self.index.status()["state"], "building")
        return release

    def test_startup_reuse_and_voice_only_revision(self):
        self.assertEqual(self.factory.call_args.args[0], [{"id": "one", "images": []}])
        self.registry.revision += 1
        self.index.request()
        self.index.wait()
        self.assertEqual(self.index.status()["revision"], 2)
        self.registry.revision += 1
        self.index.voice_changed()
        self.assertEqual(self.index.status(), {"state": "ready", "revision": 3, "error": None})
        self.assertIs(self.index.for_scan(), self.original)
        self.factory.assert_called_once()

    def test_profile_switch_gates_scans_and_coalesces_edits(self):
        release = self.pause_next_build()
        self.assertIs(self.index.for_scan(), self.original)
        self.registry.profile = "ru"
        self.index.profile_changed()
        self.assertIsNone(self.index.for_scan())
        self.assertEqual(self.index.health()["referenceProfile"], "en")
        for revision in range(3, 8):
            self.registry.revision = revision
            self.registry.photo = f"{revision}.png"
            self.index.request()
        self.assertEqual(self.factory.call_count, 2)
        release.set()
        self.index.wait()
        self.assertEqual(self.factory.call_count, 3)
        self.assertEqual(self.index.status()["revision"], 7)
        self.assertEqual(self.index.for_scan().refs[0]["image"], "7.png")
        self.assertEqual(self.index.health()["referenceProfile"], "ru")

    def test_forced_rebuild_survives_an_in_flight_build(self):
        release = self.pause_next_build()
        self.index.request(force=True)
        self.index.request(force=True)
        release.set()
        self.index.wait()
        self.assertEqual(self.factory.call_count, 3)
        self.assertEqual(self.index.status()["state"], "ready")

    def test_publication_waits_for_an_active_scan_but_building_does_not(self):
        built = threading.Event()

        def build(*args, **kwargs):
            candidate = self.build(*args, **kwargs)
            built.set()
            return candidate

        self.factory.side_effect = build
        with self.scan_lock:
            self.index.request(force=True)
            self.assertTrue(built.wait(5))
            self.assertIs(self.index.for_scan(), self.original)
            self.assertEqual(self.index.status()["state"], "building")
        self.index.wait()
        self.assertIsNot(self.index.for_scan(), self.original)

    def test_failed_same_profile_build_keeps_scans_available(self):
        release = self.pause_next_build(fail=True)
        release.set()
        self.index.wait()
        self.assertIs(self.index.for_scan(), self.original)
        self.registry.revision += 1
        self.index.voice_changed()
        self.assertEqual(self.index.status(), {"state": "error", "revision": 1, "error": "failed candidate"})
        self.index.profile_changed()
        self.index.wait()
        self.assertEqual(self.index.status()["revision"], 3)

    def test_failure_preserves_previous_matcher_and_allows_retry(self):
        self.factory.side_effect = ValueError("x" * 500)
        self.registry.profile = "ru"
        self.index.profile_changed()
        self.index.wait()
        self.assertEqual(self.index.status(), {"state": "error", "revision": 1, "error": "x" * 300})
        self.assertIsNone(self.index.for_scan())
        self.assertEqual(self.index.health()["referenceProfile"], "en")
        self.factory.side_effect = self.build
        self.index.profile_changed()
        self.index.wait()
        self.assertEqual(self.index.for_scan().profile, "ru")
        self.assertIsNone(self.index.status()["error"])

    def test_failed_build_does_not_drop_a_newer_request(self):
        release = self.pause_next_build(fail=True)
        self.registry.revision += 1
        self.index.request()
        release.set()
        self.index.wait()
        self.assertEqual(self.index.status(), {"state": "ready", "revision": 3, "error": None})
        self.assertIsNot(self.index.for_scan(), self.original)

    def test_http_scan_waits_for_the_selected_profile(self):
        self.enterContext(patch.object(vision_server, "REGISTRY", self.registry))
        self.enterContext(patch.object(vision_server, "INDEX", self.index))
        self.enterContext(patch.object(vision_server, "LOCK", self.scan_lock))
        server = self.enterContext(ThreadingHTTPServer(("127.0.0.1", 0), vision_server.Handler))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)

        def request(path, payload=None, expected=200):
            connection = HTTPConnection(*server.server_address, timeout=5)
            try:
                if payload is None:
                    connection.request("GET", path)
                else:
                    connection.request(
                        "POST", path, json.dumps(payload), {"Content-Type": "application/json"}
                    )
                response = connection.getresponse()
                self.assertEqual(response.status, expected)
                return json.load(response)
            finally:
                connection.close()

        frame = cv2.imencode(".png", np.zeros((64, 64, 3), dtype=np.uint8))[1]
        scan = {"image": base64.b64encode(frame).decode(), "fullSearch": True}
        release = self.pause_next_build()
        request("/api/cards/reference-profile", {"profile": "ru"})
        self.assertEqual(request("/api/health")["referenceProfile"], "en")
        self.assertEqual(request("/api/cards?summary=1")["index"]["state"], "building")
        request("/api/vision/scan", scan, expected=503)
        self.original.scan.assert_not_called()
        release.set()
        self.index.wait()
        self.assertEqual(request("/api/health")["referenceProfile"], "ru")
        self.assertEqual(request("/api/vision/scan", scan)["cards"], [])
        self.index.for_scan().scan.assert_called_once()
        previous = self.index.for_scan()
        request("/api/cards/reindex", {})
        self.index.wait()
        self.assertIsNot(self.index.for_scan(), previous)
