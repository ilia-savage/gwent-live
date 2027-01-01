"""Generated texture, synthetic camera motion; live phone QA is still needed."""

import unittest

import cv2
import numpy as np

from backend.vision_server import track_mat


def textured_mat():
    rng = np.random.default_rng(71)
    texture = rng.integers(0, 90, (170, 120), dtype=np.uint8)
    mat = cv2.resize(texture, (480, 680), interpolation=cv2.INTER_CUBIC)
    return cv2.merge([mat, mat, mat + 95])


class MatTrackingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.reference = textured_mat()

    def frame(self, corners):
        source = np.float32([[0, 0], [479, 0], [479, 679], [0, 679]])
        matrix = cv2.getPerspectiveTransform(source, np.float32(corners))
        return cv2.warpPerspective(self.reference, matrix, (960, 960), borderValue=(75, 95, 115))

    def test_translation_rotation_scale_and_perspective(self):
        for corners in (
            [[210, 70], [720, 140], [650, 910], [130, 820]],
            [[400, 180], [850, 80], [930, 760], [350, 900]],
            [[120, 320], [530, 80], [890, 670], [480, 930]],
        ):
            with self.subTest(corners=corners):
                result = track_mat(self.reference, self.frame(corners))
                self.assertTrue(result["reliable"], result)
                self.assertEqual(result["state"], "found", result)
                actual = np.array([[p["x"] * 959, p["y"] * 959] for p in result["corners"]])
                self.assertLess(float(np.linalg.norm(actual - np.array(corners), axis=1).max()), 12)

    def test_cards_and_hand_do_not_become_tracking_anchors(self):
        corners = [[210, 70], [720, 140], [650, 910], [130, 820]]
        image = self.frame(corners)
        for y in (200, 470, 710):
            for x in (280, 450):
                cv2.rectangle(image, (x, y), (x + 75, y + 120), (25, 40, 30), -1)
        result = track_mat(self.reference, image)
        self.assertTrue(result["reliable"], result)
        self.assertEqual(result["state"], "found")

    def test_blank_scene_is_absent_but_red_blur_is_only_uncertain(self):
        self.assertEqual(track_mat(self.reference, np.full((800, 800, 3), 180, np.uint8))["state"], "absent")
        self.assertEqual(
            track_mat(self.reference, np.full((800, 800, 3), (35, 30, 140), np.uint8))["state"], "uncertain"
        )

    def test_partial_mat_is_located_without_requiring_whole_mat(self):
        result = track_mat(self.reference, self.frame([[-100, 20], [500, 60], [490, 900], [-120, 880]]))
        self.assertTrue(result["reliable"], result)
        self.assertEqual(result["state"], "found")
        self.assertGreater(result["visible"], 0.65)
        self.assertLess(result["visible"], 0.95)


if __name__ == "__main__":
    unittest.main()
