import os
import unittest

import cv2
import numpy as np

from backend.vision_acceleration import CudaMatcher, DescriptorCache
from backend.vision_server import CARDS, FACTIONS, Recognizer, recognition_scope


class ScopeTests(unittest.TestCase):
    cards = [
        {"id": "north-leader", "name": "Northern leader", "type": "leader", "faction": "Northern Realms"},
        {"id": "nilf-leader", "name": "Nilf leader", "type": "leader", "faction": "Nilfgaard"},
        {"id": "north", "type": "unit", "faction": "Northern Realms"},
        {"id": "spy", "type": "unit", "faction": "Nilfgaard"},
        {"id": "monster", "type": "unit", "faction": "Monsters"},
        {"id": "neutral", "type": "unit", "faction": "Neutral"},
        {"id": "custom", "type": "unit", "faction": "My faction"},
        {"id": "weather", "type": "weather", "faction": "Special"},
    ]

    def state(self):
        return {"players": {"top": {"leader": "Northern leader"}, "bottom": {"leader": "Nilf leader"}}}

    def test_both_leaders_share_pool_with_neutrals_specials_and_spies(self):
        scope = recognition_scope(self.cards, self.state())
        self.assertEqual(scope["cardIds"], {c["id"] for c in self.cards} - {"monster"})
        self.assertEqual(scope["factions"], ["Nilfgaard", "Northern Realms"])

    def test_unknown_or_missing_leader_keeps_full_search(self):
        self.assertIsNone(recognition_scope(self.cards, None))
        state = self.state()
        state["players"]["top"]["leader"] = ""
        self.assertIsNone(recognition_scope(self.cards, state))

    def test_every_printed_weather_identity_remains_available_for_every_faction_pair(self):
        weather = {card["id"] for card in CARDS if card.get("type") == "weather"}
        self.assertEqual(len(weather), 5)
        for top in FACTIONS:
            for bottom in FACTIONS:
                with self.subTest(top=top, bottom=bottom):
                    state = {"players": {"top": {"faction": top}, "bottom": {"faction": bottom}}}
                    self.assertTrue(weather <= recognition_scope(CARDS, state)["cardIds"])

    def test_manual_faction_override_and_same_faction_for_both_players(self):
        state = self.state()
        state["players"]["top"]["faction"] = "Nilfgaard"
        scope = recognition_scope(self.cards, state)
        self.assertEqual(scope["factions"], ["Nilfgaard"])
        self.assertNotIn("north", scope["cardIds"])
        self.assertIn("north-leader", scope["cardIds"])

    def test_known_cards_and_transformed_forms_remain_after_leader_change(self):
        state = self.state()
        state["cards"] = [{"registryId": "monster", "formRegistryId": "transformed"}]
        scope = recognition_scope(self.cards, state)
        self.assertIn("monster", scope["cardIds"])
        self.assertIn("transformed", scope["cardIds"])

    def test_pinned_leader_and_pinned_faction(self):
        state = self.state()
        state["players"]["top"]["leader"] = "Francesca"
        state["matchCatalog"] = [
            {"id": "pinned-francesca", "type": "leader", "name": "Francesca", "faction": "Scoia’tael"},
            self.cards[1],
        ]
        self.assertIn("Scoia’tael", recognition_scope(self.cards, state)["factions"])

    def test_gpu_scope_changes_reset_ratio_cache_and_preserve_global_indices(self):
        gpu = CudaMatcher.__new__(CudaMatcher)
        gpu.cp = np
        gpu.train = np.arange(32, dtype=np.float32).reshape(8, 4)
        gpu.groups = np.repeat([7, 11], 4).astype(np.int32)
        gpu.host_groups = gpu.groups
        gpu.norm = (gpu.train**2).sum(axis=1)
        gpu.scope_key = None
        gpu.cache = DescriptorCache()
        gpu.set_scope({11})
        self.assertEqual(gpu.active_indices.tolist(), [4, 5, 6, 7])
        np.testing.assert_equal(gpu.active_train, gpu.train[4:])
        cache = gpu.cache
        gpu.set_scope({11})
        self.assertIs(gpu.cache, cache)
        gpu.set_scope(None)
        self.assertIsNone(gpu.active_indices)
        self.assertIs(gpu.active_train, gpu.train)
        self.assertIsNot(gpu.cache, cache)

    def test_cpu_subset_results_use_original_reference_indices(self):
        rec = Recognizer.__new__(Recognizer)
        rec.cpu_scope = None
        train = np.random.default_rng(15).integers(0, 100, (512, 128)).astype(np.float32)
        rec.owner_groups = np.arange(512, dtype=np.int32) // 8
        rec.matcher = cv2.FlannBasedMatcher(dict(algorithm=1, trees=4), dict(checks=48))
        rec.matcher.add([train])
        rec.matcher.train()
        q = train[[3, 98, 401]]
        self.assertEqual(rec.cpu_matches(q, {0, 12}), [(0, 3), (1, 98)])
        self.assertEqual(rec.cpu_matches(q), [(0, 3), (1, 98), (2, 401)])


@unittest.skipUnless(os.environ.get("GWENT_TEST_CUDA"), "CUDA integration runs on the Linux GPU host")
class CudaScopeTests(unittest.TestCase):
    def test_descriptor_radius_preserves_identity_under_bounded_noise(self):
        train = np.random.default_rng(15).integers(0, 100, (512, 128)).astype(np.float32)
        owners = np.arange(512, dtype=np.int32) // 8
        gpu = CudaMatcher(train, owners)
        q = train[[3, 98, 401]].copy()
        matches = gpu.match(q)
        radii = gpu.radii_for(q, matches)
        self.assertTrue((radii > 0).all())
        changed = q.copy()
        changed[:, 0] += radii * 0.5
        changed_matches = gpu._match(changed)
        self.assertEqual(len(changed_matches), len(q))
        for query, index in changed_matches:
            self.assertEqual(owners[index], owners[matches[query][1]])
        gpu.set_scope({0, 12})
        self.assertEqual(gpu.radii_for(q, matches).tolist(), [0, 0, 0])

    def test_real_cuda_subset_and_cache_switching(self):
        train = np.random.default_rng(15).integers(0, 100, (512, 128)).astype(np.float32)
        gpu = CudaMatcher(train, np.arange(512, dtype=np.int32) // 8)
        q = train[[3, 98, 401]]
        self.assertEqual(gpu.match(q), [(0, 3), (1, 98), (2, 401)])
        gpu.set_scope({0, 12})
        self.assertEqual(gpu.match(q), [(0, 3), (1, 98)])
        self.assertEqual(gpu.match(q), [(0, 3), (1, 98)])
        self.assertEqual(gpu.cache.hits, 3)
        gpu.set_scope(None)
        self.assertEqual(gpu.match(q), [(0, 3), (1, 98), (2, 401)])


if __name__ == "__main__":
    unittest.main()
