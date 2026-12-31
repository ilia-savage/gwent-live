"""Conservative illustration fallback for rectified retail cards."""
import cv2
import numpy as np

from backend.vision_acceleration import inside_card


# Ignore the left-hand symbols, edge decoration and translated text panel.
SIZE = (84, 120)
ART = np.s_[10:78, 23:77]
MIN_POINTS = 5


def unresolved_features(shape, occupied, points, found):
    """Keep evidence beside known cards, including in a partially matched row."""
    if occupied is None or not found:
        # No reliable baseline, or nothing accounted for yet. SIFT has already
        # restricted the points to foreground wherever a valid mask exists.
        return np.ones(len(points), dtype=bool)

    scale = np.array(occupied.shape[::-1]) / shape[::-1]
    covered = np.zeros_like(occupied)
    for hit in found:
        polygon = np.rint(hit['_polygon'] * scale).astype(np.int32)
        cv2.fillConvexPoly(covered, polygon, 255)

    # Allow a small projection error and discard narrow slivers along the
    # outline. Do this before expanding the remaining regions for SIFT.
    kernel = np.ones((7, 7), np.uint8)
    remaining = cv2.subtract(occupied, cv2.dilate(covered, kernel))
    core = cv2.erode(remaining, kernel)
    if not cv2.countNonZero(core):
        return np.zeros(len(points), dtype=bool)
    # Restore the three eroded pixels and leave ten pixels of context.
    search = cv2.dilate(core, np.ones((27, 27), np.uint8))
    x, y = (points * scale).astype(np.int32).T
    return search[y, x] != 0


def thumbnail(gray):
    return cv2.resize(gray, SIZE, interpolation=cv2.INTER_AREA)[ART].copy()


def overlaps(a, b):
    shared = cv2.intersectConvexConvex(a, b)[0]
    return shared > .35 * min(cv2.contourArea(a), cv2.contourArea(b))


def _fit(gray, ref, src, dst):
    # A similarity transform needs less support than a homography and cannot
    # stretch a small feature cluster across neighbouring cards.
    matrix, mask = cv2.estimateAffinePartial2D(src, dst, ransacReprojThreshold=2.5, maxIters=300)
    if matrix is None or not np.isfinite(matrix).all():
        return
    keep = mask.ravel().astype(bool)
    support = src[keep]
    if len(support) < MIN_POINTS:
        return
    w, h = ref['size']
    # SIFT can report multiple orientations at one physical location.
    cells = np.floor(support / (w, h) * 12)
    if len(np.unique(cells, axis=0)) < MIN_POINTS:
        return
    if cv2.contourArea(cv2.convexHull(support)) < .035 * w * h:
        return
    corners = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    polygon = cv2.transform(corners[None], matrix)[0]
    height, width = gray.shape
    if not 500 < cv2.contourArea(polygon) < width * height * .18:
        return
    if (polygon < -8).any() or (polygon > (width + 8, height + 8)).any():
        return

    # Verify actual pixels independently of the keypoint count. Compare only
    # the illustration and allow changes in brightness and contrast.
    transform = matrix.copy()
    transform[:, :2] *= np.array([w, h]) / SIZE
    face = cv2.warpAffine(gray, transform, SIZE, flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP)
    if face[ART].std() < 10 or ref['illustration'].std() < 10:
        return
    score = cv2.matchTemplate(face[ART], ref['illustration'], cv2.TM_CCOEFF_NORMED)[0, 0]
    if score >= .70:
        return polygon, keep, float(score)


def illustration_hits(gray, refs, owners, points, matched, found):
    # Keep different photos of a card separate: their crops need not align.
    groups = {}
    for query, train in matched:
        index, feature = owners[train]
        ref = refs[index]
        if 'illustration' not in ref:
            continue
        x, y = ref['points'][feature]
        w, h = ref['size']
        if .28*w < x < .91*w and .09*h < y < .65*h:
            groups.setdefault(index, []).append((feature, query))

    candidates = []
    for index, pairs in groups.items():
        if len(pairs) < MIN_POINTS:
            continue
        ref = refs[index]
        features, queries = np.int32(pairs).T
        result = _fit(gray, ref, ref['points'][features], points[queries])
        if result is None:
            continue
        polygon, keep, score = result
        if not any(overlaps(polygon, hit['_polygon']) for hit in found):
            candidates.append((ref, polygon, queries[keep], score))

    accepted = []
    for ref, polygon, queries, score in sorted(candidates, key=lambda item: -item[3]):
        if any(overlaps(polygon, other) for other in accepted):
            continue
        if any(other['id'] != ref['id'] and overlaps(polygon, area)
               for other, area, _, _ in candidates):
            continue
        accepted.append(polygon)
        yield ref, polygon, queries, score


class RetailIllustrations:
    """Version 1 crops cover x=27..92%, y=8..65% of each physical card."""

    def __init__(self, photos, cards):
        enabled = {c['id'] for c in cards if c.get('recognitionEnabled', True)}
        # These share artwork. Only the normal printed-strength check can distinguish them.
        enabled.difference_update(('fiend-monsters', 'bovine-defense-force-neutral'))
        self.photos = [(key, blob) for key, blob in photos if key in enabled]
        self.count = len(self.photos)
        self.matcher = None

    def prepare(self):
        # The index worker is the only writer. Publish the matcher last so
        # normal scans can continue while these descriptors are built.
        if self.matcher is not None or not self.count:
            return
        detector = cv2.SIFT_create(nfeatures=300, contrastThreshold=.025)
        refs, owners, descriptors = [], [], []
        for key, blob in self.photos:
            image = cv2.imdecode(np.frombuffer(blob, np.uint8), cv2.IMREAD_GRAYSCALE)
            h, w = image.shape
            width = round(420 * .57 * w / (.65 * h))
            if not 210 <= width <= 430:
                continue
            positions = []
            for height in (240, 120):
                crop = cv2.resize(image, (round(height*w/h), height), interpolation=cv2.INTER_AREA)
                keys, features = detector.detectAndCompute(crop, None)
                if features is None:
                    continue
                positions.extend(((.27 + .65*k.pt[0]/crop.shape[1])*width,
                                  (.08 + .57*k.pt[1]/height)*420) for k in keys)
                descriptors.append(features)
            owners.extend((len(refs), i) for i in range(len(positions)))
            refs.append({'id':key, 'size':(width,420), 'points':np.float32(positions),
                         'illustration':cv2.resize(image, (54,68), interpolation=cv2.INTER_AREA)})
        matcher = cv2.FlannBasedMatcher(dict(algorithm=1, trees=4), dict(checks=48))
        if descriptors:
            matcher.add([np.vstack(descriptors)])
            matcher.train()
        self.refs, self.owners = refs, owners
        self.photos = []
        self.matcher = matcher

    def search(self, gray, points, desc, found, card_ids, free):
        if self.matcher is None or len(self.owners) < 8:
            return []
        queries = np.flatnonzero(free)
        for hit in found:
            queries = queries[~inside_card(points[queries], hit['_polygon'])]
            if len(queries) < MIN_POINTS:
                return []
        matched = []
        for neighbours in self.matcher.knnMatch(desc[queries], k=8):
            first = neighbours[0]
            index = self.owners[first.trainIdx][0]
            card = self.refs[index]['id']
            if first.distance >= 300 or (card_ids is not None and card not in card_ids):
                continue
            rival = next((m for m in neighbours[1:] if self.refs[self.owners[m.trainIdx][0]]['id'] != card), None)
            if (rival and first.distance < .77 * rival.distance) or (not rival and first.distance < 135):
                matched.append((queries[first.queryIdx], first.trainIdx))
        return illustration_hits(gray, self.refs, self.owners, points, matched, found)
