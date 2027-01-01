"""Controlled scans/occlusion checks, not a substitute for live phone QA."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import cv2
import numpy as np
from test_mat_tracking import textured_mat

from backend.vision_acceleration import MatTracker, feature_bounds, foreground_mask
from backend.vision_server import Recognizer


class AccelerationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        cls.root = Path(directory.name)
        (cls.root / "media").mkdir()
        cls.empty = cv2.resize(textured_mat(), (960, 1360))
        cls.cards = []
        entries = []
        rng = np.random.default_rng(53)
        strip = rng.integers(0, 256, (210, 16, 3), dtype=np.uint8)
        for key in ["alpha", "beta", "gamma"]:
            pixels = rng.integers(0, 256, (100, 55, 3), dtype=np.uint8)
            image = cv2.resize(pixels, (110, 210))
            image[:70, :16] = strip[:70]
            path = f"media/{key}.png"
            (cls.root / path).write_bytes(cv2.imencode(".png", image)[1].tobytes())
            cls.cards.append(dict(id=key, name=key, type="unit", images=[path]))
            entries.append(dict(cardId=key, image=path))
        cls.recognizer = Recognizer(cls.cards, entries, cls.root, profile="en")

    def test_empty_reference_skips_mat_features_without_false_cards(self):
        self.assertEqual(self.recognizer.scan(self.empty, self.empty), [])
        self.assertEqual(self.recognizer.last_profile["features"], 0)
        brighter = np.clip(self.empty.astype(np.int16) + 15, 0, 255).astype(np.uint8)
        self.assertEqual(self.recognizer.scan(brighter, self.empty), [])

    def test_overlapping_scans_keep_different_cards_not_just_the_top_card(self):
        for rotated in (False, True):
            for step in (65, 50, 44, 33):
                with self.subTest(rotated=rotated, visible_width=step / 110):
                    frame = self.empty.copy()
                    for i, card in enumerate(self.cards):
                        photo = cv2.imdecode(np.fromfile(self.root / card["images"][0], np.uint8), 1)
                        photo = cv2.resize(photo, (110, 210), interpolation=cv2.INTER_AREA)
                        if rotated:
                            photo = cv2.rotate(photo, cv2.ROTATE_180)
                        x, y = 290 + i * step, 250 if rotated else 850
                        frame[y : y + 210, x : x + 110] = photo
                    frame = cv2.imdecode(cv2.imencode(".jpg", frame)[1], 1)
                    found = self.recognizer.scan(frame, self.empty)
                    self.assertEqual(
                        sorted(c["cardId"] for c in found), sorted(c["id"] for c in self.cards), found
                    )

    def test_repeated_card_and_rotated_neighbor(self):
        frame = self.empty.copy()
        for index, x in enumerate((150, 340, 530)):
            card = self.cards[index // 2]
            photo = cv2.imdecode(np.fromfile(self.root / card["images"][0], np.uint8), 1)
            if index == 2:
                photo = cv2.rotate(photo, cv2.ROTATE_180)
            frame[850:1060, x : x + 110] = photo
        found = self.recognizer.scan(frame)
        self.assertCountEqual([c["cardId"] for c in found], ["alpha", "alpha", "beta"])

    def test_unaligned_reference_falls_back_instead_of_blank_mask(self):
        noise = np.random.default_rng(7).integers(0, 255, self.empty.shape, dtype=np.uint8)
        # All substantially changed pixels means full-frame search, not pruning.
        self.assertIsNone(foreground_mask(noise, np.zeros_like(noise)))

    def test_sift_crop_is_stable_under_one_pixel_mask_jitter(self):
        a = np.zeros((1360, 960), np.uint8)
        b = a.copy()
        a[400:600, 150:230] = 255
        b[401:601, 151:231] = 255
        self.assertEqual(feature_bounds(a, 0, 720, 960), feature_bounds(b, 0, 720, 960))
        self.assertIsNone(feature_bounds(a, 800, 1360, 960))
        self.assertEqual(feature_bounds(None, 0, 720, 960), (0, 960, 0, 720))

    def test_empty_cloth_residual_does_not_become_a_crowded_board(self):
        reference = cv2.resize(self.empty, (480, 680))
        reference = cv2.resize(cv2.imdecode(cv2.imencode(".jpg", reference)[1], 1), (960, 1360))
        for dx in (2, 4, 6):
            moved = cv2.warpAffine(
                self.empty,
                np.float32([[1, 0, dx], [0, 1, dx / 2]]),
                (960, 1360),
                borderMode=cv2.BORDER_REFLECT,
            )
            mask = foreground_mask(moved, reference)
            self.assertIsNotNone(mask)
            self.assertLess(np.count_nonzero(mask) / mask.size, 0.015)

    def test_small_cards_remain_foreground_with_reference_tolerance(self):
        for card in self.cards:
            frame = self.empty.copy()
            image = cv2.imdecode(np.fromfile(self.root / card["images"][0], np.uint8), 1)
            frame[850:1060, 300:410] = cv2.resize(image, (110, 210), interpolation=cv2.INTER_AREA)
            mask = foreground_mask(frame, self.empty)
            self.assertIsNotNone(mask)
            self.assertGreater(np.count_nonzero(mask[850:1060, 300:410]) / (110 * 210), 0.5)

    def test_shared_icon_strip_alone_cannot_identify_a_card(self):
        frame = self.empty.copy()
        for i, card in enumerate(self.cards):
            image = cv2.imdecode(np.fromfile(self.root / card["images"][0], np.uint8), 1)
            image = cv2.resize(image, (110, 210), interpolation=cv2.INTER_AREA)
            x, y = 300 + i * 150, 850
            frame[y : y + 70, x : x + 16] = image[:70, :16]
        self.assertEqual(self.recognizer.scan(frame, self.empty), [])

    def test_mat_small_motion_uses_checked_optical_flow(self):
        tracker = MatTracker()
        reference = cv2.resize(self.empty, (480, 680))
        src = np.float32([[0, 0], [479, 0], [479, 679], [0, 679]])
        target = np.float32([[210, 70], [720, 140], [650, 910], [130, 820]])
        for step in (0, 1, 2):
            moved = target + [step * 5, step * 3]
            frame = cv2.warpPerspective(
                reference, cv2.getPerspectiveTransform(src, moved.astype(np.float32)), (960, 960)
            )
            result = tracker.track(reference, frame)
            self.assertTrue(result["reliable"], result)
            if step:
                self.assertEqual(result["method"], "optical-flow")
            actual = np.array([[p["x"] * 959, p["y"] * 959] for p in result["corners"]])
            self.assertLess(float(np.linalg.norm(actual - moved, axis=1).max()), 8)


if __name__ == "__main__":
    unittest.main()
