"""Exercise catalog edits through the match worker without private media."""

import json
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock, patch

from backend import vision_server as V
from backend.game_store import GameStore
from backend.registry_store import RegistryStore


class CatalogProtectionTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = RegistryStore(root / "profile", root, V.CARDS)
        self.addCleanup(self.store.close)
        self.path = root / "game.sqlite3"
        self.game = GameStore(self.path, V.ROOT)
        self.addCleanup(lambda: self.game.close())
        self.game.catalog_provider = self.store.cards
        self.card = {
            **self.store.document()["cards"][0],
            "hero": False,
            "agile": False,
            "recognitionEnabled": False,
            "images": [],
            "references": [],
            "weather": [],
        }

    def test_http_edits_preserve_the_original_catalog_until_new_match(self):
        game = self.game
        before = game.act("start-test-game", {"type": "new-game"})
        index = V.RecognitionIndex(self.store, Mock(), threading.Lock())
        self.addCleanup(index.close)
        with (
            patch.object(V, "REGISTRY", self.store),
            patch.object(V, "GAME_STORE", game),
            patch.object(V, "INDEX", index),
            patch.object(index, "request") as rebuild,
            ThreadingHTTPServer(("127.0.0.1", 0), V.Handler) as server,
        ):
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()

            def save(revision, power):
                payload = {"card": {**self.card, "power": power}, "revision": revision}
                request = urllib.request.Request(
                    f"http://127.0.0.1:{server.server_port}/api/cards/save",
                    data=json.dumps(payload).encode(),
                    headers={"Content-Type": "application/json"},
                )
                with urllib.request.urlopen(request, timeout=5) as response:
                    return json.load(response)["revision"]

            try:
                for revision, power, status in [(1, 4, 409), (0, -1, 400), (False, 4, 409)]:
                    with self.assertRaises(urllib.error.HTTPError) as rejected:
                        save(revision, power)
                    self.assertEqual(rejected.exception.code, status)
                self.assertEqual(game.read(), before)
                rebuild.assert_not_called()
                self.assertEqual(save(0, 4), 1)
                pinned = game.read()
                self.assertIn("matchCatalog", pinned["state"])
                self.assertEqual(save(1, 6), 2)
                self.assertEqual(game.read(), pinned)
                self.assertEqual(rebuild.call_count, 2)
            finally:
                server.shutdown()
                thread.join()

        game.close()
        self.game = GameStore(self.path, V.ROOT)
        self.game.catalog_provider = self.store.cards
        self.assertEqual(self.game.read(), pinned)
        camera = {
            "type": "camera",
            "updates": [{"zoneId": "top-melee", "entries": [{"cardId": self.card["id"]}]}],
        }
        old = self.game.act("camera-test-old", camera)
        self.assertEqual(old["view"]["scores"]["top"], 0)
        self.game.act("new-match-test", {"type": "new-game"})
        new = self.game.act("camera-test-new", camera)
        self.assertEqual(new["view"]["scores"]["top"], 6)
        self.assertNotIn("matchCatalog", new["state"])

    def test_failed_commit_does_not_suppress_protection_in_a_later_match(self):
        game = self.game
        card = self.card
        with game.catalog_change(0) as protect:
            self.store.save(card, 0, before_commit=protect)
        self.assertIsNone(game.read()["state"])

        game.act("first-match", {"type": "new-game"})
        self.store.db.execute("PRAGMA query_only = ON")
        with self.assertRaises(sqlite3.OperationalError):
            with game.catalog_change(1) as protect:
                self.store.save({**card, "name": "Failed"}, 1, before_commit=protect)
        self.store.db.execute("PRAGMA query_only = OFF")
        self.assertIn("matchCatalog", game.read()["state"])
        self.assertEqual(self.store.revision, 1)
        game.act("second-match", {"type": "new-game"})
        with game.catalog_change(1) as protect:
            self.store.save({**card, "name": "Updated"}, 1, before_commit=protect)
        original = next(c for c in game.read()["state"]["matchCatalog"] if c["id"] == card["id"])
        self.assertEqual(original["name"], card["name"])
