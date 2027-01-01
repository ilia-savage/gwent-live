import io
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import wave
import zipfile
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock, patch

from backend import vision_server as vision
from backend.registry_store import ReferencePackError, RegistryStore


def wav(level):
    stream = io.BytesIO()
    with wave.open(stream, "wb") as audio:
        audio.setparams((1, 1, 8000, 0, "NONE", "not compressed"))
        audio.writeframes(bytes([level]) * 800)
    return stream.getvalue()


def make_pack(language, rows, files):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        for name, contents in files.items():
            archive.writestr(name, contents)
        archive.writestr(
            "manifest.json",
            json.dumps(
                {
                    "format": "gwent-voice-pack",
                    "version": 1,
                    "language": language,
                    "voices": [{"cardId": card_id, "files": names} for card_id, names in rows.items()],
                }
            ),
        )
    stream.seek(0)
    return stream


class VoicePackTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.store = self.open_store()
        self.first, self.second = (card["id"] for card in self.store.cards()[:2])

    def open_store(self):
        return RegistryStore(self.root / "profile", self.root, vision.CARDS)

    def tearDown(self):
        self.store.close()
        self.temp.cleanup()

    def single(self, language="en", level=128):
        name = "audio/sample.wav"
        return make_pack(language, {self.first: [name]}, {name: wav(level)})

    def test_language_separation_existing_edits_and_shared_clip_survive_restart(self):
        card = self.store.document()["cards"][0]
        card.update(name="House rules unit", power=9, hero=False, agile=False, weather=[])
        self.store.save(card, 0)
        self.assertEqual(self.store.import_voice_pack(self.single("ru", 140))["added"], 1)
        name = "audio/shared.wav"
        pack = make_pack("en", {self.first: [name], self.second: [name]}, {name: wav(128)})
        self.assertEqual(self.store.import_voice_pack(pack), {"added": 2, "cards": 2, "language": "en"})
        self.assertEqual(len(list(self.store.media.iterdir())), 2)
        pack.seek(0)
        self.assertEqual(self.store.import_voice_pack(pack)["added"], 0)
        self.assertEqual(self.store.revision, 3)
        self.store.close()
        self.store = self.open_store()
        after = self.store.document()["cards"][0]
        self.assertEqual(after["name"], "House rules unit")
        self.assertEqual(after["power"], 9)
        self.assertFalse(self.store.cards()[1].get("_edited", False))
        self.assertEqual(self.store.resolve(after["voices"][0], audio=True).read_bytes(), wav(140))
        self.assertEqual(self.store.resolve(after["englishVoices"][0], audio=True).read_bytes(), wav(128))
        english = after.pop("englishVoices")
        self.store.save(after, self.store.revision)  # Older editor can still save a card.
        self.assertEqual(self.store.voices()["englishCards"][self.first]["files"], english)
        self.store.save({**after, "englishVoices": []}, self.store.revision)
        self.assertEqual(self.store.voices()["englishCards"][self.first]["files"], [])
        self.assertEqual(self.store.voices()["cards"][self.first]["files"], after["voices"])

    def test_existing_audio_with_another_filename_is_not_duplicated(self):
        self.store.close()
        (self.root / "data").mkdir()
        (self.root / "Sounds").mkdir()
        (self.root / "Sounds" / "original.wav").write_bytes(wav(128))
        (self.root / "data" / "card-sounds-en.json").write_text(
            json.dumps(
                {
                    "cards": {self.first: {"files": ["Sounds/original.wav"]}},
                }
            ),
            encoding="utf-8",
        )
        self.store = self.open_store()
        self.assertEqual(self.store.import_voice_pack(self.single())["added"], 0)
        self.assertEqual(self.store.revision, 0)
        self.assertEqual(list(self.store.media.iterdir()), [])

    def test_bad_audio_unknown_card_and_overflow_leave_profile_unchanged(self):
        valid = "audio/valid.wav"
        cases = [
            (
                "audio",
                make_pack(
                    "en",
                    {self.first: [valid], self.second: ["audio/invalid.mp3"]},
                    {valid: wav(128), "audio/invalid.mp3": b"bad" * 100},
                ),
            ),
            ("card", make_pack("en", {"unknown-card": [valid]}, {valid: wav(128)})),
            ("manifest", make_pack("en", {self.first: ["../outside.wav"]}, {"../outside.wav": wav(128)})),
            ("manifest", self.single("fr")),
        ]
        for code, pack in cases:
            with self.subTest(code=code):
                with self.assertRaises(ReferencePackError) as error:
                    self.store.import_voice_pack(pack)
                self.assertEqual(error.exception.code, code)
                self.assertEqual(self.store.revision, 0)
                self.assertEqual(list(self.store.media.iterdir()), [])
        self.store.import_voice_pack(self.single())
        files = {f"audio/clip{i}.wav": wav(i + 1) for i in range(30)}
        with self.assertRaises(ReferencePackError) as limit:
            self.store.import_voice_pack(make_pack("en", {self.first: list(files)}, files))
        self.assertEqual(limit.exception.code, "voice_limit")
        self.assertEqual(self.store.revision, 1)
        self.assertEqual(len(list(self.store.media.iterdir())), 1)

    def test_http_import_serves_the_clip_without_rebuilding_recognition(self):
        factory = Mock()
        index = vision.RecognitionIndex(self.store, factory, threading.Lock())
        self.addCleanup(index.close)
        with patch.object(vision, "REGISTRY", self.store), patch.object(vision, "INDEX", index):
            with ThreadingHTTPServer(("127.0.0.1", 0), vision.Handler) as server:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                base = f"http://127.0.0.1:{server.server_port}"

                def post(origin):
                    req = urllib.request.Request(
                        base + "/api/cards/voice-pack",
                        data=self.single().getvalue(),
                        headers={"Content-Type": "application/zip", "Origin": origin},
                    )
                    return urllib.request.urlopen(req, timeout=5)

                try:
                    with self.assertRaises(urllib.error.HTTPError) as blocked:
                        post("https://wrong.invalid")
                    self.assertEqual(blocked.exception.code, 400)
                    with post(base) as response:
                        document = json.load(response)
                    self.assertEqual(document["import"]["added"], 1)
                    self.assertEqual(document["index"]["revision"], document["revision"])
                    with urllib.request.urlopen(base + "/data/card-sounds.json", timeout=5) as response:
                        path = json.load(response)["englishCards"][self.first]["files"][0]
                    with urllib.request.urlopen(base + "/" + path, timeout=5) as response:
                        self.assertEqual(response.read(), wav(128))
                    index.wait()
                    factory.assert_called_once()
                finally:
                    server.shutdown()
                    thread.join()

    def test_export_voice_languages_roundtrip_without_registry_changes(self):
        self.store.import_voice_pack(self.single("en", 128))
        self.store.import_voice_pack(self.single("ru", 140))
        before = self.store.revision
        for language, level in [("en", 128), ("ru", 140)]:
            payload = self.store.export_media_pack("voices-" + language)
            with zipfile.ZipFile(io.BytesIO(payload)) as archive:
                manifest = json.loads(archive.read("manifest.json"))
                self.assertEqual(manifest["language"], language)
                self.assertEqual(archive.read(manifest["voices"][0]["files"][0]), wav(level))
            destination = RegistryStore(self.root / ("destination-" + language), self.root, vision.CARDS)
            try:
                self.assertEqual(destination.import_voice_pack(io.BytesIO(payload))["added"], 1)
            finally:
                destination.close()
        self.assertEqual(self.store.revision, before)
