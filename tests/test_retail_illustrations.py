"""Synthetic camera checks. No player data or reference pack required."""
import unittest

import numpy as np

from backend.retail_illustrations import unresolved_features
from backend.vision_acceleration import foreground_masks


class ArtworkCoverageTests(unittest.TestCase):
    def setUp(self):
        self.empty = np.full((720, 972, 3), 50, np.uint8)
        self.scene = self.empty.copy()
        self.scene[100:240, 150:250] = 190
        self.known = [{"_polygon": np.float32([[150, 100], [250, 100], [250, 240], [150, 240]])}]
        self.points = np.float32([[200, 170], [305, 170], [800, 170]])

    def remaining(self):
        _, occupied = foreground_masks(self.scene, self.empty)
        self.assertIsNotNone(occupied)
        return unresolved_features(self.scene.shape[:2], occupied, self.points, self.known).tolist()

    def test_known_card_with_edge_noise(self):
        self.scene[100:240, 250:255] = 200
        self.assertEqual(self.remaining(), [False, False, False])

    def test_unknown_card_next_to_known_card(self):
        self.scene[100:240, 250:350] = 180
        self.assertEqual(self.remaining(), [False, True, False])

    def test_partly_covered_neighbor(self):
        self.scene[100:240, 250:313] = 220
        self.assertEqual(self.remaining(), [False, True, False])

    def test_no_photo_matches_keeps_artwork_only_mode(self):
        _, occupied = foreground_masks(self.scene, self.empty)
        points = self.points[:1]
        self.assertTrue(unresolved_features(self.scene.shape[:2], occupied, points, []).all())

    def test_unreliable_alignment_does_not_suppress_fallback(self):
        for reference in (None, np.full_like(self.empty, 230)):
            mask, occupied = foreground_masks(self.scene, reference)
            self.assertIsNone(mask)
            self.assertIsNone(occupied)
            self.assertTrue(unresolved_features(self.scene.shape[:2], occupied, self.points, self.known).all())
