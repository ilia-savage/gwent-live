"""Initial calibration must not depend on having captured a previous baseline."""

import unittest

import cv2
import numpy as np

from backend.mat_calibration import orient_mat


class InitialCalibrationTests(unittest.TestCase):
    def canonical(self):
        image = np.full((680, 480, 3), (30, 25, 130), np.uint8)
        for top in [0.04, 0.177, 0.329, 0.505, 0.657, 0.809]:
            cv2.rectangle(
                image, (80, round((top + 0.006) * 680)), (85, round((top + 0.131) * 680)), (235, 235, 245), -1
            )
        return image

    def test_four_orientations_in_landscape_and_oblique_perspective(self):
        target = np.float32([[180, 45], [830, 100], [920, 510], [50, 560]])
        base = np.float32([[0, 0], [479, 0], [479, 679], [0, 679]])
        for turns in range(4):
            matrix = cv2.getPerspectiveTransform(base, np.roll(target, turns, axis=0))
            frame = cv2.warpPerspective(self.canonical(), matrix, (960, 600))
            corners = [dict(x=float(x / 959), y=float(y / 599)) for x, y in target]
            result = orient_mat(frame, corners)
            self.assertTrue(result["reliable"], result)
            self.assertEqual(result["turns"], turns, result)
            self.assertEqual(result["markers"], 6)

    def test_blank_background_and_missing_markers_do_not_guess(self):
        corners = [dict(x=x, y=y) for x, y in [(0, 0), (1, 0), (1, 1), (0, 1)]]
        for image in [np.full((680, 480, 3), 200, np.uint8), np.full((680, 480, 3), (25, 30, 130), np.uint8)]:
            self.assertFalse(orient_mat(image, corners)["reliable"])
        image = self.canonical()
        image[300:] = [25, 30, 130]
        self.assertFalse(orient_mat(image, corners)["reliable"])
        image = np.full((680, 480, 3), (25, 30, 130), np.uint8)
        image[:, 80:85] = 240
        self.assertFalse(orient_mat(image, corners)["reliable"], "Continuous white edge is not six markers")

    def test_rejects_reversed_or_outside_corners(self):
        for points in [[(0, 0), (0, 1), (1, 1), (1, 0)], [(0, 0), (1.1, 0), (1, 1), (0, 1)]]:
            with self.assertRaises(ValueError):
                orient_mat(self.canonical(), [dict(x=x, y=y) for x, y in points])

    def retail_board(self):
        board = np.full((504, 680, 3), (38, 62, 102), np.uint8)
        cv2.rectangle(board, (143, 0), (537, 503), (43, 83, 135), -1)
        cv2.line(board, (143, 252), (537, 252), (115, 125, 130), 3)
        cv2.rectangle(board, (64, 197), (137, 305), (30, 52, 88), -1)
        for y in (216, 242, 261, 284):
            cv2.line(board, (551, y), (656, y), (14, 20, 36), 3)
        return board

    def test_retail_board_orients_to_shared_weather_on_the_left(self):
        base = np.float32([[0, 0], [679, 0], [679, 503], [0, 503]])
        target = np.float32([[158, 64], [493, 136], [571, 737], [82, 675]])
        for turns in range(4):
            with self.subTest(turns=turns):
                matrix = cv2.getPerspectiveTransform(base, np.roll(target, turns, axis=0))
                frame = cv2.warpPerspective(self.retail_board(), matrix, (640, 800))
                corners = [dict(x=float(x / 639), y=float(y / 799)) for x, y in target]
                result = orient_mat(frame, corners, "retail-2025")
                self.assertTrue(result["reliable"], result)
                self.assertEqual(result["turns"], turns, result)
                np.testing.assert_allclose(
                    [[p["x"], p["y"]] for p in result["corners"]],
                    np.roll(target, turns, axis=0) / [639, 799],
                    atol=1e-6,
                )

    def test_retail_board_requires_grid_and_unambiguous_side_ruler(self):
        corners = [dict(x=x, y=y) for x, y in [(0, 0), (1, 0), (1, 1), (0, 1)]]
        board = self.retail_board()
        board[:, :140] = cv2.flip(board[:, -140:], -1)
        decorative_board = self.retail_board()
        for y in (216, 242, 261, 284):
            cv2.line(decorative_board, (20, y), (118, y), (18, 31, 49), 3)
        ruler_without_grid = self.retail_board()
        ruler_without_grid[:, 140:540] = (38, 62, 102)
        for image in (board, decorative_board, ruler_without_grid, self.canonical()):
            with self.subTest(shape=image.shape):
                self.assertFalse(orient_mat(image, corners, "retail-2025")["reliable"])


if __name__ == "__main__":
    unittest.main()
