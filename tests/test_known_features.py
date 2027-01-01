import unittest

import numpy as np

from backend.vision_acceleration import KnownFeatureCache


class KnownFeatureTests(unittest.TestCase):
    def setUp(self):
        self.cache = KnownFeatureCache()
        self.points = np.float32([[10, 20], [50, 60]])
        self.desc = np.zeros((2, 128), np.float32)
        self.desc[1] = 100
        self.cache.remember(self.points, self.desc, {0: 100, 1: 200}, np.float32([10, 10]), {0})

    def test_verified_nearby_features_are_reused(self):
        result = self.cache.reuse(self.points, self.desc)
        self.assertEqual(result, {0: (100, 10.0)})

    def test_new_overlaid_card_and_large_movement_fall_back_to_full_search(self):
        changed = self.desc.copy()
        changed[0] = 5
        self.assertEqual(self.cache.reuse(self.points, changed), {})
        shifted = self.points.copy()
        shifted[0, 0] += 7
        self.assertEqual(self.cache.reuse(shifted, self.desc), {})

    def test_margin_shrinks_with_descriptor_changes_and_cannot_accumulate_drift(self):
        changed = self.desc.copy()
        changed[0, 0] = 6
        result = self.cache.reuse(self.points, changed)
        self.assertEqual(result, {0: (100, 4.0)})
        self.cache.remember(self.points, changed, {0: 100}, np.float32([4, 0]), {0})
        changed[0, 0] = 11
        self.assertEqual(self.cache.reuse(self.points, changed), {})

    def test_unverified_and_weak_matches_are_not_saved(self):
        self.cache.remember(self.points, self.desc, {0: 100, 1: 200}, np.float32([0.5, 10]), {0})
        self.assertEqual(self.cache.reuse(self.points, self.desc), {})


if __name__ == "__main__":
    unittest.main()
