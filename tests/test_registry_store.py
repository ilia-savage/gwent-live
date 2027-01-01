import base64
import copy
import json
import tempfile
import threading
import unittest
import urllib.request
from http.server import ThreadingHTTPServer
from unittest.mock import Mock, patch

import cv2
import numpy as np

from backend import vision_server as V
from backend.registry_store import Conflict, RegistryStore


class RegistryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.store = RegistryStore(self.temp.name, V.ROOT, V.CARDS)

    def tearDown(self):
        self.store.close()
        self.temp.cleanup()

    def card(self):
        c = copy.deepcopy(self.store.document()["cards"][0])
        if not c["references"]:
            image = np.random.default_rng(11).integers(0, 255, (220, 140, 3), np.uint8)
            data = base64.b64encode(cv2.imencode(".png", image)[1]).decode()
            c["references"] = [self.store.upload("image", "fixture.png", data)]
        return {
            **c,
            "hero": True,
            "agile": False,
            "recognitionEnabled": True,
            "weather": [],
            "images": c["images"][:1],
        }

    def test_restart_conflicts_and_base_catalogue_unchanged(self):
        c = self.card()
        original = copy.deepcopy(V.CARDS)
        c["name"] = "My elf"
        c["abilities"] = ["spy", "medic"]
        doc = self.store.save(c, 0)
        self.assertEqual(doc["revision"], 1)
        self.assertEqual(V.CARDS, original)
        with self.assertRaises(Conflict):
            self.store.save(c, 0)
        self.store.close()
        self.store = RegistryStore(self.temp.name, V.ROOT, V.CARDS)
        self.assertEqual(self.store.document()["cards"][0]["name"], "My elf")
        self.assertEqual(self.store.voices()["cards"][c["id"]]["files"], c["voices"])

    def test_new_card_disabled_until_references_exist_and_safe_upload(self):
        c = self.card()
        c.update(id="custom-unit", images=[], references=[], voices=[], recognitionEnabled=False)
        self.store.save(c, 0)
        self.assertEqual(len(self.store.cards()), len(V.CARDS) + 1)
        c["recognitionEnabled"] = True
        with self.assertRaises(ValueError):
            self.store.save(c, 1)
        image = np.random.default_rng(7).integers(0, 255, (240, 140, 3), np.uint8)
        encoded = base64.b64encode(cv2.imencode(".png", image)[1]).decode()
        filename = self.store.upload("image", "../../unsafe.png", encoded)
        self.assertTrue(filename.startswith("media/"))
        self.assertTrue(self.store.resolve(filename).is_file())
        c["references"] = [filename]
        self.store.save(c, 1)
        self.assertIn({"cardId": c["id"], "image": filename}, self.store.reference_entries())
        for path in [
            "../../game_store.py",
            "media/../registry.sqlite3",
            "/etc/passwd",
            "data/reference-images/../../game_store.py",
        ]:
            with self.assertRaises(ValueError):
                self.store.resolve(path)
        with self.assertRaises(ValueError):
            self.store.upload("audio", "malicious.mp3", encoded)

    def test_rejects_unknown_abilities_and_invalid_weather(self):
        for changes in [
            {"abilities": ["execute-code"]},
            {"power": -1},
            {"weather": ["clear", "rain"]},
            {"voices": ["game_store.py"]},
            {"id": "__back_forged"},
            {"hero": "true"},
        ]:
            with self.assertRaises(ValueError):
                self.store.save({**self.card(), **changes}, 0)

    def test_http_api_conflict_origin_and_dynamic_files(self):
        index = V.RecognitionIndex(self.store, Mock(), threading.Lock())
        self.addCleanup(index.close)
        with (
            patch.object(V, "REGISTRY", self.store),
            patch.object(V, "GAME_STORE", None),
            patch.object(V, "INDEX", index),
            patch.object(index, "request"),
        ):
            server = ThreadingHTTPServer(("127.0.0.1", 0), V.Handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = "http://127.0.0.1:" + str(server.server_port)

            def post(payload, origin=None):
                return urllib.request.urlopen(
                    urllib.request.Request(
                        base + "/api/cards/save",
                        data=json.dumps(payload).encode(),
                        headers={
                            "Content-Type": "application/json",
                            **({"Origin": origin} if origin else {}),
                        },
                    )
                )

            try:
                with post({"card": self.card(), "revision": 0}) as r:
                    self.assertEqual(json.load(r)["revision"], 1)
                with self.assertRaises(urllib.error.HTTPError) as conflict:
                    post({"card": self.card(), "revision": 0})
                self.assertEqual(conflict.exception.code, 409)
                with self.assertRaises(urllib.error.HTTPError) as origin:
                    post({"card": self.card(), "revision": 1}, "https://evil.invalid")
                self.assertEqual(origin.exception.code, 400)
                with urllib.request.urlopen(base + "/catalog-full.js") as r:
                    self.assertIn(b"GwentRegistryRevision=1", r.read())
                with urllib.request.urlopen(
                    base + "/api/cards/file/" + urllib.parse.quote(self.card()["references"][0])
                ) as r:
                    self.assertEqual(r.status, 200)
            finally:
                server.shutdown()
                server.server_close()
                thread.join()


if __name__ == "__main__":
    unittest.main()
