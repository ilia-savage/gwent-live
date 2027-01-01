import unittest

import numpy as np

from backend.vision_acceleration import DescriptorCache


class DescriptorCacheTests(unittest.TestCase):
    def test_exact_hits_misses_duplicates_and_negative_results(self):
        calls = []

        def compute(q):
            calls.append(q.copy())
            return [(i, int(row[0])) for i, row in enumerate(q) if row[0] >= 0]

        cache = DescriptorCache()
        a = np.float32([[1, 2], [-1, 3], [1, 2], [4, 5]])
        expected = [(0, 1), (2, 1), (3, 4)]
        self.assertEqual(cache.match(a, compute), expected)
        self.assertEqual(len(calls[0]), 3)
        self.assertEqual(cache.match(a, compute), expected)
        self.assertEqual(len(calls), 1)
        self.assertEqual(cache.hits, 4)
        changed = a.copy()
        changed[0, 1] += 0.001
        self.assertEqual(cache.match(changed, compute), expected)
        self.assertEqual(len(calls[-1]), 1)

    def test_eviction_and_new_index_never_reuse_stale_reference_ids(self):
        c = DescriptorCache(2)
        a = np.float32([[1], [2], [3]])
        self.assertEqual(
            c.match(a, lambda q: [(i, int(x[0])) for i, x in enumerate(q)]), [(0, 1), (1, 2), (2, 3)]
        )
        self.assertEqual(len(c.entries), 2)
        new = DescriptorCache()
        self.assertEqual(
            new.match(a, lambda q: [(i, 99) for i in range(len(q))]), [(0, 99), (1, 99), (2, 99)]
        )
