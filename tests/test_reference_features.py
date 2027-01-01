"""Reference preparation must reuse unchanged image features on restart."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, main, mock

import cv2
import numpy as np

from backend.reference_features import ReferenceFeatures
from backend.vision_server import CARDS, Recognizer


class ReferenceFeatureTests(TestCase):
    def test_restart_reuses_reference_features(self):
        card = next(c for c in CARDS if c.get("type") == "unit")
        with TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "media").mkdir()
            entries = []
            for i in range(3):
                image = np.random.default_rng(i).integers(0, 256, (420, 250), dtype=np.uint8)
                cv2.imwrite(str(root / f"media/{i}.png"), image)
                entries.append({"cardId": card["id"], "image": f"media/{i}.png"})
            calls = []
            create = cv2.SIFT_create

            class Detector:
                def __init__(self, *a, **kw):
                    self.actual = create(*a, **kw)

                def detectAndCompute(self, *a):
                    calls.append(1)
                    return self.actual.detectAndCompute(*a)

            with (
                mock.patch("backend.vision_server.recognition_backs", return_value=[]),
                mock.patch("backend.vision_server.cv2.SIFT_create", side_effect=Detector),
                mock.patch.dict("os.environ", {"GWENT_MATCHER": "cpu"}),
            ):
                cold = Recognizer([dict(card, images=[])], entries, root, profile="en")
                self.assertGreater(len(calls), 0)
                calls.clear()
                warm = Recognizer([dict(card, images=[])], entries, root, profile="en")
            self.assertEqual(len(cold.refs), 3)
            self.assertEqual(len(warm.refs), 3)
            self.assertEqual(len(calls), 0, "Unchanged reference images are processed again on restart")
            for a, b in zip(cold.refs, warm.refs):
                np.testing.assert_array_equal(a["points"], b["points"])
            expected = np.float32(
                [
                    cold.refs[ref]["points"][key]
                    / np.array(cold.refs[ref]["size"])
                    * np.array(cold.refs[cold.groups[ref]]["size"])
                    for ref, key in cold.owners
                ]
            )
            np.testing.assert_array_equal(cold.source_points, expected)
            np.testing.assert_array_equal(cold.source_points, warm.source_points)
            np.testing.assert_array_equal(
                cold.matcher.getTrainDescriptors()[0], warm.matcher.getTrainDescriptors()[0]
            )


class CacheInvalidationTests(TestCase):
    def test_image_configuration_and_version_changes_invalidate_without_card_identity(self):
        with TemporaryDirectory() as temp:
            cache = ReferenceFeatures(temp)
            pixels = np.uint8([1, 2, 3])
            calls = []

            def compute():
                calls.append(1)
                return np.float32([[3, 4]]), np.full((1, 128), 7, np.float32)

            cache.features(pixels, True, compute)
            cache.features(pixels.copy(), True, compute)
            self.assertEqual(len(calls), 1)
            cache.features(np.uint8([4, 2, 3]), True, compute)
            self.assertEqual(len(calls), 2)
            cache.features(pixels, False, compute)
            self.assertEqual(len(calls), 3)
            with mock.patch("backend.reference_features.SCHEMA", "future-settings"):
                cache.features(pixels, True, compute)
            self.assertEqual(len(calls), 4)

    def test_corrupt_missing_and_read_only_cache_fall_back_and_empty_features_are_cached(self):
        with TemporaryDirectory() as temp:
            pixels = np.uint8([9, 8])
            calls = []
            cache = ReferenceFeatures(temp)

            def compute():
                calls.append(1)
                return np.empty((0, 2), np.float32), np.empty((0, 128), np.float32)

            cache.features(pixels, True, compute)
            cache.features(pixels, True, compute)
            self.assertEqual(len(calls), 1)
            path = next(cache.directory.glob("*.npz"))
            path.write_bytes(b"broken archive")
            cache.features(pixels, True, compute)
            self.assertEqual(len(calls), 2)
            with mock.patch("backend.reference_features.os.replace", side_effect=PermissionError):
                cache.features(np.uint8([7]), True, compute)
            self.assertEqual(len(calls), 3)
            self.assertEqual(len(list(cache.directory.glob("*.npz"))), 1)

    def test_fractional_and_large_descriptors_stay_exact(self):
        with TemporaryDirectory() as temp:
            cache = ReferenceFeatures(temp)
            points = np.float32([[1, 2], [3, 4]])
            features = np.full((2, 128), 1.125, np.float32)
            features[0, 0] = 300
            cache.features(np.uint8([6]), True, lambda: (points, features))
            _, restored = cache.features(np.uint8([6]), True, lambda: self.fail("Cache miss"))
            np.testing.assert_array_equal(restored, features)

    def test_profile_and_card_changes_keep_identity_out_of_cached_features(self):
        card, other = [c for c in CARDS if c.get("type") == "unit"][:2]
        with TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "media").mkdir()
            cv2.imwrite(
                str(root / "media/photo.png"),
                np.random.default_rng(10).integers(0, 256, (420, 250), dtype=np.uint8),
            )
            with (
                mock.patch("backend.vision_server.recognition_backs", return_value=[]),
                mock.patch.dict("os.environ", {"GWENT_MATCHER": "cpu"}),
            ):
                one = Recognizer(
                    [dict(card, images=[])],
                    [{"cardId": card["id"], "image": "media/photo.png"}],
                    root,
                    profile="en",
                )
                two = Recognizer(
                    [dict(other, images=[])],
                    [{"cardId": other["id"], "image": "media/photo.png"}],
                    root,
                    profile="ru",
                )
            self.assertEqual(two.refs[0]["id"], other["id"])
            self.assertEqual(two.reference_feature_stats, {"hits": 1, "misses": 0})
            np.testing.assert_array_equal(one.refs[0]["points"], two.refs[0]["points"])


if __name__ == "__main__":
    main()
