"""Disposable, content-addressed SIFT reference features; never stores card identity."""
import hashlib
import os
from pathlib import Path
import tempfile
import zipfile
import cv2
import numpy as np

# Change the schema when resize/CLAHE/SIFT preparation parameters change.
SCHEMA = 'sift-ref-v1:420:210:700:.025:clahe2:8x8'


class ReferenceFeatures:
    def __init__(self, media_root):
        self.directory = Path(media_root)/'reference-feature-cache' if media_root else None
        self.hits = self.misses = 0

    def features(self, pixels, custom, compute):
        key = hashlib.sha256((SCHEMA+':'+cv2.__version__+':'+str(bool(custom))).encode()+pixels.tobytes()).hexdigest()
        path = self.directory/(key+'.npz') if self.directory else None
        if path:
            try:
                # Bound allocations before NumPy reads this disposable local cache.
                with zipfile.ZipFile(path) as archive:
                    if sum(info.file_size for info in archive.infolist()) > 8_000_000:
                        raise ValueError('Oversized feature cache')
                with np.load(path, allow_pickle=False) as data:
                    points, descriptors = data['points'], data['descriptors']
                    if (points.dtype != np.float32 or descriptors.dtype not in (np.float32,np.uint8)
                            or points.ndim != 2 or points.shape[1] != 2
                            or descriptors.shape != (len(points),128) or len(points)>4096
                            or not np.isfinite(points).all() or not np.isfinite(descriptors).all()):
                        raise ValueError('Invalid feature cache')
                self.hits += 1
                return points, descriptors.astype(np.float32,copy=False)
            except (OSError,ValueError,KeyError,EOFError,zipfile.BadZipFile):
                pass
        self.misses += 1
        points, descriptors = compute()
        if path:
            temporary = None
            try:
                self.directory.mkdir(parents=True, exist_ok=True)
                with tempfile.NamedTemporaryFile(dir=self.directory, suffix='.npz',delete=False) as output:
                    temporary = Path(output.name)
                    # OpenCV often returns integral SIFT values in float32 arrays.
                    # Store bytes only when the conversion is provably lossless.
                    packed = descriptors
                    if descriptors.size and descriptors.min()>=0 and descriptors.max()<=255 and np.array_equal(descriptors,np.rint(descriptors)):
                        packed = descriptors.astype(np.uint8)
                    with zipfile.ZipFile(output,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=1) as archive:
                        for name,array in [('points',points),('descriptors',packed)]:
                            with archive.open(name+'.npy','w') as entry:
                                np.lib.format.write_array(entry,array,allow_pickle=False)
                os.replace(temporary,path)
            except OSError:
                # A read-only/full cache must never prevent recognition or startup.
                pass
            finally:
                if temporary:
                    try:temporary.unlink(missing_ok=True)
                    except OSError:pass
        return points, descriptors
