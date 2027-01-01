import io
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zipfile
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock, patch

import cv2
import numpy as np

from backend import vision_server as vision
from backend.registry_store import Conflict, ReferencePackError, RegistryStore


def make_pack(items):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", zipfile.ZIP_DEFLATED) as archive:
        references = []
        for card_id, filename, data in items:
            archive.writestr(filename, data)
            references.append({"cardId": card_id, "image": filename})
        archive.writestr(
            "manifest.json",
            json.dumps(
                {
                    "format": "gwent-reference-pack",
                    "version": 1,
                    "references": references,
                }
            ),
        )
    stream.seek(0)
    return stream


class ReferencePackTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.open_store()
        self.ids = [card["id"] for card in self.store.cards()[:2]]
        rng = np.random.default_rng(2026)
        self.photos = [
            cv2.imencode(".png", rng.integers(0, 256, (128, 96, 3), dtype=np.uint8))[1].tobytes()
            for _ in range(2)
        ]

    def open_store(self):
        self.store = RegistryStore(self.root / "profile", self.root, vision.CARDS)

    def tearDown(self):
        self.store.close()
        self.temp.cleanup()

    def test_bundled_pack_imports_once_and_respects_a_later_edit(self):
        directory = self.root / "bundled-packs"
        directory.mkdir()
        pack = make_pack([(self.ids[0], "images/front.png", self.photos[0])])
        (directory / "example.zip").write_bytes(pack.getvalue())
        self.store.import_bundled_packs()
        self.assertEqual(len(self.store.overrides[self.ids[0]]["references"]), 1)
        self.store._commit_pack({self.ids[0]: {"references": []}}, [], self.root)
        self.store.close()
        self.open_store()
        self.store.import_bundled_packs()
        self.assertEqual(self.store.overrides[self.ids[0]]["references"], [])

    def items(self):
        return [
            (card, f"images/{i}.png", photo) for i, (card, photo) in enumerate(zip(self.ids, self.photos))
        ]

    def test_profiles_filter_bundles_but_keep_personal_and_preserve_all_catalog_entries(self):
        directory = self.root / "bundled-packs"
        directory.mkdir()
        for filename, item in zip(("gwent-ru-personal.zip", "gwent-retail-2025.zip"), self.items()):
            (directory / filename).write_bytes(make_pack([item]).getvalue())
        self.store.import_bundled_packs()
        self.assertEqual({r["cardId"] for r in self.store.reference_entries("ru")}, {self.ids[0]})
        self.assertEqual({r["cardId"] for r in self.store.reference_entries("en")}, {self.ids[1]})
        self.store.set_reference_profile("en")
        document = self.store.document()
        self.assertEqual(document["referenceProfile"], "en")
        paths = {entry["cardId"]: entry["image"] for entry in self.store.reference_entries()}
        self.assertEqual(document["referenceProfiles"][paths[self.ids[0]]], "ru")
        self.assertEqual(document["referenceProfiles"][paths[self.ids[1]]], "en")
        self.assertEqual(sum(len(c["references"]) for c in document["cards"]), 2)
        self.store.close()
        self.open_store()
        self.assertEqual(self.store.reference_profile(), "en")
        self.assertEqual(len(self.store.reference_entries()), 2)
        self.assertEqual(self.store.reference_entries("personal"), [])

    def test_confirmed_variant_and_its_photo_are_saved_together(self):
        variant = dict(
            name="Printed variant",
            faction="Neutral",
            type="unit",
            row="melee",
            power=8,
            hero=False,
            agile=False,
            abilities=["medic"],
        )
        with self.assertRaises(Conflict):
            self.store.learn_reference(None, variant, 99, self.photos[0])
        self.assertEqual(list(self.store.media.iterdir()), [])
        key = self.store.learn_reference(None, variant, 0, self.photos[0])
        self.assertEqual(self.store.learn_reference(None, variant, 0, self.photos[0]), key)
        self.assertEqual(self.store.revision, 1)
        card = next(c for c in self.store.document()["cards"] if c["id"] == key)
        self.assertEqual((card["power"], card["abilities"], len(card["references"])), (8, ["medic"], 1))
        for profile in ("ru", "en", "personal"):
            self.assertEqual(self.store.reference_entries(profile)[0]["cardId"], key)
        self.store.learn_reference(self.ids[0], None, 1, self.photos[1])
        self.assertEqual({c["cardId"] for c in self.store.reference_entries("en")}, {key, self.ids[0]})

    def test_single_learned_card_can_be_recognized_without_a_second_identity(self):
        card_id = self.ids[0]
        self.store.learn_reference(card_id, None, 0, self.photos[0])
        card = next(c for c in self.store.cards() if c["id"] == card_id)
        with patch.object(vision, "recognition_backs", return_value=[]):
            index = vision.Recognizer([card], self.store.reference_entries("personal"), self.store.directory)
        scene = np.full((680, 480, 3), 80, np.uint8)
        for photo, expected in zip(self.photos, ([card_id], [])):
            scene[390:582, 130:274] = cv2.resize(cv2.imdecode(np.frombuffer(photo, np.uint8), 1), (144, 192))
            self.assertEqual([hit["cardId"] for hit in index.scan(scene)], expected)

    def test_clean_profile_import_preserves_rules_and_persists_without_duplicates(self):
        before = self.store.cards()
        result = self.store.import_reference_pack(make_pack(self.items()))
        self.assertEqual(result, {"added": 2, "cards": 2, "revision": 1, "disabled": 0})
        after = self.store.cards()
        self.assertEqual([{k: v for k, v in card.items() if k != "references"} for card in after], before)
        self.assertEqual({entry["cardId"] for entry in self.store.reference_entries()}, set(self.ids))
        for entry in self.store.reference_entries():
            self.assertTrue(self.store.resolve(entry["image"]).is_file())
        self.store.close()
        self.open_store()
        self.assertEqual(self.store.cards(), after)
        self.assertEqual(self.store.import_reference_pack(make_pack(self.items()))["added"], 0)
        self.assertEqual(self.store.revision, 1)
        self.assertEqual(len(list(self.store.media.iterdir())), 2)

    def test_import_keeps_existing_user_edits_and_explicit_recognition_preference(self):
        card = self.store.document()["cards"][0]
        card.update(name="House rules unit", power=9, hero=False, agile=False, weather=[])
        self.store.save(card, 0)
        before = self.store.document()["cards"][0]
        result = self.store.import_reference_pack(make_pack(self.items()))
        after = self.store.document()["cards"][0]
        self.assertEqual(result["disabled"], 1)
        self.assertEqual(
            {k: v for k, v in after.items() if k != "references"},
            {k: v for k, v in before.items() if k != "references"},
        )
        self.assertEqual(len(after["references"]), 1)
        self.assertNotIn(self.ids[0], {entry["cardId"] for entry in self.store.reference_entries()})

    def test_mixed_appearance_updates_can_reach_32_and_reject_33_atomically(self):
        rng = np.random.default_rng(32)
        photos = [
            cv2.imencode(".png", rng.integers(0, 256, (128, 96, 3), dtype=np.uint8))[1].tobytes()
            for _ in range(33)
        ]
        card_id = self.ids[0]
        items = [(card_id, f"images/appearance-{i}.png", photo) for i, photo in enumerate(photos)]
        self.assertEqual(self.store.import_reference_pack(make_pack(items[:31]))["added"], 31)
        self.store.learn_reference(card_id, None, self.store.revision, photos[31])
        card = next(c for c in self.store.document()["cards"] if c["id"] == card_id)
        self.assertEqual(len(card["references"]), 32)
        self.store.save(card, self.store.revision)
        self.assertEqual(self.store.import_reference_pack(make_pack(items[:31]))["added"], 0)
        revision = self.store.revision
        with self.assertRaises(ReferencePackError) as caught:
            self.store.import_reference_pack(make_pack(items[32:]))
        self.assertEqual(caught.exception.code, "card_limit")
        with self.assertRaisesRegex(ValueError, "32 references"):
            self.store.learn_reference(card_id, None, revision, photos[32])
        self.assertEqual(self.store.import_reference_pack(make_pack(items[32:]), bundled=True)["added"], 0)
        self.assertEqual(self.store.revision, revision)
        self.assertEqual(len(self.store.reference_entries()), 32)

    def test_import_persists_leader_back_for_recognition_only(self):
        back_id = "__back_skellige"
        pack = [(back_id, "images/skellige-back.png", self.photos[0])]
        before = self.store.document()["cards"]
        result = self.store.import_reference_pack(make_pack(pack))
        self.assertEqual(result, {"added": 1, "cards": 0, "backs": 1, "revision": 1, "disabled": 0})
        self.assertEqual(self.store.document()["cards"], before)
        self.store.close()
        self.open_store()
        entries = self.store.reference_entries()
        self.assertEqual([entry["cardId"] for entry in entries], [back_id])
        local_back = self.root / "data/recognition-backs/skellige.png"
        local_back.parent.mkdir(parents=True)
        local_back.write_bytes(self.photos[1])
        (self.root / "data/card-backs.json").write_text(
            json.dumps(
                [
                    {
                        "id": back_id,
                        "type": "leader-back",
                        "faction": "Skellige",
                        "images": ["data/recognition-backs/skellige.png"],
                    }
                ]
            ),
            encoding="utf-8",
        )
        with patch.object(vision, "ROOT", self.root / "data" / ".."):
            matcher = vision.Recognizer(self.store.cards(), entries, self.store.directory)
        self.assertEqual(
            [(ref["id"], ref["kind"], ref["faction"]) for ref in matcher.refs],
            [(back_id, "leader-back", "Skellige")] * 2,
        )
        self.assertEqual(self.store.import_reference_pack(make_pack(pack))["added"], 0)

    def test_invalid_entry_rolls_back_the_entire_pack(self):
        first, second = self.items()
        for code, item in [
            ("card", ("unknown-card", second[1], second[2])),
            ("manifest", (second[0], "../outside.png", second[2])),
            ("image", (second[0], second[1], b"not an image" * 100)),
            ("duplicate", (second[0], second[1], first[2])),
        ]:
            with self.subTest(code=code):
                with self.assertRaises(ReferencePackError) as caught:
                    self.store.import_reference_pack(make_pack([first, item]))
                self.assertEqual(caught.exception.code, code)
                self.assertEqual(self.store.revision, 0)
                self.assertEqual(self.store.reference_entries(), [])
                self.assertEqual(list(self.store.media.iterdir()), [])
                self.assertEqual(list(self.store.directory.glob("ref-pack-*")), [])

    def test_artwork_import_is_separate_persistent_and_atomic(self):
        def artwork(ids):
            stream = io.BytesIO()
            with zipfile.ZipFile(stream, "w") as archive:
                candidates = []
                for i, card_id in enumerate(ids):
                    name = f"media/artwork-{i:03}.png"
                    archive.writestr(name, self.photos[i])
                    candidates.append({"cardId": card_id, "image": name, "review": "unverified"})
                archive.writestr(
                    "manifest.json",
                    json.dumps(
                        {
                            "format": "gwent-retail-artwork-candidates",
                            "version": 1,
                            "edition": "retail-2025",
                            "candidates": candidates,
                        }
                    ),
                )
            stream.seek(0)
            return stream

        with self.assertRaises(ReferencePackError):
            self.store.import_reference_pack(artwork(self.ids))
        self.assertEqual(self.store.import_artwork_pack(artwork(self.ids)), {"added": 2, "cards": 2})
        self.assertEqual(self.store.revision, 0)
        self.assertEqual(self.store.reference_entries(), [])
        before = self.store.artwork_images()
        with self.assertRaises(ReferencePackError):
            self.store.import_artwork_pack(artwork([self.ids[0], "unknown"]))
        self.assertEqual(self.store.artwork_images(), before)
        self.store.close()
        self.open_store()
        self.assertTrue(self.store.has_artwork())
        self.assertEqual(self.store.artwork_images()[1], before[1])
        self.store.import_artwork_pack(artwork(self.ids[:1]))
        self.assertEqual(list(self.store.artwork_images()[1]), self.ids[:1])
        self.assertEqual(self.store.reference_entries(), [])

    def test_http_import_checks_origin_and_rebuilds_once(self):
        index = vision.RecognitionIndex(self.store, Mock(), threading.Lock())
        self.addCleanup(index.close)
        with (
            patch.object(vision, "REGISTRY", self.store),
            patch.object(vision, "INDEX", index),
            patch.object(index, "request") as rebuild,
        ):
            server = ThreadingHTTPServer(("127.0.0.1", 0), vision.Handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = "http://127.0.0.1:" + str(server.server_port)

            def post(data, origin=base):
                req = urllib.request.Request(
                    base + "/api/cards/reference-pack",
                    data=data,
                    headers={
                        "Content-Type": "application/zip",
                        "Origin": origin,
                    },
                )
                return urllib.request.urlopen(req, timeout=5)

            try:
                blob = make_pack(self.items()).getvalue()
                with self.assertRaises(urllib.error.HTTPError) as blocked:
                    post(blob, "https://evil.invalid")
                self.assertEqual(blocked.exception.code, 400)
                self.assertEqual(self.store.revision, 0)
                with self.assertRaises(urllib.error.HTTPError) as invalid:
                    post(b"not a zip")
                self.assertEqual(json.load(invalid.exception)["errorCode"], "archive")
                with post(blob) as response:
                    self.assertEqual(json.load(response)["import"]["added"], 2)
                with post(blob) as response:
                    self.assertEqual(json.load(response)["import"]["added"], 0)
                rebuild.assert_called_once()
            finally:
                server.shutdown()
                server.server_close()
                thread.join()

    def test_export_roundtrip_filters_profile_and_http_download_is_authorized(self):
        self.store.import_reference_pack(
            make_pack(
                [(self.ids[0], "images/a.png", self.photos[0]), (self.ids[1], "images/b.png", self.photos[1])]
            )
        )
        entries = self.store.reference_entries("all")
        with self.store.db:
            self.store.db.executemany(
                "INSERT OR REPLACE INTO reference_sources(path,profile) VALUES (?,?)",
                [(e["image"], "en" if e["cardId"] == self.ids[0] else "ru") for e in entries],
            )
        self.store.set_reference_profile("en")
        before = self.store.revision
        data = self.store.export_media_pack("references")
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            manifest = json.loads(archive.read("manifest.json"))
            self.assertEqual([r["cardId"] for r in manifest["references"]], [self.ids[0]])
            self.assertEqual(
                archive.read(manifest["references"][0]["image"]),
                self.store.resolve(entries[0]["image"]).read_bytes(),
            )
        destination = RegistryStore(self.root / "destination", self.root, vision.CARDS)
        try:
            self.assertEqual(destination.import_reference_pack(io.BytesIO(data))["added"], 1)
        finally:
            destination.close()
        self.assertEqual(before, self.store.revision)
        with patch.object(vision, "REGISTRY", self.store):
            server = ThreadingHTTPServer(("127.0.0.1", 0), vision.Handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            url = f"http://127.0.0.1:{server.server_port}/api/cards/export?kind=references"
            try:
                with urllib.request.urlopen(url) as response:
                    self.assertEqual(response.headers["Content-Type"], "application/zip")
                    self.assertIn("attachment", response.headers["Content-Disposition"])
                    with zipfile.ZipFile(io.BytesIO(response.read())) as downloaded:
                        self.assertEqual(json.loads(downloaded.read("manifest.json")), manifest)
                server.desktop_session = "test-secret"
                with self.assertRaises(urllib.error.HTTPError) as denied:
                    urllib.request.urlopen(url)
                self.assertEqual(denied.exception.code, 403)
            finally:
                server.shutdown()
                server.server_close()
                thread.join()

    def test_export_rejects_empty_invalid_kind_and_oversized_payload(self):
        with self.assertRaises(ReferencePackError) as empty:
            self.store.export_media_pack("references")
        self.assertEqual(empty.exception.code, "empty")
        with self.assertRaises(ReferencePackError):
            self.store.export_media_pack("../../registry.sqlite3")
        self.store.import_reference_pack(make_pack([(self.ids[0], "images/a.png", self.photos[0])]))
        with patch("backend.registry_store.REFERENCE_PACK_LIMIT", 100):
            with self.assertRaises(ReferencePackError) as large:
                self.store.export_media_pack("references")
            self.assertEqual(large.exception.code, "size")

    def test_custom_card_editor_media_export_import_and_repeated_import(self):
        import base64

        from tests.test_voice_pack import wav

        card = {
            **self.store.document()["cards"][0],
            "id": "custom-transfer-test",
            "name": "My card / My card",
            "description": "Personal medic",
            "power": 8,
            "hero": False,
            "abilities": ["medic"],
            "weather": [],
            "agile": False,
            "recognitionEnabled": True,
        }
        image = self.store.upload("image", "my-photo.png", base64.b64encode(self.photos[0]).decode())
        card.update(
            references=[image],
            images=[image],
            voices=[self.store.upload("audio", "ru.wav", base64.b64encode(wav(130)).decode())],
            englishVoices=[self.store.upload("audio", "en.wav", base64.b64encode(wav(140)).decode())],
        )
        self.store.save(card, self.store.revision)
        self.store.set_reference_profile("en")  # Personal references remain eligible for either deck.
        revision = self.store.revision
        packs = {
            kind: self.store.export_media_pack(kind) for kind in ("references", "voices-ru", "voices-en")
        }
        self.assertEqual(self.store.revision, revision)
        target = RegistryStore(self.root / "custom-target", self.root, vision.CARDS)
        try:
            for kind, data in packs.items():
                importer = target.import_reference_pack if kind == "references" else target.import_voice_pack
                with self.assertRaises(ReferencePackError) as unknown:
                    importer(io.BytesIO(data))
                self.assertEqual(unknown.exception.code, "card")
                self.assertEqual(target.revision, 0)
            metadata = {
                **card,
                "references": [],
                "images": [],
                "voices": [],
                "englishVoices": [],
                "recognitionEnabled": False,
            }
            target.save(metadata, target.revision)
            for kind, data in packs.items():
                importer = target.import_reference_pack if kind == "references" else target.import_voice_pack
                self.assertEqual(importer(io.BytesIO(data))["added"], 1)
                self.assertEqual(importer(io.BytesIO(data))["added"], 0)
            target.close()
            target = RegistryStore(self.root / "custom-target", self.root, vision.CARDS)
            restored = next(c for c in target.document()["cards"] if c["id"] == card["id"])
            self.assertEqual(restored["name"], card["name"])
            self.assertEqual(restored["power"], 8)
            self.assertEqual(restored["abilities"], ["medic"])
            self.assertEqual(len(restored["references"]), 1)
            self.assertFalse(restored["recognitionEnabled"])
            self.assertEqual(restored["images"], [])  # Covers are not part of a media pack.
            self.assertEqual(target.resolve(restored["voices"][0], True).read_bytes(), wav(130))
            self.assertEqual(target.resolve(restored["englishVoices"][0], True).read_bytes(), wav(140))
            # Re-import into the original editor profile must not duplicate manually uploaded media.
            for kind, data in packs.items():
                importer = (
                    self.store.import_reference_pack if kind == "references" else self.store.import_voice_pack
                )
                self.assertEqual(importer(io.BytesIO(data))["added"], 0, kind)
            self.assertEqual(self.store.revision, revision)
            saved = next(c for c in self.store.document()["cards"] if c["id"] == card["id"])
            self.assertEqual(saved["references"], [image])
            self.assertEqual(saved["images"], [image])
            saved["recognitionEnabled"] = False
            self.store.save(saved, self.store.revision)
            with self.assertRaises(ReferencePackError) as disabled:
                self.store.export_media_pack("references")
            self.assertEqual(disabled.exception.code, "empty")
        finally:
            target.close()

    def test_full_catalog_preview_roundtrip_custom_edits_covers_and_languages(self):
        import base64

        from tests.test_voice_pack import wav

        source_card = self.store.document()["cards"][0]
        source_card.update(name="Changed base card", power=8, hero=False, abilities=["medic"])
        self.store.save(source_card, self.store.revision)
        image = self.store.upload("image", "cover.png", base64.b64encode(self.photos[0]).decode())
        custom = {
            **source_card,
            "id": "custom-full-transfer",
            "name": "My card / Custom",
            "nameEn": "Custom English",
            "descriptionEn": "My ability",
            "images": [image],
            "references": [image],
            "recognitionEnabled": False,
            "voices": [self.store.upload("audio", "ru.wav", base64.b64encode(wav(130)).decode())],
            "englishVoices": [self.store.upload("audio", "en.wav", base64.b64encode(wav(140)).decode())],
        }
        self.store.save(custom, self.store.revision)
        self.store.set_reference_profile("personal")  # Full export ignores the selected deck.
        revision = self.store.revision
        data = self.store.export_media_pack("catalog")
        self.assertEqual(self.store.revision, revision)
        destination = RegistryStore(self.root / "full-target", self.root, vision.CARDS)
        try:
            extra = {
                **source_card,
                "id": "custom-target-only",
                "name": "Keep this card",
                "references": [],
                "images": [],
                "voices": [],
                "englishVoices": [],
                "recognitionEnabled": False,
            }
            destination.save(extra, destination.revision)
            before = destination.revision
            media_before = list(destination.media.iterdir())
            preview = destination.import_catalog_pack(io.BytesIO(data), preview=True)
            self.assertEqual(preview["new"], 1)
            self.assertEqual(preview["updated"], 1)
            self.assertEqual(destination.revision, before)
            self.assertEqual(list(destination.media.iterdir()), media_before)
            result = destination.import_catalog_pack(io.BytesIO(data), revision=before)
            self.assertEqual(result["cards"], 2)
            destination.close()
            destination = RegistryStore(self.root / "full-target", self.root, vision.CARDS)
            cards = {c["id"]: c for c in destination.document()["cards"]}
            self.assertIn(extra["id"], cards)
            self.assertEqual(cards[source_card["id"]]["name"], "Changed base card")
            restored = cards[custom["id"]]
            for key in ("name", "nameEn", "descriptionEn", "power", "abilities", "recognitionEnabled"):
                self.assertEqual(restored[key], custom[key])
            self.assertEqual(len(restored["references"]), 1)
            self.assertEqual(restored["images"], restored["references"])
            self.assertEqual(destination.resolve(restored["voices"][0], True).read_bytes(), wav(130))
            self.assertEqual(destination.resolve(restored["englishVoices"][0], True).read_bytes(), wav(140))
            after = destination.revision
            self.assertEqual(destination.import_catalog_pack(io.BytesIO(data), preview=True)["cards"], 0)
            self.assertEqual(destination.import_catalog_pack(io.BytesIO(data), revision=after)["cards"], 0)
            self.assertEqual(destination.revision, after)
            # Extra destination clips are retained rather than replaced by the snapshot.
            restored["englishVoices"].append(
                destination.upload("audio", "extra.wav", base64.b64encode(wav(150)).decode())
            )
            destination.save(restored, destination.revision)
            self.assertEqual(
                destination.import_catalog_pack(io.BytesIO(data), revision=destination.revision)["cards"], 0
            )
            merged = next(c for c in destination.document()["cards"] if c["id"] == custom["id"])
            self.assertEqual(len(merged["englishVoices"]), 2)
            # Importing the editor's own package also remains a no-op.
            self.assertEqual(self.store.import_catalog_pack(io.BytesIO(data), preview=True)["cards"], 0)
        finally:
            destination.close()

    def test_full_catalog_conflicts_and_corruption_leave_registry_unchanged(self):
        from backend.registry_store import Conflict

        data = self.store.export_catalog_pack()
        before = self.store.revision
        with self.assertRaises(Conflict):
            self.store.import_catalog_pack(io.BytesIO(data), revision=before + 1)
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            manifest = json.loads(archive.read("manifest.json"))
        manifest["cards"][-1]["power"] = -1
        broken = io.BytesIO()
        with zipfile.ZipFile(broken, "w") as archive:
            archive.writestr("manifest.json", json.dumps(manifest))
        broken.seek(0)
        with self.assertRaises(ReferencePackError):
            self.store.import_catalog_pack(broken, revision=before)
        self.assertEqual(self.store.revision, before)
        self.assertEqual(list(self.store.media.iterdir()), [])
        hostile = io.BytesIO()
        with zipfile.ZipFile(hostile, "w") as archive:
            archive.writestr(
                "manifest.json", json.dumps({"format": "gwent-catalog-pack", "version": 1, "cards": []})
            )
            archive.writestr("../secret.txt", b"not allowed")
        hostile.seek(0)
        with self.assertRaises(ReferencePackError):
            self.store.import_catalog_pack(hostile, preview=True)
        self.assertEqual(self.store.revision, before)

    def test_full_catalog_http_preview_apply_and_stale_revision(self):
        card = {
            **self.store.document()["cards"][0],
            "id": "custom-http-catalog",
            "name": "Full HTTP custom",
            "references": [],
            "images": [],
            "voices": [],
            "englishVoices": [],
            "recognitionEnabled": False,
        }
        self.store.save(card, self.store.revision)
        payload = self.store.export_catalog_pack()
        target = RegistryStore(self.root / "http-catalog-target", self.root, vision.CARDS)
        from backend.game_store import GameStore

        game = GameStore(self.root / "http-game.sqlite3", Path(__file__).resolve().parents[1])
        game.catalog_provider = target.cards
        game.act("catalog-test-new-game", {"type": "new-game"})
        game_before = game.read()
        index = vision.RecognitionIndex(target, Mock(), threading.Lock())
        self.addCleanup(index.close)
        with (
            patch.object(vision, "REGISTRY", target),
            patch.object(vision, "GAME_STORE", game),
            patch.object(vision, "INDEX", index),
            patch.object(index, "request") as rebuild,
        ):
            server = ThreadingHTTPServer(("127.0.0.1", 0), vision.Handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            origin = f"http://127.0.0.1:{server.server_port}"

            def post(route):
                return urllib.request.urlopen(
                    urllib.request.Request(
                        origin + route, payload, {"Content-Type": "application/zip", "Origin": origin}
                    )
                )

            try:
                with post("/api/cards/catalog-preview") as response:
                    preview = json.load(response)["preview"]
                self.assertEqual(preview["new"], 1)
                self.assertEqual(target.revision, 0)
                rebuild.assert_not_called()
                self.assertEqual(game.read()["revision"], game_before["revision"])
                with post("/api/cards/catalog-pack?revision=0") as response:
                    self.assertEqual(json.load(response)["import"]["new"], 1)
                rebuild.assert_called_once()
                self.assertEqual(game.read()["view"]["scores"], game_before["view"]["scores"])
                self.assertNotIn(card["id"], {c["id"] for c in game.read()["state"]["matchCatalog"]})
                fresh = game.act("after-catalog-import", {"type": "new-game"})
                self.assertNotIn("matchCatalog", fresh["state"])
                with self.assertRaises(urllib.error.HTTPError) as stale:
                    post("/api/cards/catalog-pack?revision=0")
                self.assertEqual(stale.exception.code, 409)
                with post("/api/cards/catalog-pack?revision=1") as response:
                    result = json.load(response)["import"]
                self.assertEqual((result["cards"], result["backs"]), (0, 0))
                self.assertEqual(game.read(), fresh)
                rebuild.assert_called_once()
                with urllib.request.urlopen(origin + "/api/cards/export?kind=catalog") as response:
                    self.assertEqual(response.headers["Content-Type"], "application/zip")
                    with zipfile.ZipFile(io.BytesIO(response.read())) as archive:
                        self.assertEqual(
                            json.loads(archive.read("manifest.json"))["format"], "gwent-catalog-pack"
                        )
            finally:
                server.shutdown()
                server.server_close()
                thread.join()
                target.close()
                game.close()

    def test_full_catalog_keeps_disabled_references_and_source_profiles(self):
        import base64

        card = {
            **self.store.document()["cards"][0],
            "id": "custom-profile-transfer",
            "name": "Profile test",
            "images": [],
            "voices": [],
            "englishVoices": [],
            "recognitionEnabled": False,
        }
        paths = [
            self.store.upload("image", "photo.png", base64.b64encode(photo).decode()) for photo in self.photos
        ]
        card["references"] = paths
        self.store.save(card, self.store.revision)
        with self.store.db:
            self.store.db.executemany(
                "INSERT OR REPLACE INTO reference_sources VALUES (?,?)", zip(paths, ["en", "ru"])
            )
        self.store.set_reference_profile("personal")
        payload = self.store.export_catalog_pack()
        target = RegistryStore(self.root / "profiles-target", self.root, vision.CARDS)
        try:
            target.import_catalog_pack(io.BytesIO(payload), revision=0)
            restored = next(c for c in target.document()["cards"] if c["id"] == card["id"])
            self.assertEqual(len(restored["references"]), 2)
            self.assertFalse(restored["recognitionEnabled"])
            self.assertEqual(
                {target.reference_profiles()[path] for path in restored["references"]}, {"en", "ru"}
            )
        finally:
            target.close()


if __name__ == "__main__":
    unittest.main()
