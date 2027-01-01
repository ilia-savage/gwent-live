import unittest

import cv2
import numpy as np

from backend.vision_acceleration import find_frame_repeat, find_repeat_copy, inside_card


class RepeatCopyTests(unittest.TestCase):
    def setUp(self):
        self.size = (96, 128)
        w, h = self.size
        texture = np.random.default_rng(7).integers(0, 256, (h, w), dtype=np.uint8)
        self.card = cv2.GaussianBlur(texture, (7, 7), 0)
        self.frame = np.full((360, 460), 65, np.uint8)
        origins = np.float32([[25, 66], [130, 69], [241, 75]])
        corners = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
        self.boxes = [corners + origin for origin in origins]
        for x, y in origins.astype(int):
            self.frame[y : y + h, x : x + w] = self.card
        self.src = np.float32([[34, 21], [35, 39], [37, 64], [39, 88], [55, 105]])
        self.dst = self.src + origins[2]
        self.dst[-1] += [70, 16]

    def recover(self, frame=None, source=None, points=None, occupied=None):
        return find_repeat_copy(
            self.frame if frame is None else frame,
            self.size,
            self.src if source is None else source,
            self.dst if points is None else points,
            self.boxes[:2],
            self.boxes[:2] if occupied is None else occupied,
        )

    def test_four_distinct_art_features_and_two_neighbors_recover_same_print(self):
        for upside_down in (False, True):
            with self.subTest(upside_down=upside_down):
                image, points, boxes = self.frame, self.dst, self.boxes
                if upside_down:
                    image = cv2.rotate(image, cv2.ROTATE_180)
                    edge = np.float32(image.shape[::-1]) - 1
                    points, boxes = edge - points, [edge - box for box in boxes]
                polygon, inliers = find_repeat_copy(image, self.size, self.src, points, boxes[:2], boxes[:2])
                np.testing.assert_allclose(polygon, boxes[2], atol=1.5)
                self.assertEqual(inliers.tolist(), [True, True, True, True, False])

    def test_different_art_repeated_features_and_an_existing_box_do_not_count(self):
        different = self.frame.copy()
        different[75:203, 241:337] = self.card[:, ::-1]
        self.assertIsNone(self.recover(frame=different))
        self.assertIsNone(self.recover(source=self.src[[0, 1, 1, 3]], points=self.dst[[0, 1, 1, 3]]))
        self.assertIsNone(self.recover(occupied=self.boxes))
        self.assertIsNone(
            find_repeat_copy(self.frame, self.size, self.src, self.dst, self.boxes[:1], self.boxes[:2])
        )

    def test_exposed_left_strip_distinguishes_overlapped_copies(self):
        image = np.full_like(self.frame, 65)
        w, h = self.size
        x, y = 110, 75
        shift = 31
        lower = self.boxes[0] - self.boxes[0][0] + [x, y]
        upper = np.float32(lower + [shift, -12])
        image[y : y + h, x : x + w] = self.card
        image[y - 12 : y + h - 12, x + shift : x + shift + w] = self.card
        source = np.float32([[12, 15], [24, 42], [15, 74], [22, 105]])
        points = source + [x, y]
        recovered, support = find_repeat_copy(image, self.size, source, np.float32(points), [upper], [upper])
        np.testing.assert_allclose(recovered, lower, atol=1.5)
        self.assertEqual(support.sum(), 4)
        image[y : y + h, x : x + shift] = self.card[:, 65:]
        self.assertIsNone(find_repeat_copy(image, self.size, source, np.float32(points), [upper], [upper]))

    def test_exposed_bottom_band_can_also_confirm_the_copy(self):
        image = np.full_like(self.frame, 65)
        w, h = self.size
        x, y = 110, 94
        lower = self.boxes[0] - self.boxes[0][0] + [x, y]
        upper = np.float32(lower + [5, -38])
        image[y : y + h, x : x + w] = self.card
        image[y - 38 : y + h - 38, x + 5 : x + 5 + w] = self.card
        source = np.float32([[15, 102], [32, 110], [58, 113], [78, 96]])
        polygon, _ = find_repeat_copy(
            image, self.size, source, source + [np.float32(x), np.float32(y)], [upper], [upper]
        )
        np.testing.assert_allclose(polygon, lower, atol=1.5)

    def test_camera_print_recovers_copy_without_catalog_matches(self):
        image = np.full_like(self.frame, 65)
        w, h = self.size
        first = np.float32([105, 80])
        second = first + [35, -8]
        lower = self.boxes[0] - self.boxes[0][0] + first
        upper = np.float32(lower + second - first)
        for x, y in [first.astype(int), second.astype(int)]:
            image[y : y + h, x : x + w] = self.card
        points = np.float32([[12, 15], [24, 42], [15, 74], [22, 105], [67, 26], [65, 49], [73, 68], [68, 95]])
        frame_points = np.float32(np.vstack([points + second, points[:4] + first]))
        features = np.eye(8, dtype=np.float32)
        descriptors = np.vstack([features, features[:4]])
        uncovered = ~inside_card(frame_points, upper)
        polygon, matches = find_frame_repeat(image, frame_points, descriptors, upper, [upper], uncovered)
        np.testing.assert_allclose(polygon, lower, atol=1.5)
        self.assertEqual(matches.tolist(), [8, 9, 10, 11])
        self.assertIsNone(
            find_frame_repeat(
                image,
                frame_points,
                descriptors,
                upper,
                [upper, np.float32(lower)],
                uncovered & ~inside_card(frame_points, lower),
            )
        )
        x, y = first.astype(int)
        image[y : y + h, x : x + 35] = self.card[:, ::-1][:, :35]
        self.assertIsNone(find_frame_repeat(image, frame_points, descriptors, upper, [upper], uncovered))
