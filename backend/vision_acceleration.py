"""Bounded in-memory acceleration; CPU fallback never requires a GPU."""
from collections import OrderedDict
import hashlib
import time
import cv2
import numpy as np


def foreground_mask(image, reference):
    return foreground_masks(image, reference)[0]


def foreground_masks(image, reference):
    """Return the padded SIFT mask and the actual changed pixels at preview scale."""
    if reference is None:
        return None, None
    size = (min(480, image.shape[1]), min(680, image.shape[0]))
    scene = cv2.GaussianBlur(cv2.resize(image, size), (5, 5), 0).astype(np.int16)
    empty = cv2.GaussianBlur(cv2.resize(reference, size), (5, 5), 0).astype(np.int16)
    exposure = np.clip(np.median(scene - empty, axis=(0, 1)), -25, 25)
    # A few pixels of residual warp are normal after camera/table movement.
    # Comparing just the same pixel turns the cloth's dense print into thousands
    # of foreground features. Allow the reference's local colour range instead;
    # this changes neither the input image nor card matching/geometry thresholds.
    tolerance=np.ones((7,7),np.uint8)
    low=cv2.erode(empty,tolerance)
    high=cv2.dilate(empty,tolerance)
    corrected=scene-exposure
    difference=np.max(np.maximum(np.maximum(corrected-high,low-corrected),0),axis=2)
    mask = (difference > 28).astype(np.uint8) * 255
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    occupied = mask
    mask = cv2.dilate(occupied, np.ones((17, 17), np.uint8))
    # Misalignment/strong lighting must fall back to full-image recognition,
    # not silently discard cards. Dilate includes edges of partly covered cards.
    if np.count_nonzero(mask) / mask.size > .82:
        return None, None
    return cv2.resize(mask, image.shape[1::-1], interpolation=cv2.INTER_NEAREST), occupied


def feature_bounds(mask, start, end, width):
    """Keep the SIFT pyramid phase stable under tiny foreground-mask changes."""
    if mask is None:
        return 0, width, start, end
    ys, xs = np.nonzero(mask[start:end])
    if not len(xs):
        return None
    return (max(0, (int(xs.min())-24)//32*32),
            min(width, (int(xs.max())+25+31)//32*32),
            max(start, (int(ys.min())+start-24)//32*32),
            min(end, (int(ys.max())+start+25+31)//32*32))


def find_repeat_copy(gray, size, source, points, neighbors, occupied):
    """Verify a copy from its own features and pixels outside other cards."""
    if not neighbors or not 4 <= len(points) <= 64:
        return None
    matrix, mask = cv2.estimateAffinePartial2D(source, points, method=cv2.RANSAC,
                                               ransacReprojThreshold=3.0, maxIters=200)
    if matrix is None:
        return None
    inliers = mask.ravel().astype(bool)
    support = np.unique(source[inliers], axis=0)
    w, h = size
    art = support[(support[:,0] > .28*w) & (support[:,1] > .12*h) & (support[:,1] < .82*h)]
    if len(support) < 4:
        return None
    corners = np.float32([[0,0],[w,0],[w,h],[0,h]])
    polygon = cv2.transform(corners[None], matrix)[0]
    if not np.isfinite(polygon).all() or (polygon < 0).any() or (polygon > np.array(gray.shape[::-1])-1).any():
        return None
    area = cv2.contourArea(polygon)
    if area < 260 or area > gray.size*.18:
        return None
    overlaps = [cv2.intersectConvexConvex(polygon, box)[0]/area for box in occupied]
    if any(share > .82 for share in overlaps):
        return None
    center = polygon.mean(axis=0)
    nearby = []
    for box in neighbors:
        distance = abs(box.mean(axis=0)-center)
        width, height = np.ptp(box, axis=0)
        if distance[0] <= 2.5*width and distance[1] <= .35*height and .72 < area/cv2.contourArea(box) < 1.4:
            nearby.append((float(distance.sum()), box))
    if not nearby:
        return None
    target = np.float32([[0,0],[95,0],[95,127],[0,127]])
    crop = np.s_[10:117,9:86]
    def rectified(box):
        return cv2.warpPerspective(gray, cv2.getPerspectiveTransform(box, target), (96,128))[crop]

    def similar(a, b, threshold):
        return a.std() > 8 and b.std() > 8 and cv2.matchTemplate(a,b,cv2.TM_CCOEFF_NORMED)[0,0] >= threshold

    patch = rectified(polygon)
    if any(share > .15 for share in overlaps):
        # Features under another detection belong to that card. Verify the
        # exposed strip (in card coordinates) against a nearby identical print.
        spread = np.ptp(support, axis=0)/[w,h]
        if spread.min() < .07 or spread.max() < .34:
            return None
        transform = cv2.getPerspectiveTransform(polygon, target)
        visible = np.ones((128,96), np.uint8)
        for share, box in zip(overlaps, occupied):
            if share > 0:
                projected = cv2.perspectiveTransform(box[None], transform)[0]
                if np.isfinite(projected).all():
                    cv2.fillConvexPoly(visible, np.int32(np.clip(projected, -4096, 4096).round()), 0)
        mask = cv2.erode(visible, np.ones((5,5), np.uint8))[crop].astype(bool)
        if mask.mean() < .16:
            return None
        # Split along the visible strip, horizontally for exposed top/bottom
        # bands and vertically for exposed side bands.
        axis = max((0,1), key=lambda axis: min(part.mean() for part in np.array_split(mask,2,axis=axis)))
        sections = np.array_split(mask,2,axis=axis)
        if min(part.mean() for part in sections) < .12:
            return None
        patch_sections = np.array_split(patch,2,axis=axis)
        for _, box in sorted(nearby, key=lambda item:item[0])[:2]:
            sample = rectified(box)
            if similar(patch[mask], sample[mask], .86) and all(
                    similar(a[part],b[part],.70) for a,b,part in
                    zip(patch_sections,np.array_split(sample,2,axis=axis),sections)):
                return polygon, inliers
        return None
    if len(nearby) < 2 or len(art) < 4 or np.linalg.norm(np.ptp(art, axis=0)/[w,h]) < .33:
        return None
    for _, box in sorted(nearby, key=lambda item:item[0])[:2]:
        sample = rectified(box)
        # Verify the illustration and the name band as well as the full card.
        if not (similar(patch, sample, .80) and similar(patch[12:84,16:], sample[12:84,16:], .70)
                and similar(patch[85:,16:], sample[85:,16:], .35)):
            return None
    return polygon, inliers


def inside_card(points, polygon):
    edges = np.roll(polygon,-1,axis=0)-polygon
    delta = points[:,None,:]-polygon
    cross = edges[:,0]*delta[:,:,1]-edges[:,1]*delta[:,:,0]
    return (cross >= 0).all(axis=1) | (cross <= 0).all(axis=1)


def find_frame_repeat(gray, points, descriptors, anchor, occupied, uncovered):
    """Look for an exposed copy using the print already identified in this frame."""
    low, high = anchor.min(axis=0), anchor.max(axis=0)
    padding = (high-low)*[.75,.40]
    nearby = np.flatnonzero(((points >= low-padding) & (points <= high+padding)).all(axis=1))
    if len(nearby) < 10:
        return None
    known = nearby[inside_card(points[nearby],anchor)]
    free = nearby[uncovered[nearby]]
    if len(known) < 8 or len(free) < 4:
        return None
    # Both descriptor sets come from the same camera and current lighting.
    # Cap the local work on crowded frames.
    known,free = known[:192],free[:384]
    matches = cv2.BFMatcher(cv2.NORM_L2).knnMatch(descriptors[free],descriptors[known],k=2)
    pairs = [best for best,other in matches if best.distance < .78*other.distance]
    if not 4 <= len(pairs) <= 64:
        return None
    edges = np.linalg.norm(np.roll(anchor,-1,axis=0)-anchor,axis=1)
    width,height = np.maximum(1, np.rint((edges[:2]+edges[2:])/2)).astype(int)
    corners = np.float32([[0,0],[width,0],[width,height],[0,height]])
    rectification = cv2.getPerspectiveTransform(anchor,corners)
    source = points[known[[p.trainIdx for p in pairs]]]
    source = cv2.perspectiveTransform(source[None],rectification)[0]
    query_ids = free[[p.queryIdx for p in pairs]]
    result = find_repeat_copy(gray,(width,height),source,points[query_ids],[anchor],occupied)
    if result is not None:
        polygon,inliers = result
        return polygon,query_ids[inliers]
    return None


class DescriptorCache:
    """Exact descriptor -> immutable reference-index result; no score guessing.

    Geometry is still recalculated using current frame positions. Unmatched
    descriptors are cached too; a new reference index gets its own empty cache.
    """
    def __init__(self,capacity=16000):
        self.capacity=capacity
        self.entries=OrderedDict()
        self.hits=0
        self.queries=0

    def match(self,queries,compute):
        result=np.full(len(queries),-1,np.int32)
        pending=OrderedDict()
        for i,row in enumerate(queries):
            key=row.tobytes()
            if key in self.entries:
                result[i]=self.entries[key]
                self.entries.move_to_end(key)
            else:pending.setdefault(key,[]).append(i)
        self.queries=len(pending)
        self.hits=len(queries)-self.queries
        if pending:
            unique=np.ascontiguousarray([queries[indices[0]] for indices in pending.values()],dtype=np.float32)
            found=dict(compute(unique))
            for j,(key,indices) in enumerate(pending.items()):
                index=found.get(j,-1)
                self.entries[key]=index
                result[indices]=index
            while len(self.entries)>self.capacity:self.entries.popitem(last=False)
        return [(i,int(index)) for i,index in enumerate(result) if index>=0]


class KnownFeatureCache:
    """Reuse only previously verified correspondences within a certified L2 ball.

    Spatial neighbours are proposals, never evidence by themselves. Descriptor
    distance must fit the margin to every other card from the exact GPU search.
    Unproved points, including an overlaid new card, go through normal search.
    """
    def __init__(self):
        self.matcher=None
        self.scope=None
        self.last_full=0.
        self.steps=0

    def reuse(self,points,descriptors):
        if self.matcher is None:return {}
        k=min(4,len(self.descriptors))
        neighbours=self.matcher.knnMatch(np.ascontiguousarray(points,dtype=np.float32),k=k)
        indices=np.int32([[m.trainIdx for m in row] for row in neighbours])
        distances=np.float32([[m.distance for m in row] for row in neighbours])
        delta=descriptors[:,None,:]-self.descriptors[indices]
        squared=np.einsum('nki,nki->nk',delta,delta)
        valid=(distances<=6)&(self.radii[indices]>0)&(squared<self.radii[indices]**2)
        costs=np.where(valid,squared,np.inf)
        best=costs.argmin(axis=1)
        result={}
        for q in np.flatnonzero(np.isfinite(costs.min(axis=1))):
            old=indices[q,best[q]]
            result[int(q)]=(int(self.train_indices[old]),float(self.radii[old]-np.sqrt(squared[q,best[q]])))
        return result

    def remember(self,points,descriptors,matched,radii,verified):
        indices=np.int32([q for q in matched if q in verified and radii[q]>1])
        if not len(indices):self.matcher=None;return
        self.descriptors=descriptors[indices].copy()
        self.radii=radii[indices].copy()
        self.train_indices=np.int32([matched[int(q)] for q in indices])
        self.matcher=cv2.FlannBasedMatcher(dict(algorithm=1,trees=2),dict(checks=16))
        self.matcher.add([np.ascontiguousarray(points[indices],dtype=np.float32)])
        self.matcher.train()


class CudaMatcher:
    """Exact SIFT nearest neighbours, excluding all variants of the best card.

    Only matching is on CUDA. SIFT and homography remain OpenCV CPU operations.
    Chunking bounds the pairwise distance matrix instead of allocating N*M.
    """
    def __init__(self, descriptors, groups):
        import cupy as cp
        if cp.cuda.runtime.getDeviceCount() < 1:
            raise RuntimeError('No CUDA device')
        self.cp = cp
        self.train = cp.asarray(descriptors, dtype=cp.float32)
        self.groups = cp.asarray(groups, dtype=cp.int32)
        self.norm = cp.sum(self.train * self.train, axis=1)
        self.host_groups=np.asarray(groups,dtype=np.int32)
        self.scope_key=None
        self.active_indices=None
        self.active_train,self.active_groups,self.active_norm=self.train,self.groups,self.norm
        self.cache=DescriptorCache()
        self.certificates=OrderedDict()
        # Fused reduction: do not allocate a second N*M matrix to mask all
        # variants of the winning card, or run several memory-heavy reductions.
        self.nearest = cp.RawKernel(r'''
        __device__ void offer(float d, int i, const int* groups,
                             float& a, int& ai, float& b, int& bi) {
            if(i<0) return;
            if(ai>=0 && groups[i]==groups[ai]) {
                if(d<a) { a=d; ai=i; }
            } else if(d<a) {
                b=a; bi=ai; a=d; ai=i;
            } else if(d<b) { b=d; bi=i; }
        }
        extern "C" __global__ void nearest_two(
            const float* dots, const float* qnorm, const float* tnorm,
            const int* groups, int count, int* output, float* radii) {
            __shared__ float da[256], db[256];
            __shared__ int ia[256], ib[256];
            int q=blockIdx.x, t=threadIdx.x;
            float a=1.e30f, b=1.e30f; int ai=-1, bi=-1;
            for(int i=t;i<count;i+=256) {
                float d=fmaxf(0.f,qnorm[q]+tnorm[i]-2.f*dots[(long long)q*count+i]);
                offer(d,i,groups,a,ai,b,bi);
            }
            da[t]=a; db[t]=b; ia[t]=ai; ib[t]=bi;
            __syncthreads();
            for(int stride=128;stride>0;stride/=2) {
                if(t<stride) {
                    a=da[t]; b=db[t]; ai=ia[t]; bi=ib[t];
                    offer(da[t+stride],ia[t+stride],groups,a,ai,b,bi);
                    offer(db[t+stride],ib[t+stride],groups,a,ai,b,bi);
                    da[t]=a; db[t]=b; ia[t]=ai; ib[t]=bi;
                }
                __syncthreads();
            }
            if(t==0) {
                bool accepted=ia[0]>=0 && ib[0]>=0 && da[0]<.5625f*db[0] && da[0]<108900.f;
                output[q]=accepted?ia[0]:-1;
                float a=sqrtf(da[0]),b=sqrtf(db[0]);
                // Triangle inequality preserves both the ratio test and absolute
                // distance cutoff. Four descriptor units cover float roundoff.
                radii[q]=accepted?fmaxf(0.f,fminf(330.f-a,(.75f*b-a)/1.75f)-4.f)*.95f:0.f;
            }
        }
        ''', 'nearest_two')
        # Fail at startup, not in the middle of an actual game.
        self.match(descriptors[:128])

    def set_scope(self,groups=None):
        key=None if groups is None else tuple(sorted(set(groups)))
        if key==self.scope_key:return
        if key is None:
            indices=None
            train,owners,norm=self.train,self.groups,self.norm
        else:
            indices=np.flatnonzero(np.isin(self.host_groups,key)).astype(np.int32)
            if not len(indices):raise ValueError('Empty recognition scope')
            selected=self.cp.asarray(indices)
            train,owners,norm=self.train[selected],self.groups[selected],self.norm[selected]
        self.active_indices=indices
        self.active_train,self.active_groups,self.active_norm=train,owners,norm
        self.scope_key=key
        # The second-best competitor changes with the pool. Old ratio-test
        # results must never leak between faction selections.
        self.cache=DescriptorCache()
        self.certificates=OrderedDict()

    def match(self, queries):
        return self.cache.match(queries,self._match)

    def radii_for(self,queries,matched):
        radii=np.zeros(len(queries),np.float32)
        for q,index in matched:
            saved=self.certificates.get(queries[q].tobytes())
            if saved is not None and saved[0]==index:radii[q]=saved[1]
        return radii

    def _match(self, queries):
        cp = self.cp
        result = []
        for start in range(0, len(queries), 128):
            query = cp.asarray(queries[start:start+128], dtype=cp.float32)
            dots = query @ self.active_train.T
            norm = cp.asarray(np.einsum('ij,ij->i', queries[start:start+128], queries[start:start+128]))
            indices = cp.empty(len(query),dtype=cp.int32)
            radii=cp.empty(len(query),dtype=cp.float32)
            self.nearest((len(query),),(256,),(dots,norm,self.active_norm,self.active_groups,np.int32(len(self.active_train)),indices,radii))
            host_radii=cp.asnumpy(radii)
            for i,index in enumerate(cp.asnumpy(indices)):
                if index<0:continue
                train_index=int(index if self.active_indices is None else self.active_indices[index])
                result.append((start+i,train_index))
                key=queries[start+i].tobytes()
                self.certificates[key]=(train_index,float(host_radii[i]))
                self.certificates.move_to_end(key)
            while len(self.certificates)>16000:self.certificates.popitem(last=False)
        return result


class MatTracker:
    def __init__(self):
        self.cache = OrderedDict()
        self.detector = cv2.SIFT_create(nfeatures=2200, contrastThreshold=.025)

    def reference(self, image):
        image = cv2.resize(image, (480, 680))
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        key = hashlib.blake2b(gray.tobytes(), digest_size=16).digest()
        cached = key in self.cache
        if not cached:
            keys, descriptors = self.detector.detectAndCompute(gray, None)
            matcher = cv2.FlannBasedMatcher(dict(algorithm=1, trees=4), dict(checks=48))
            if descriptors is not None:
                matcher.add([descriptors]); matcher.train()
            self.cache[key] = dict(image=image, points=np.float32([p.pt for p in keys]), descriptors=descriptors, matcher=matcher, flow=None)
            if len(self.cache) > 3:
                self.cache.popitem(last=False)
        self.cache.move_to_end(key)
        return self.cache[key], cached

    @staticmethod
    def locate(src, dst, shape):
        if len(src) < 18:
            return None
        matrix, mask = cv2.findHomography(src, dst, cv2.RANSAC, 3.0)
        if matrix is None or mask is None:
            return None
        yes = mask.ravel().astype(bool)
        anchors = src[yes]
        count = int(yes.sum())
        if count < 18 or count/len(src) < .4:
            return None
        spread = np.ptp(anchors, axis=0)
        cells = {(int(x/160), int(y/(680/3))) for x,y in anchors}
        if spread[0] <= 480*.4 or spread[1] <= 680*.45 or len(cells) < 4:
            return None
        corners = np.float32([[[0,0],[479,0],[479,679],[0,679]]])
        polygon = cv2.perspectiveTransform(corners, matrix)[0]
        area = abs(cv2.contourArea(polygon))
        height, width = shape
        if not (np.isfinite(polygon).all() and cv2.isContourConvex(polygon) and cv2.contourArea(polygon, oriented=True)>0 and height*width*.04 < area < height*width*8):
            return None
        denominators = np.c_[corners[0], np.ones(4)] @ matrix[2]
        if not (np.all(denominators>0) or np.all(denominators<0)):
            return None
        viewport = np.float32([[0,0],[width-1,0],[width-1,height-1],[0,height-1]])
        visible = float(cv2.intersectConvexConvex(polygon, viewport)[0])/area
        result = dict(state='found' if visible>=.22 else 'absent', reliable=True, visible=round(min(1.,visible),4), inliers=count, matches=len(src), corners=[dict(x=float(x/(width-1)), y=float(y/(height-1))) for x,y in polygon])
        return result, src[yes], dst[yes]

    def track(self, reference, image):
        entry, cached = self.reference(reference)
        scale = min(1., 960/max(image.shape[:2]))
        image = cv2.resize(image, None, fx=scale, fy=scale)
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        flow = entry['flow']
        now = time.monotonic()
        if flow is not None and flow['gray'].shape == gray.shape and flow['steps'] < 3 and now-flow['fullAt'] < 10:
            previous = np.ascontiguousarray(flow['dst'].reshape(-1,1,2), dtype=np.float32)
            forward, ok, _ = cv2.calcOpticalFlowPyrLK(flow['gray'], gray, previous, None, winSize=(21,21), maxLevel=3)
            if forward is not None:
                backward, back_ok, _ = cv2.calcOpticalFlowPyrLK(gray, flow['gray'], forward, None, winSize=(21,21), maxLevel=3)
                if backward is not None:
                    valid = ok.ravel().astype(bool) & back_ok.ravel().astype(bool) & (np.linalg.norm(previous-backward,axis=2).ravel()<.9)
                    valid &= np.linalg.norm(previous-forward,axis=2).ravel()<50
                    located = self.locate(flow['src'][valid], forward.reshape(-1,2)[valid], gray.shape)
                    if located:
                        result, src, dst = located
                        entry['flow'] = dict(gray=gray, src=src, dst=dst, steps=flow['steps']+1, fullAt=flow['fullAt'])
                        return dict(result, method='optical-flow', cachedReference=True)
        keys, descriptors = self.detector.detectAndCompute(gray, None)
        matches = []
        if entry['descriptors'] is not None and descriptors is not None and len(entry['descriptors'])>=2:
            matches = [a for a,b in entry['matcher'].knnMatch(descriptors,k=2) if a.distance < .7*b.distance]
            matches.sort(key=lambda m:m.distance)
            seen = set()
            matches = [m for m in matches if not (m.trainIdx in seen or seen.add(m.trainIdx))]
        src = np.float32([entry['points'][m.trainIdx] for m in matches])
        dst = np.float32([keys[m.queryIdx].pt for m in matches])
        located = self.locate(src, dst, gray.shape)
        if located:
            result, src, dst = located
            stride = max(1, len(src)//350)
            entry['flow'] = dict(gray=gray, src=src[::stride], dst=dst[::stride], steps=0, fullAt=now)
            return dict(result, method='sift', cachedReference=cached)
        entry['flow'] = None
        result = dict(state='uncertain', reliable=False, matches=len(matches), method='sift', cachedReference=cached)
        # An uncertain match is never proof of disappearance on its own.
        hsv = cv2.cvtColor(entry['image'], cv2.COLOR_BGR2HSV)
        saturated = (hsv[:,:,1]>65)&(hsv[:,:,2]>35)
        if saturated.mean()>.35 and len(matches)<4:
            hue = int(cv2.calcHist([hsv],[0],saturated.astype(np.uint8),[180],[0,180]).argmax())
            scene = cv2.cvtColor(image, cv2.COLOR_BGR2HSV)
            distance = np.abs(scene[:,:,0].astype(np.int16)-hue)
            fraction = float(((np.minimum(distance,180-distance)<18)&(scene[:,:,1]>55)&(scene[:,:,2]>30)).mean())
            result['colourFraction'] = round(fraction,4)
            if fraction<.035:
                result['state'] = 'absent'
        return result
