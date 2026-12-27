"""Match faction emblems in the two calibrated leader slots."""
import math

import cv2
import numpy as np


FACE_W, FACE_H = 56, 78
SEARCH_W, SEARCH_H = 92, 106


class LeaderBackTemplates:
    def __init__(self):
        self.templates = {}

    def add(self, card_id, faction, image):
        face = cv2.resize(image, (FACE_W, FACE_H), interpolation=cv2.INTER_AREA)
        variants = self.templates.setdefault((card_id, faction), [])
        corners = np.float32([(0, 0), (FACE_W, 0), (FACE_W, FACE_H), (0, FACE_H)])
        for side in (face, cv2.rotate(face, cv2.ROTATE_180)):
            for angle in (-12, -6, 0, 6, 12):
                for scale in (.75, .85, .95, 1.05, 1.15):
                    matrix = cv2.getRotationMatrix2D((FACE_W / 2, FACE_H / 2), angle, scale)
                    warped = cv2.warpAffine(side, matrix, (FACE_W, FACE_H))
                    patch = warped[17:61, 9:47]
                    if patch.std() >= 12:
                        outline = cv2.transform(corners[None, :, :], matrix)[0] - [9, 17]
                        variants.append((patch, patch[11:33, 7:31], outline))

    def scan(self, image, zones, found):
        if not self.templates or not isinstance(zones, list) or len(zones) > 2:
            return []
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        height, width = gray.shape
        backs = []
        for box in zones:
            if not isinstance(box, list) or len(box) != 4 or any(
                type(v) not in (int, float) or not math.isfinite(v) for v in box
            ):
                continue
            x, y, w, h = box
            if not (0 <= x < x+w <= 1.001 and 0 <= y < y+h <= 1.001
                    and 24 <= w*width and 36 <= h*height and .4 <= w*width/(h*height) <= 1.1):
                continue
            if any(x <= np.mean(hit['polygon'], axis=0)[0] <= x+w and
                   y <= np.mean(hit['polygon'], axis=0)[1] <= y+h for hit in found):
                continue
            sx, sy = w / FACE_W, h / FACE_H
            ox, oy = x - (SEARCH_W - FACE_W)*sx/2, y - (SEARCH_H - FACE_H)*sy/2
            transform = np.float32([[sx*width, 0, ox*width], [0, sy*height, oy*height]])
            room = cv2.warpAffine(gray, transform, (SEARCH_W, SEARCH_H),
                                  flags=cv2.WARP_INVERSE_MAP | cv2.INTER_LINEAR)
            hits = []
            for (card_id, faction), variants in self.templates.items():
                best = 0
                for patch, symbol, outline in variants:
                    _, pattern, _, (px, py) = cv2.minMaxLoc(cv2.matchTemplate(room, patch, cv2.TM_CCOEFF_NORMED))
                    if pattern < .66:
                        continue
                    sample = room[py+11:py+33, px+7:px+31]
                    emblem = float(cv2.matchTemplate(sample, symbol, cv2.TM_CCOEFF_NORMED)[0, 0])
                    score = .4*pattern + .6*emblem
                    if emblem < .65 or score <= best:
                        continue
                    polygon = (outline + [px, py])*[sx, sy] + [ox, oy]
                    center_x, center_y = polygon.mean(axis=0)
                    if x <= center_x <= x+w and y <= center_y <= y+h:
                        best = score
                        candidate = {'cardId':card_id, 'kind':'leader-back', 'faction':faction,
                                     'polygon':polygon.tolist(), 'confidence':round(score, 3),
                                     'method':'template', 'inliers':0}
                if best:
                    hits.append(candidate)
            hits.sort(key=lambda hit:hit['confidence'], reverse=True)
            if hits and hits[0]['confidence'] >= .72 and (
                len(hits) == 1 or hits[0]['confidence']-hits[1]['confidence'] >= .045
            ):
                backs.append(hits[0])
        return backs
