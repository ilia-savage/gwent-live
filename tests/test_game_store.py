import tempfile
import threading
import unittest
from pathlib import Path

from backend.game_store import GameStore
from backend.vision_server import player_document

ROOT = Path(__file__).resolve().parents[1]


class SharedGameTests(unittest.TestCase):
    def test_faction_random_selection_is_shared_idempotent_and_survives_restart(self):
        self.store.act(
            "set-faction-command", {"type": "player", "player": "top", "key": "faction", "value": "Monsters"}
        )
        for i in range(3):
            self.store.act(
                "add-unit-command-" + str(i),
                {
                    "type": "add-card",
                    "card": {
                        "name": "Unit " + str(i),
                        "power": 4 + i,
                        "type": "unit",
                        "row": "melee",
                        "player": "top",
                    },
                },
            )
        self.store.act("finish-round-command", {"type": "finish-round"})
        first = self.store.act("next-round-command", {"type": "next-round"})
        choice = next(h for h in first["view"]["hints"] if h.get("ability") == "faction")["selection"]
        self.assertEqual(len(choice), 1)
        self.assertEqual(first, self.store.act("next-round-command", {"type": "next-round"}))
        self.store.close()
        self.store = GameStore(self.path, ROOT)
        restored = self.store.read()
        self.assertEqual(
            choice, next(h for h in restored["view"]["hints"] if h.get("ability") == "faction")["selection"]
        )
        self.assertEqual(restored["state"]["cards"][0]["id"], choice[0]["id"])

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / "game.sqlite3"
        self.store = GameStore(self.path, ROOT)
        self.store.act("new-game-command", {"type": "new-game"})

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()

    def test_restart_keeps_progress_and_idempotency(self):
        self.store.act(
            "add-card-command",
            {"type": "add-card", "card": {"name": "Unit", "power": 8, "row": "melee", "player": "top"}},
        )
        self.store.act("top-pass-command", {"type": "pass", "player": "top"})
        self.store.act("bottom-pass-command", {"type": "pass", "player": "bottom"})
        self.store.close()
        self.store = GameStore(self.path, ROOT)
        doc = self.store.act("bottom-pass-command", {"type": "pass", "player": "bottom"})
        self.assertEqual(doc["view"]["scores"]["top"], 8)
        self.assertEqual(doc["view"]["players"]["bottom"]["lives"], 1)
        self.assertEqual(len(doc["state"]["roundHistory"]), 1)

    def test_simultaneous_passes_and_long_poll(self):
        revision = self.store.read()["revision"]
        received = []
        reader = threading.Thread(target=lambda: received.append(self.store.read(revision, 2)))
        reader.start()
        threads = [
            threading.Thread(
                target=lambda p=p: self.store.act("pass-command-" + p, {"type": "pass", "player": p})
            )
            for p in ["top", "bottom"]
        ]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        reader.join()
        self.assertGreater(received[0]["revision"], revision)
        doc = self.store.read()
        self.assertEqual(doc["view"]["phase"], "round-ended")
        self.assertEqual(doc["view"]["players"]["top"]["lives"], 1)
        self.assertEqual(len(doc["state"]["roundHistory"]), 1)

    def test_old_browser_import_never_overwrites_server_match(self):
        before = self.store.read()
        after = self.store.act("old-import-command", {"type": "import", "state": {"cards": []}})
        self.assertEqual(before, after)

    def test_players_receive_board_audio_without_private_match_data(self):
        document = self.store.act(
            "player-sound-check",
            {"type": "add-card", "card": {"name": "Unit", "power": 8, "row": "melee", "player": "top"}},
        )
        public = player_document(document)
        self.assertNotIn("state", public)
        self.assertEqual(public["view"]["scores"]["top"], 8)
        self.assertEqual(public["audio"]["gameId"], document["state"]["gameId"])
        self.assertEqual(public["audio"]["soundEvents"][0]["kind"], "card")
        self.assertEqual(set(public["audio"]["cards"][0]), {"id", "player"})
        self.assertNotIn("decks", public["audio"])

    def test_first_sighting_audio_is_persistent_and_confirmation_does_not_repeat_it(self):
        zone = {"zoneId": "top-melee", "entries": [{"cardId": "cirilla-fiona-elen-riannon-neutral"}]}
        action = {"type": "camera", "updates": [], "audioObserved": [zone]}
        early = self.store.act("first-sighting-sound", action)
        self.assertEqual(early["view"]["scores"]["top"], 0)
        self.assertTrue(early["state"]["soundEvents"][0]["early"])
        self.assertEqual(early["state"]["abilityLog"], [])
        self.store.close()
        self.store = GameStore(self.path, ROOT)
        repeated = self.store.act("same-sighting-sound", action)
        self.assertEqual(repeated["revision"], early["revision"])
        confirmed = self.store.act("confirmed-sighting-sound", {**action, "updates": [zone]})
        self.assertEqual(confirmed["view"]["scores"]["top"], 15)
        self.assertEqual(len(confirmed["state"]["soundEvents"]), 1)


if __name__ == "__main__":
    unittest.main()
