"""Local Gwent recognition service. Frames stay in memory; serves only app assets."""
import base64
from contextlib import nullcontext
import hmac
import secrets
import json
import mimetypes
import sys
import threading
import os
import tempfile
import time
from pathlib import Path
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from http.cookies import CookieError, SimpleCookie
from urllib.parse import urlsplit, unquote, parse_qs
from backend.game_store import GameStore
from backend.retail_illustrations import MIN_POINTS, RetailIllustrations, illustration_hits, thumbnail, unresolved_features

from backend.registry_store import RegistryStore, Conflict, ReferencePackError, REFERENCE_PACK_LIMIT, CATALOG_PACK_LIMIT, LEADER_BACK_FACTIONS
from backend.mat_calibration import orient_mat
from backend.leader_back_recognition import LeaderBackTemplates
from backend.reference_features import ReferenceFeatures
from backend.recognition_index import RecognitionIndex
from backend.vision_acceleration import (
    foreground_masks, feature_bounds, find_repeat_copy, find_frame_repeat, inside_card, CudaMatcher, MatTracker, KnownFeatureCache
)

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
CARDS = json.loads((ROOT / 'data/recognition-registry.json').read_text(encoding='utf-8'))
CARD_BY_ID = {card['id']: card for card in CARDS}
LOCK = threading.Lock()
PACK_UPLOAD = threading.Lock()


def recognition_cards(cards, entries=None, media_root=None):
    """User scans replace recognition artwork only, never catalogue covers/rules."""
    manifest = ROOT / 'data/user-references.json'
    if entries is None:
        entries = json.loads(manifest.read_text(encoding='utf-8')) if manifest.exists() else []
    known=set(CARD_BY_ID)|{c['id'] for c in cards}
    custom = {}
    for entry in entries:
        if entry['cardId'] not in known:
            raise ValueError('Unknown reference card: ' + entry['cardId'])
        directory=Path(media_root) if entry['image'].startswith('media/') and media_root else ROOT
        target = (directory / entry['image']).resolve()
        if not target.is_relative_to(directory.resolve()) or not target.is_file():
            raise ValueError('Invalid reference image: ' + entry['image'])
        custom.setdefault(entry['cardId'], []).append(entry['image'])
    return [dict(card, images=card.get('images', []) + custom.get(card['id'], []) if card.get('type')=='leader-back'
                 else custom.get(card['id'], card.get('images', []))) for card in cards]


def recognition_backs():
    manifest=ROOT/'data/card-backs.json'
    backs=json.loads(manifest.read_text(encoding='utf-8')) if manifest.exists() else []
    allowed_directory = (ROOT/'data/recognition-backs').resolve()
    definitions = {key: {'id':key, 'type':'leader-back', 'faction':faction, 'images':[]}
                   for key, faction in LEADER_BACK_FACTIONS.items()}
    for back in backs:
        key = back['id']
        if back.get('type')!='leader-back' or key not in definitions or back.get('faction')!=LEADER_BACK_FACTIONS[key]:
            raise ValueError('Invalid back reference')
        for filename in back['images']:
            path=(ROOT/filename).resolve()
            if not path.is_relative_to(allowed_directory) or not path.is_file():
                raise ValueError('Invalid back image')
        definitions[key] = back
    return list(definitions.values())


FACTIONS=set(LEADER_BACK_FACTIONS.values())

def recognition_scope(cards,state):
    """Both armies share one pool: spies/revived cards may cross board halves."""
    if not state:return None
    catalog=state.get('matchCatalog') or cards
    factions=set()
    for side in ('top','bottom'):
        player=state.get('players',{}).get(side,{})
        name = player.get('leader')
        leader = next((card for card in catalog if card.get('type') == 'leader'
                       and card.get('name') == name), {})
        faction = player.get('faction') or leader.get('faction')
        if faction not in FACTIONS:return None
        factions.add(faction)
    # Unknown/custom factions and every service/leader card stay available.
    ids={c['id'] for c in cards if c.get('type')!='unit' or c.get('faction') not in FACTIONS or c.get('faction') in factions}
    for card in state.get('cards',[]):
        ids.update(v for v in (card.get('registryId'),card.get('formRegistryId')) if v)
    return {'cardIds':ids,'factions':sorted(factions)}

class Recognizer:
    def __init__(self, cards, entries=None, media_root=None, *, artwork=None, profile='all', illustrations=()):
        self.sift = cv2.SIFT_create(nfeatures=700, contrastThreshold=.025)
        self.refs = []
        reference_features = ReferenceFeatures(media_root)
        self.back_templates = LeaderBackTemplates()
        self.fiend_templates = {}
        self.left_templates = {}
        self.artwork_only = artwork is not None
        self.illustrations = RetailIllustrations(illustrations, cards)
        signatures = {}
        for card in cards:
            signature=(card.get('power'),card.get('row'),bool(card.get('hero') or card.get('ability')=='hero'),tuple(sorted(set(card.get('abilities',[])+[card.get('ability','none')])-{'none','hero'})))
            signatures.setdefault(signature,[]).append(card['id'])
        self.strip_unique={ids[0] for ids in signatures.values() if len(ids)==1}
        descriptors, owners = [], []
        sources = cards
        if artwork is None:
            backs = recognition_backs()
            if profile not in ('all','ru'):
                backs = [dict(back, images=[]) for back in backs]
            sources = recognition_cards(cards+backs, entries, media_root)
        for card in sources:
            for source in artwork.get(card['id'], []) if artwork is not None else card.get('images', []):
                if artwork is None:
                    directory = Path(media_root) if source.startswith('media/') and media_root else ROOT
                    pixels = np.fromfile(directory / source, dtype=np.uint8)
                else:
                    pixels = np.frombuffer(source, dtype=np.uint8)
                image = cv2.imdecode(pixels, cv2.IMREAD_GRAYSCALE)
                if image is None:
                    continue
                if card.get('type')=='leader-back' and source.startswith('media/reference-'):
                    self.back_templates.add(card['id'], card['faction'], image)
                image = cv2.resize(image, (int(image.shape[1] * 420 / image.shape[0]), 420))
                if artwork is None and card['id'] in self.strip_unique and card.get('type')=='unit':
                    self.left_templates.setdefault(card['id'],[]).append(cv2.resize(image,(210,420)))
                if artwork is None and card['id'] in ('fiend-monsters','bovine-defense-force-neutral'):
                    self.fiend_templates.setdefault(card['id'], []).append(cv2.resize(image,(210,420)))
                custom = artwork is not None or source.startswith(('reference-photos/','media/')) or card.get('type')=='leader-back'
                def compute_features():
                    variants = [(image, 1.0)]
                    if custom:
                        variants += [(cv2.resize(image, (image.shape[1]//2, 210)), .5),
                                     (cv2.createCLAHE(2.0, (8,8)).apply(image), 1.0)]
                    points, features = [], []
                    for variant, scale in variants:
                        keys, desc = self.sift.detectAndCompute(variant, None)
                        if desc is not None:
                            points.extend((p.pt[0]/scale, p.pt[1]/scale) for p in keys)
                            features.append(desc)
                    return (np.float32(points).reshape(-1,2),
                            np.vstack(features) if features else np.empty((0,128),np.float32))
                reference_points, desc = reference_features.features(pixels,custom,compute_features)
                if len(reference_points) < 8:
                    continue
                index = len(self.refs)
                self.refs.append({'id': card['id'], 'kind':card.get('type'),'faction':card.get('faction'), 'size': image.shape[::-1], 'points': np.float32(reference_points)})
                # The fiend pair shares art and requires the printed strength.
                if profile == 'en' and artwork is None and card['id'] not in self.fiend_templates and card.get('type') != 'leader-back':
                    self.refs[-1]['illustration'] = thumbnail(image)
                descriptors.append(desc)
                owners.extend((index, i) for i in range(len(desc)))
        self.owners = owners
        first_by_card = {}
        self.groups = []
        for index, reference in enumerate(self.refs):
            identity='fiend-pair' if reference['id'] in self.fiend_templates else reference['id']
            self.groups.append(first_by_card.setdefault(identity, index))
        self.matcher = cv2.FlannBasedMatcher(dict(algorithm=1, trees=4), dict(checks=48))
        train = np.vstack(descriptors) if descriptors else None
        counts = [len(ref['points']) for ref in self.refs]
        self.owner_groups = np.repeat(np.asarray(self.groups,np.int32),counts)
        self.source_points = np.empty((len(owners),2),np.float32)
        offset = 0
        for index, ref in enumerate(self.refs):
            count = counts[index]
            self.source_points[offset:offset+count] = ref['points'] / np.array(ref['size']) * np.array(self.refs[self.groups[index]]['size'])
            offset += count
        self.reference_feature_stats = {'hits':reference_features.hits,'misses':reference_features.misses}
        self.gpu = None
        self.gpu_error = None
        if artwork is None and len(first_by_card)>1 and os.environ.get('GWENT_MATCHER', 'auto') != 'cpu':
            try:
                self.gpu = CudaMatcher(train, self.owner_groups)
            except Exception as error:
                self.gpu_error = str(error)[:240]
        self.scene_sift = cv2.SIFT_create(nfeatures=4000, contrastThreshold=.015)
        self.last_profile = {}
        if train is not None:
            self.matcher.add([train])
            self.matcher.train()
        self.cpu_scope=None
        self.known_features=KnownFeatureCache()
    def scan(self, image, reference=None,card_ids=None,verify_known=True,*,retail_art=False):
        if not self.refs and not (retail_art and self.illustrations.count):
            self.last_profile={'backend':'cpu','searchReferences':0,'featuresMs':0,'matchingMs':0,'geometryMs':0,'features':0}
            return []
        started = time.perf_counter()
        allowed=None if card_ids is None else {self.groups[i] for i,r in enumerate(self.refs) if r['kind']=='leader-back' or r['id'] in card_ids}
        group_count=len(allowed) if allowed is not None else len(set(self.groups))
        used_gpu=self.gpu is not None and group_count>1
        search_references=sum(allowed is None or g in allowed for g in self.groups)
        mask, occupied_pixels = foreground_masks(image, reference)
        foreground_coverage=round(float(np.count_nonzero(mask))/mask.size,3) if mask is not None else 1.
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        # Normalize the opponent's half before feature extraction. Both halves
        # receive their own budget so a crowded near side cannot starve the far side.
        height, width = gray.shape
        split, margin = height//2, max(8,round(height*.035))
        detector=self.scene_sift
        positions, descriptors=[],[]
        for upper in (True,False):
            start,end=(0,min(height,split+margin)) if upper else (max(0,split-margin),height)
            bounds=feature_bounds(mask,start,end,width)
            if bounds is None:continue
            x0,x1,start,end=bounds
            tile=gray[start:end,x0:x1]
            tile_mask=None if mask is None else mask[start:end,x0:x1]
            if upper:
                tile=cv2.rotate(tile,cv2.ROTATE_180)
                if tile_mask is not None:tile_mask=cv2.rotate(tile_mask,cv2.ROTATE_180)
            keys,features=detector.detectAndCompute(tile,tile_mask)
            if features is None:continue
            for key,feature in zip(keys,features):
                x,y=key.pt
                if upper:x,y=x1-1-x,end-1-y
                else:x,y=x+x0,y+start
                if (y<split)!=upper:continue
                positions.append((x,y));descriptors.append(feature)
        points=np.float32(positions)
        desc=np.float32(descriptors) if descriptors else None
        if desc is None or len(points) < 8:
            self.last_profile={'featuresMs':round((time.perf_counter()-started)*1000),'matchingMs':0,'geometryMs':0,'features':len(points),'foreground':mask is not None,'foregroundCoverage':foreground_coverage,'backend':'cuda' if used_gpu else 'cpu','searchReferences':search_references}
            return []
        extracted=time.perf_counter()
        groups = {}
        reused={};radii=np.zeros(len(desc),np.float32)
        scope_key=None if allowed is None else tuple(sorted(allowed))
        known=self.known_features
        full_check=(not verify_known or known.scope!=scope_key or known.steps>=5 or time.monotonic()-known.last_full>=4)
        if used_gpu:
            try:
                self.gpu.set_scope(allowed)
                if not full_check:reused=known.reuse(points,desc)
                remaining=np.int32([q for q in range(len(desc)) if q not in reused])
                fresh=self.gpu.match(desc[remaining])
                radii[remaining]=self.gpu.radii_for(desc[remaining],fresh)
                matched=[(int(remaining[q]),index) for q,index in fresh]
                for q,(index,radius) in reused.items():matched.append((q,index));radii[q]=radius
            except Exception as error:
                self.gpu_error=str(error)[:240]
                self.gpu=None
                used_gpu=False
                reused={}
                matched=self.cpu_matches(desc,allowed)
        else:matched=self.cpu_matches(desc,allowed,single_card=group_count==1) if self.refs else []
        for query,train in matched:
            group=int(self.owner_groups[train])
            groups.setdefault(group, []).append((self.source_points[train],query))
        matched_at=time.perf_counter()
        found = []
        catalog_verified=set()
        uncovered=None

        def record(reference, polygon, queries, catalog_match=True):
            count=len(queries)
            normalized=polygon/np.array([width,height])
            found.append({'cardId':reference['id'], 'polygon':normalized.tolist(),
                'confidence':round(min(.99,.65+count*.012),3), 'inliers':count,
                '_queries':queries.tolist(), '_center':polygon.mean(axis=0).tolist(),
                '_polygon':polygon, '_area':cv2.contourArea(polygon),
                **({'kind':'leader-back','faction':reference['faction']} if reference.get('kind')=='leader-back' else {})})
            if catalog_match:
                catalog_verified.update(queries.tolist())
            if uncovered is not None:
                uncovered[queries]=False
                uncovered[inside_card(points,polygon)]=False

        for index, pairs in sorted(groups.items(), key=lambda v: -len(v[1])):
            reference = self.refs[index]
            for _ in range(12):
                if len(pairs) < 6:
                    break
                src = np.float32([a for a, b in pairs])
                dst = np.float32([points[b] for a, b in pairs])
                query_ids=np.int32([b for a,b in pairs])
                matrix, inlier_mask = cv2.findHomography(src, dst, cv2.RANSAC, 3.0)
                if matrix is None or inlier_mask is None:
                    break
                inliers = inlier_mask.ravel().astype(bool)
                pairs = [pair for pair, yes in zip(pairs, inliers) if not yes]
                minimum=12 if reference.get('kind')=='leader-back' or group_count==1 else 6
                if inliers.sum() < minimum or len(np.unique(src[inliers], axis=0)) < minimum:
                    continue
                w, h = reference['size']
                # Shared faction ribbons/icons must not identify an entire card.
                spread = np.ptp(src[inliers], axis=0)
                broad=spread[0]>=w*.28 and spread[1]>=h*.35
                art=src[inliers]
                distinctive=((art[:,0]>w*.22)&(art[:,1]>h*.12)&(art[:,1]<h*.82)).sum()
                partial=int(inliers.sum())>=10 and distinctive>=4 and ((spread[0]>=w*.16 and spread[1]>=h*.50) or (spread[0]>=w*.48 and spread[1]>=h*.18))
                support=src[inliers]
                strip=(reference['id'] in self.left_templates and int(inliers.sum())>=8 and
                    spread[0]>=w*.10 and spread[1]>=h*.44 and support[:,0].max()<w*.45 and
                    ((support[:,0]>w*.07)&(support[:,1]<h*.21)).sum()>=2 and
                    ((support[:,0]>w*.07)&(support[:,1]>h*.23)&(support[:,1]<h*.75)).sum()>=3)
                if not broad and not partial and not strip:
                    continue
                # A projective fit on a thin strip is ill-conditioned: tiny
                # errors can wildly expand the hidden edge into a neighbour.
                # On the rectified mat a card is near a rotated/scaled rectangle.
                # Prefer that constrained fit only when it explains the same
                # feature correspondences, keeping true perspective otherwise.
                if int(inliers.sum())>=8 and spread[0]<w*.4 and spread[1]>h*.4:
                    affine,_=cv2.estimateAffinePartial2D(src[inliers],dst[inliers],method=cv2.LMEDS,maxIters=500)
                    if affine is not None:
                        predicted=cv2.transform(src[inliers].reshape(-1,1,2),affine).reshape(-1,2)
                        error=np.linalg.norm(predicted-dst[inliers],axis=1)
                        if np.median(error)<1.8 and np.quantile(error,.9)<3.2:
                            matrix=np.vstack([affine,[0.,0.,1.]])
                polygon = cv2.perspectiveTransform(np.float32([[[0, 0], [w, 0], [w, h], [0, h]]]), matrix)[0]
                if not np.isfinite(polygon).all() or not cv2.isContourConvex(polygon.astype(np.float32)):
                    continue
                area = abs(cv2.contourArea(polygon))
                edges = np.linalg.norm(polygon - np.roll(polygon, -1, axis=0), axis=1)
                vectors = np.roll(polygon, -1, axis=0) - polygon
                cosines = np.abs(np.sum(vectors * np.roll(vectors, -1, axis=0), axis=1) / np.maximum(1, edges * np.roll(edges, -1)))
                # Rectified cards remain near-rectangular; a six-point match needs
                # stricter shape checks rather than a blanket low score threshold.
                limit = .35 if inliers.sum() < 9 else .55
                if cosines.max() > limit or not .7 < edges[0]/max(1,edges[2]) < 1.43 or not .7 < edges[1]/max(1,edges[3]) < 1.43:
                    continue
                ratio = (edges[0] + edges[2]) / max(1, edges[1] + edges[3])
                if area < 260 or area > image.shape[0] * image.shape[1] * .18 or not .25 < ratio < .95:
                    continue
                if (polygon[:, 0] < -15).any() or (polygon[:, 1] < -15).any() or (polygon[:, 0] > image.shape[1]+15).any() or (polygon[:, 1] > image.shape[0]+15).any():
                    continue
                center = polygon.mean(axis=0)
                if strip and not broad and not partial and not self.check_left_strip(gray,polygon,reference['id']):
                    continue
                if reference['id'] in self.fiend_templates:
                    reference={**reference,'id':self.identify_fiend(gray,polygon)}
                duplicate=False
                for other in found:
                    shared=float(cv2.intersectConvexConvex(polygon.astype(np.float32),other['_polygon'])[0])
                    iou=shared/max(1.,area+other['_area']-shared)
                    same_print=(other['cardId']==reference['id'] or
                        (other['cardId'] in self.fiend_templates and reference['id'] in self.fiend_templates))
                    # Different print crops can project a smaller rectangle inside
                    # an already found card. IoU alone misses that contained duplicate.
                    coverage=shared/max(1.,min(area,other['_area']))
                    contained=(same_print and coverage>.90 and min(area,other['_area'])/max(area,other['_area'])>.45)
                    # A weak competing fit needs visible evidence outside the
                    # footprint of a well-supported card it almost contains.
                    inside_strong=(coverage>.90 and inliers.sum()<10 and other['inliers']>=20 and
                        all(cv2.pointPolygonTest(other['_polygon'], tuple(point), False)>=0 for point in dst[inliers]))
                    if contained or inside_strong or iou>(.65 if same_print else .86) or np.linalg.norm(center-np.array(other['_center']))<np.sqrt(min(area,other['_area']))*.12:
                        duplicate=True;break
                if duplicate:continue
                record(reference,polygon,query_ids[inliers])

        # Recover an overlapped copy next to a visible one, or an isolated
        # weak copy beside two, without re-running the descriptor search.
        confirmed={}
        for card in found:
            if card['inliers']>=8:
                confirmed.setdefault(card['cardId'],[]).append(card)
        for index, pairs in (() if self.artwork_only else groups.items()):
            reference=self.refs[index]
            anchors=confirmed.get(reference['id'],[])
            if not anchors or reference['kind']!='unit' or reference['id'] in self.fiend_templates:
                continue
            occupied=[card['_polygon'] for card in found]
            if uncovered is None:
                uncovered=np.ones(len(points),dtype=bool)
                for card in found:
                    uncovered[card['_queries']]=False
                    uncovered[inside_card(points,card['_polygon'])]=False
            free=[(src,q) for src,q in pairs if uncovered[q]]
            if 4<=len(free)<=64:
                source, queries=zip(*free)
                query_ids=np.int32(queries)
                copies=[card['_polygon'] for card in anchors]
                result=find_repeat_copy(gray,reference['size'],np.float32(source),points[query_ids],copies,occupied)
                if result is not None:
                    polygon,inliers=result
                    record(reference,polygon,query_ids[inliers])
                    continue
            for anchor in anchors:
                if anchor['inliers']<12:
                    continue
                result=find_frame_repeat(gray,points,desc,anchor['_polygon'],occupied,uncovered)
                if result is not None:
                    record(reference,*result,catalog_match=False)
                    break
        art_features = 0
        if retail_art:
            free = unresolved_features(gray.shape, occupied_pixels, points, found)
            art_features = int(np.count_nonzero(free))
            if art_features >= MIN_POINTS:
                if self.illustrations.count:
                    hits = self.illustrations.search(gray, points, desc, found, card_ids, free)
                else:
                    candidates = ((q, index) for q, index in matched if free[q])
                    hits = illustration_hits(gray, self.refs, self.owners, points, candidates, found)
                for ref, polygon, queries, score in hits:
                    record(ref, polygon, queries, catalog_match=False)
                    found[-1].update(method='retail-art', confidence=round(score, 3))
        known_cards=sum(sum(q in reused for q in card['_queries'])>=6 for card in found)
        if used_gpu:
            known.remember(points,desc,dict(matched),radii,catalog_verified)
            if full_check or not reused:known.last_full=time.monotonic();known.steps=0
            else:known.steps+=1
            known.scope=scope_key
        else:known.matcher=None
        for card in found:
            for key in ['_center','_polygon','_area','_queries']:card.pop(key,None)
        self.last_profile={'featuresMs':round((extracted-started)*1000),'matchingMs':round((matched_at-extracted)*1000),'geometryMs':round((time.perf_counter()-matched_at)*1000),'features':len(points),'foreground':mask is not None,'backend':'cuda' if used_gpu else 'cpu'}
        if retail_art:
            self.last_profile['retailArtFeatures'] = art_features
        self.last_profile['searchReferences']=search_references
        self.last_profile['foregroundCoverage']=foreground_coverage
        self.last_profile.update(knownFeatures=len(reused),knownCards=known_cards,fullCheck=full_check)
        if used_gpu:self.last_profile.update(cachedFeatures=self.gpu.cache.hits,searchedFeatures=self.gpu.cache.queries)
        return found

    def check_left_strip(self,gray,polygon,card_id):
        """Accept a hidden illustration only with a unique strength/row/ability
        signature and an independently verified, spatially aligned left strip.
        Common faction ornaments or a lone strength icon are not sufficient.
        """
        target=np.float32([[0,0],[209,0],[209,419],[0,419]])
        face=cv2.warpPerspective(gray,cv2.getPerspectiveTransform(polygon.astype(np.float32),target),(210,420))
        search=face[0:325,3:85]
        for template in self.left_templates.get(card_id,[]):
            patch=template[18:280,20:58]
            for sy in (.84,.92,1.,1.08,1.16):
                for sx in (.88,1.,1.12):
                    resized=cv2.resize(patch,None,fx=sx,fy=sy)
                    if float(cv2.matchTemplate(search,resized,cv2.TM_CCOEFF_NORMED).max())>=.67:return True
        return False

    def identify_fiend(self, gray, polygon):
        """The illustration is identical: use the printed strength/name, not art votes.

        When both identifying areas are hidden/ambiguous, prefer the requested
        eight-point fallback rather than oscillating between six and eight.
        """
        target=np.float32([[0,0],[209,0],[209,419],[0,419]])
        face=cv2.warpPerspective(gray,cv2.getPerspectiveTransform(polygon.astype(np.float32),target),(210,420))
        scores={}
        for card_id,templates in self.fiend_templates.items():
            best=-1.
            for template in templates:
                parts=[]
                for x0,y0,x1,y1,pad in [(22,22,61,67,12),(75,335,190,370,10)]:
                    patch=template[y0:y1,x0:x1]
                    search=face[max(0,y0-pad):min(420,y1+pad),max(0,x0-pad):min(210,x1+pad)]
                    values=[]
                    for scale in (.88,1.,1.12):
                        resized=cv2.resize(patch,None,fx=scale,fy=scale)
                        if resized.shape[0]<=search.shape[0] and resized.shape[1]<=search.shape[1]:
                            values.append(float(cv2.matchTemplate(search,resized,cv2.TM_CCOEFF_NORMED).max()))
                    parts.append(max(values,default=-1.))
                best=max(best,parts[0]*.75+parts[1]*.25)
            scores[card_id]=best
        six='fiend-monsters';eight='bovine-defense-force-neutral'
        return six if scores.get(six,-1)>.50 and scores[six]>scores.get(eight,-1)+.035 else eight



    def cpu_matches(self, desc,allowed=None,*,single_card=False):
        if allowed is not None and not allowed:
            return []
        matcher=self.matcher
        indices=None
        if allowed is not None:
            key=tuple(sorted(allowed))
            if self.cpu_scope is None or self.cpu_scope[0]!=key:
                selected=np.flatnonzero(np.isin(self.owner_groups,key))
                scoped=cv2.FlannBasedMatcher(dict(algorithm=1,trees=4),dict(checks=48))
                scoped.add([self.matcher.getTrainDescriptors()[0][selected]]);scoped.train()
                self.cpu_scope=(key,scoped,selected)
            _,matcher,indices=self.cpu_scope
        def global_index(index):return index if indices is None else int(indices[index])
        if single_card:
            # A personal profile may have only one card. There is no second
            # identity for the ratio test, so require close local matches and
            # leave the stricter geometric check in scan() to confirm them.
            return [(hit.queryIdx,global_index(hit.trainIdx))
                    for hit in matcher.match(desc) if hit.distance<135]
        matched, ambiguous = [], []
        def collect(neighbours, query):
            if len(neighbours)<2 or neighbours[0].distance>=330:return
            first=neighbours[0]
            group=self.owner_groups[global_index(first.trainIdx)]
            second=next((m for m in neighbours[1:] if self.owner_groups[global_index(m.trainIdx)]!=group),None)
            if second is None:return False
            if first.distance<.75*second.distance:matched.append((query,global_index(first.trainIdx)))
            return True
        for neighbours in matcher.knnMatch(desc,k=8):
            if neighbours and collect(neighbours,neighbours[0].queryIdx) is False:ambiguous.append(neighbours[0].queryIdx)
        if ambiguous:
            for neighbours in matcher.knnMatch(desc[ambiguous],k=32):
                if neighbours:collect(neighbours,ambiguous[neighbours[0].queryIdx])
        return matched

MAT_TRACKER=MatTracker()

def track_mat(reference,image):
    return MAT_TRACKER.track(reference,image)


INDEX = None
GAME_STORE = None
REGISTRY = None
REGISTRY_MUTATION = threading.RLock()
ARTWORK_LOCK = threading.Lock()
ARTWORK_INDEX = (None, -1, None)


def artwork_lookup(image, reference):
    global ARTWORK_INDEX
    if not REGISTRY or not REGISTRY.has_artwork():
        return []
    store, revision, matcher = ARTWORK_INDEX
    if store is not REGISTRY or revision != REGISTRY.artwork_revision:
        revision, photos = REGISTRY.artwork_images()
        matcher = Recognizer(REGISTRY.cards(), artwork=photos)
        ARTWORK_INDEX = (REGISTRY, revision, matcher)
    return matcher.scan(image, reference, verify_known=False)


def artwork_preview(image, polygon):
    height, width = image.shape[:2]
    corners = np.float32(polygon) * np.float32([width, height])
    if corners.shape != (4, 2) or not np.isfinite(corners).all() or (corners < 0).any() or (corners >= [width, height]).any():
        return None
    sides = np.linalg.norm(corners - np.roll(corners, -1, axis=0), axis=1)
    if min(sides[::2]) < 40 or min(sides[1::2]) < 65:
        return None
    w, h = np.clip(np.rint((sides[:2]+sides[2:])/2), [100, 140], [300, 450]).astype(int)
    target = np.float32([[0,0],[w-1,0],[w-1,h-1],[0,h-1]])
    crop = cv2.warpPerspective(image, cv2.getPerspectiveTransform(corners, target), (int(w), int(h)))
    return 'data:image/jpeg;base64,'+base64.b64encode(cv2.imencode('.jpg',crop,[cv2.IMWRITE_JPEG_QUALITY,95])[1]).decode('ascii')


def catalog_change(*, preview=False):
    """Called under REGISTRY_MUTATION, before either write takes the registry lock."""
    if preview or GAME_STORE is None:
        return nullcontext()
    return GAME_STORE.catalog_change(REGISTRY.revision)


ASSETS = json.loads((ROOT / 'web/assets.json').read_text(encoding='utf-8'))


def player_document(document):
    result = {key: value for key, value in document.items() if key != 'state'}
    state = document.get('state')
    if state:
        # The score screen needs the audio timeline and board counts for sound
        # deduplication. Keep the match catalogue, deck lists and full state private.
        audio = {key: state[key] for key in ('gameId', 'round', 'boardEpoch', 'suppressedCamera') if key in state}
        cards = [*state.get('cards', []), *(card for slot in state.get('cameraSlots', {}).values() for card in slot)]
        audio['cards'] = [{key: card[key] for key in ('id', 'player', 'registryId') if key in card} for card in cards]
        event_fields = ('id', 'at', 'kind', 'cardId', 'name', 'player', 'source', 'early', 'cardType',
                        'row', 'hero', 'abilities', 'weather')
        audio['soundEvents'] = [{key: event[key] for key in event_fields if key in event} for event in state.get('soundEvents', [])]
        result['audio'] = audio
    return result


class Handler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        # One-use browser handoff codes must not enter request logs.
        if urlsplit(getattr(self, 'path', '')).path != '/desktop-browser':
            super().log_message(format, *args)

    def open_desktop_browser(self):
        secret = getattr(self.server, 'desktop_session', None)
        lock = getattr(self.server, 'browser_ticket_lock', None)
        host = f'127.0.0.1:{self.server.server_port}'
        ticket = parse_qs(urlsplit(self.path).query).get('ticket', [''])[0]
        valid = False
        if (secret and lock and self.client_address[0] == '127.0.0.1'
                and self.headers.get('Host') == host
                and self.headers.get('Origin') in (None, 'http://'+host)
                and self.headers.get('Sec-Fetch-Site') != 'cross-site'):
            with lock:
                expected, expires = getattr(self.server, 'browser_ticket', ('', 0))
                valid = bool(ticket and expected and time.monotonic() < expires
                             and hmac.compare_digest(ticket.encode(), expected.encode()))
                if valid:
                    self.server.browser_ticket = ('', 0)
        if not valid:
            self.send_error(403);return
        self.send_response(303)
        self.send_header('Location', '/index.html')
        self.send_header('Set-Cookie', f'gwent_desktop={secret}; HttpOnly; SameSite=Strict; Path=/')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def desktop_authorized(self):
        secret = getattr(getattr(self, 'server', None), 'desktop_session', None)
        if secret is None:
            return True
        expected_host = f'127.0.0.1:{self.server.server_port}'
        cookies = SimpleCookie()
        try:
            cookies.load(self.headers.get('Cookie', ''))
        except CookieError:
            return False
        session = cookies.get('gwent_desktop')
        return (self.headers.get('Host') == expected_host
                and self.headers.get('Origin') in (None, 'http://'+expected_host)
                and self.headers.get('Sec-Fetch-Site') != 'cross-site'
                and session is not None
                and hmac.compare_digest(session.value.encode('utf-8'), secret.encode('utf-8')))

    def registry_post(self, route):
        if REGISTRY is None:
            self.json_response({'error':'Editor unavailable'},503);return
        try:
            origin=self.headers.get('Origin')
            if origin and urlsplit(origin).netloc!=self.headers.get('Host'):raise ValueError('Open the editor from the game origin')
            if route in ('/api/cards/reference-pack','/api/cards/voice-pack','/api/cards/artwork-pack','/api/cards/catalog-preview','/api/cards/catalog-pack'):
                self.import_media_pack(route)
                return
            if 'application/json' not in self.headers.get('Content-Type',''):raise ValueError('JSON required')
            length=int(self.headers.get('Content-Length','0'))
            limit=4096 if route=='/api/camera-settings' else 3_000_000 if route=='/api/vision/learn' else 17_000_000
            if not 0<length<=limit:raise ValueError('Request too large')
            request=json.loads(self.rfile.read(length))
            if not isinstance(request,dict):raise ValueError('Expected a JSON object')
            if route == '/api/camera-settings':
                if type(request.get('seed',False)) is not bool:raise ValueError('Invalid seed flag')
                patch = request.get('settings')
                with REGISTRY_MUTATION:
                    before = REGISTRY.camera_settings()
                    result = REGISTRY.camera_settings(patch, request.get('seed', False),
                        recognition_default=request.get('recognitionDefault'), selected=request.get('selected', False))
                    if before['referenceProfile'] != result['referenceProfile']:
                        INDEX.profile_changed()
                    elif (result['referenceProfile'] == 'en' and result['settings'].get('retail-art')
                          and not before['settings'].get('retail-art')):
                        INDEX.request()
                self.json_response(result);return
            if route == '/api/cards/reference-profile':
                with REGISTRY_MUTATION:
                    REGISTRY.set_reference_profile(request.get('profile'), seed=request.get('seed') is True)
                    INDEX.profile_changed()
                self.json_response({'profile':REGISTRY.reference_profile()});return
            if route == '/api/vision/learn':
                if not isinstance(request.get('image'),str):
                    raise ValueError('Invalid reference image')
                blob=base64.b64decode(request['image'].split(',',1)[-1],validate=True)
                with REGISTRY_MUTATION:
                    card_id=REGISTRY.learn_reference(request.get('cardId'),request.get('variant'),request.get('revision'),blob)
                    INDEX.request()
                    document=REGISTRY.document()
                self.json_response({'card':next(c for c in document['cards'] if c['id']==card_id),'revision':document['revision']});return
            if route=='/api/cards/upload':
                self.json_response({'path':REGISTRY.upload(request.get('kind'),request.get('name'),request.get('data'))});return
            with REGISTRY_MUTATION:
                if route=='/api/cards/save':
                    with catalog_change() as protect_match:
                        document = REGISTRY.save(request.get('card'), request.get('revision'),
                                                 before_commit=protect_match)
                    INDEX.request()
                    self.json_response({**document,'index':INDEX.status()})
                else:
                    INDEX.request(force=True)
                    self.json_response({'index': INDEX.status()})
        except ReferencePackError as error:
            self.json_response({'errorCode':error.code,'detail':error.detail},{'size':413,'busy':429}.get(error.code,400))
        except Conflict as error:self.json_response({'error':str(error)},409)
        except (ValueError,KeyError,TypeError,OverflowError) as error:self.json_response({'error':str(error)},400)
        except OSError:self.json_response({'error':'Could not save the file on the server'},500)

    def import_media_pack(self, route):
        if self.headers.get('Content-Type','').partition(';')[0].strip().lower() != 'application/zip':
            raise ReferencePackError('archive')
        remaining = int(self.headers.get('Content-Length','0'))
        if not 0 < remaining <= (CATALOG_PACK_LIMIT if route in ('/api/cards/catalog-preview','/api/cards/catalog-pack') else REFERENCE_PACK_LIMIT):
            raise ReferencePackError('size')
        if not PACK_UPLOAD.acquire(blocking=False):
            raise ReferencePackError('busy')
        timeout = self.connection.gettimeout()
        try:
            with tempfile.TemporaryFile(dir=REGISTRY.directory) as upload:
                self.connection.settimeout(30)
                while remaining:
                    block = self.rfile.read(min(remaining, 1_048_576))
                    if not block:
                        raise ReferencePackError('archive')
                    upload.write(block)
                    remaining -= len(block)
                upload.seek(0)
                with REGISTRY_MUTATION:
                    if route in ('/api/cards/catalog-preview','/api/cards/catalog-pack'):
                        preview=route.endswith('-preview')
                        revision=int(parse_qs(urlsplit(self.path).query).get('revision',['-1'])[0])
                        with catalog_change(preview=preview) as protect_match:
                            result = REGISTRY.import_catalog_pack(
                                upload, preview=preview, revision=revision, before_commit=protect_match)
                        if not preview and (result['cards'] or result['backs']):INDEX.request()
                    elif route == '/api/cards/artwork-pack':
                        result = REGISTRY.import_artwork_pack(upload)
                        if result.get('retail'):INDEX.request()
                    elif route == '/api/cards/voice-pack':
                        result = REGISTRY.import_voice_pack(upload)
                        if result['added']:
                            INDEX.voice_changed()
                    else:
                        result = REGISTRY.import_reference_pack(upload)
                        if result['added']:
                            INDEX.request()
                    index = INDEX.status()
                    document = REGISTRY.document()
        finally:
            self.connection.settimeout(timeout)
            PACK_UPLOAD.release()
        self.json_response({'preview':result} if route=='/api/cards/catalog-preview' else {**document,'import':result,'index':index})

    def json_response(self, value, status=200):
        body = json.dumps(value, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        try:
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
            pass

    def do_GET(self):
        if urlsplit(self.path).path == '/desktop-browser':
            self.open_desktop_browser();return
        if not self.desktop_authorized():
            self.send_error(403)
            return
        route_path=urlsplit(self.path).path
        if route_path=='/api/cards/export' and REGISTRY:
            kind=parse_qs(urlsplit(self.path).query).get('kind', ['references'])[0]
            try:
                body=REGISTRY.export_media_pack(kind)
            except ReferencePackError as error:
                self.json_response({'errorCode':error.code},400);return
            except (ValueError,OSError):
                self.json_response({'errorCode':'media'},400);return
            self.send_response(200)
            self.send_header('Content-Type','application/zip')
            self.send_header('Content-Disposition',f'attachment; filename="gwent-{kind}.zip"')
            self.send_header('Content-Length',str(len(body)))
            self.send_header('Cache-Control','no-store')
            self.send_header('X-Content-Type-Options','nosniff')
            self.end_headers();self.wfile.write(body);return
        if route_path=='/api/camera-settings' and REGISTRY:
            self.json_response(REGISTRY.camera_settings());return
        if route_path=='/api/cards/reference-profile' and REGISTRY:
            self.json_response({'profile':REGISTRY.reference_profile()});return
        if route_path=='/api/cards' and REGISTRY:
            self.json_response(({'revision':REGISTRY.revision,'referenceProfile':REGISTRY.reference_profile()} if parse_qs(urlsplit(self.path).query).get('summary')==['1'] else REGISTRY.document())|{'index':INDEX.status()});return
        if REGISTRY and route_path in ['/catalog-full.js','/data/card-sounds.json']:
            if route_path.endswith('.js'):
                body=('globalThis.GwentFullCatalog='+json.dumps(REGISTRY.cards(),ensure_ascii=False)+';globalThis.GwentRegistryRevision='+str(REGISTRY.revision)+';').encode('utf-8')
                self.send_response(200);self.send_header('Content-Type','text/javascript; charset=utf-8');self.send_header('Content-Length',str(len(body)));self.send_header('Cache-Control','no-store');self.end_headers();self.wfile.write(body)
            else:self.json_response(REGISTRY.voices())
            return
        if REGISTRY and (route_path.startswith('/media/') or route_path.startswith('/api/cards/file/')):
            try:
                value=unquote(route_path[len('/api/cards/file/'):] if route_path.startswith('/api/cards/file/') else route_path.lstrip('/'))
                target=REGISTRY.resolve(value,Path(value).suffix.lower() in ['.mp3','.wav'])
                body=target.read_bytes();self.send_response(200);self.send_header('Content-Type',mimetypes.guess_type(str(target))[0] or 'application/octet-stream');self.send_header('Content-Length',str(len(body)));self.send_header('X-Content-Type-Options','nosniff');self.send_header('Cache-Control','public, max-age=86400');self.end_headers();self.wfile.write(body)
            except (ValueError,OSError):self.send_error(404)
            return
        if urlsplit(self.path).path == '/api/game':
            try:
                query=parse_qs(urlsplit(self.path).query)
                document=GAME_STORE.read(int(query.get('after',[-1])[0]),float(query.get('wait',[0])[0]))
                self.json_response(player_document(document) if query.get('view')==['1'] else document)
            except (ValueError,RuntimeError) as error:self.json_response({'error':str(error)},400)
            return
        if urlsplit(self.path).path == '/api/health':
            self.json_response({**INDEX.health(), 'artworkAvailable': REGISTRY.has_artwork()})
            return
        route = unquote(urlsplit(self.path).path).lstrip('/') or 'index.html'
        if route == 'favicon.png' and not (ROOT / ASSETS[route]).is_file():
            route = 'companion-icon.svg'
        target = (ROOT / ASSETS.get(route, route)).resolve()
        audio_asset = route.startswith('Sounds/') and target.is_relative_to((ROOT / 'Sounds').resolve()) and target.suffix.lower() in {'.mp3', '.wav'}
        if route not in ASSETS and route != 'data/card-sounds.json' and not audio_asset and not (route.startswith('data/reference-images/') and target.is_relative_to(ROOT / 'data/reference-images')):
            self.send_error(404)
            return
        if not target.is_file():
            self.send_error(404)
            return
        body = target.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', 'application/manifest+json' if route=='manifest.webmanifest' else mimetypes.guess_type(route)[0] or 'application/octet-stream')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'public, max-age=86400' if audio_asset else 'no-store')
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def do_POST(self):
        if not self.desktop_authorized():
            self.send_error(403)
            return
        route = urlsplit(self.path).path
        if route == '/api/desktop/browser':
            if not getattr(self.server, 'desktop_session', None) or not getattr(self.server, 'browser_ticket_lock', None):
                self.send_error(403);return
            if self.headers.get('Content-Length', '0') != '0':
                self.close_connection = True;self.send_error(400);return
            ticket = secrets.token_urlsafe(32)
            with self.server.browser_ticket_lock:
                self.server.browser_ticket = (ticket, time.monotonic()+60)
            self.json_response({'ticket':ticket});return
        if route in ['/api/camera-settings','/api/cards/save','/api/cards/upload','/api/cards/reindex','/api/cards/reference-pack','/api/cards/voice-pack','/api/cards/artwork-pack','/api/cards/catalog-preview','/api/cards/catalog-pack','/api/cards/reference-profile','/api/vision/learn']:
            self.registry_post(route);return
        if route == '/api/game/action':
            try:
                origin=self.headers.get('Origin')
                if origin and urlsplit(origin).netloc!=self.headers.get('Host'):raise ValueError('Request must come from the game origin')
                if 'application/json' not in self.headers.get('Content-Type',''):raise ValueError('JSON required')
                length=int(self.headers.get('Content-Length','0'))
                if not 0<length<=1_000_000:raise ValueError('Command too large')
                request=json.loads(self.rfile.read(length))
                document=GAME_STORE.act(request['id'],request['action'])
                self.json_response(player_document(document) if request.get('viewOnly') is True else document)
            except (ValueError,KeyError,TypeError) as error:self.json_response({'error':str(error)},400)
            except (RuntimeError,OSError) as error:self.json_response({'error':'Game engine temporarily unavailable'},503)
            return
        if route == '/api/registry/duskworld':
            self.json_response({'cards': REGISTRY.cards() if REGISTRY else CARDS})
            return
        if route not in ('/api/vision/scan','/api/vision/track','/api/vision/calibrate','/api/vision/artwork'):
            self.send_error(404)
            return
        length = int(self.headers.get('Content-Length', '0'))
        if length <= 0 or length > 3_000_000:
            self.json_response({'error': 'Frame too large'}, 413)
            return
        # Drain the bounded body before replying. Closing while Safari is still
        # uploading can turn a recoverable 429 into a generic "Load failed".
        body = self.rfile.read(length)
        lock = ARTWORK_LOCK if route == '/api/vision/artwork' else LOCK
        if not lock.acquire(timeout=2):
            self.json_response({'error': 'Recognizer busy. Try again in a second.'}, 429)
            return
        try:
            request = json.loads(body)
            blob = base64.b64decode(request['image'].split(',', 1)[-1], validate=True)
            image = cv2.imdecode(np.frombuffer(blob, np.uint8), cv2.IMREAD_COLOR)
            if image is None or max(image.shape[:2]) > 1600:
                raise ValueError('Invalid frame')
            started = time.perf_counter()
            if route == '/api/vision/calibrate':
                result=orient_mat(image,request.get('corners'),request.get('layout','classic'))
            elif route == '/api/vision/track':
                reference_blob=base64.b64decode(request['reference'].split(',',1)[-1],validate=True)
                reference=cv2.imdecode(np.frombuffer(reference_blob,np.uint8),cv2.IMREAD_COLOR)
                if reference is None or max(reference.shape[:2])>1600:raise ValueError('Invalid board reference')
                result=track_mat(reference,image)
            else:
                reference=None
                if request.get('reference'):
                    reference_blob=base64.b64decode(request['reference'].split(',',1)[-1],validate=True)
                    reference=cv2.imdecode(np.frombuffer(reference_blob,np.uint8),cv2.IMREAD_COLOR)
                    if reference is None or max(reference.shape[:2])>1600:raise ValueError('Invalid board reference')
                if route == '/api/vision/artwork':
                    suggestions=artwork_lookup(image, reference)
                    revision=REGISTRY.revision if REGISTRY else 0
                    if request.get('previews') is True:
                        suggestions=sorted(suggestions,key=lambda hit:hit['inliers'],reverse=True)[:12]
                        cards={}
                        if REGISTRY:
                            with REGISTRY.lock:
                                revision=REGISTRY.revision
                                cards={c['id']:c for c in REGISTRY.cards()}
                        for hit in suggestions:
                            hit['preview']=artwork_preview(image,hit['polygon'])
                            card=cards.get(hit['cardId'])
                            if card:
                                fields=('id','name','nameEn','type','row','power','faction','description','descriptionEn','abilities','ability','weather','hero','agile','_editedName','_editedDescription')
                                hit['card']={key:card[key] for key in fields if key in card}
                    result = {'suggestions':suggestions,'revision':revision,
                              'referenceProfile':REGISTRY.reference_profile() if REGISTRY else 'all'}
                else:
                    recognizer = INDEX.for_scan()
                    if recognizer is None:
                        self.json_response({'error':'Updating the selected reference index'},503);return
                    scope=None if request.get('fullSearch') is True else recognition_scope(REGISTRY.cards() if REGISTRY else CARDS,GAME_STORE.read().get('state') if GAME_STORE else None)
                    settings = REGISTRY.camera_settings() if REGISTRY else {}
                    retail_art = settings.get('referenceProfile') == 'en' and settings['settings'].get('retail-art', False)
                    if retail_art and not recognizer.refs and recognizer.illustrations.count and recognizer.illustrations.matcher is None:
                        self.json_response({'error':'Updating the selected reference index'},503);return
                    found=recognizer.scan(image,reference,retail_art=retail_art,card_ids=scope['cardIds'] if scope else None,verify_known=request.get('verifyKnown',request.get('fullSearch') is not True) is not False)
                    if request.get('leaderZones'):
                        found.extend(recognizer.back_templates.scan(image, request['leaderZones'], found))
                    recognizer.last_profile['scopeFactions']=scope['factions'] if scope else []
                    result={'cards':found,'references':len(recognizer.refs),'profile':recognizer.last_profile,
                            'retailIllustrations':recognizer.illustrations.count if retail_art else 0,
                            'artworkAvailable':bool(REGISTRY and REGISTRY.has_artwork())}
            self.json_response({**result,'processingMs':round((time.perf_counter()-started)*1000)})
        except (ValueError, KeyError, cv2.error) as error:
            self.json_response({'error': str(error)}, 400)
        finally:
            lock.release()


def main():
    global GAME_STORE, REGISTRY, INDEX
    print('GWENT_STARTUP storage', flush=True)
    GAME_STORE=GameStore(os.environ.get('GWENT_STATE_DB',str(ROOT/'.tools/game.sqlite3')),ROOT)
    REGISTRY=RegistryStore(Path(os.environ.get('GWENT_STATE_DB',str(ROOT/'.tools/game.sqlite3'))).parent,ROOT,CARDS)
    print('GWENT_STARTUP media', flush=True)
    REGISTRY.import_bundled_packs()
    GAME_STORE.catalog_provider=REGISTRY.cards
    saved=GAME_STORE.read().get('state')
    if saved and any('decoyCovered' in c for c in saved.get('cards',[])+[c for cards in saved.get('cameraSlots',{}).values() for c in cards]):
        GAME_STORE.act('restore-card-counting-'+str(saved.get('gameId')),{'type':'restore-card-counting'})
    if saved and saved.get('phase')=='round-ended' and (saved.get('roundCarry') or {}).get('from')!=saved.get('round'):
        GAME_STORE.act('carry-v2-'+str(saved.get('gameId'))+'-'+str(saved.get('round')),{'type':'prepare-round-carry'})
    cv2.setNumThreads(int(os.environ.get('GWENT_THREADS', '2')))
    print('GWENT_STARTUP references', flush=True)
    print('Loading card references...', flush=True)
    INDEX = RecognitionIndex(REGISTRY, Recognizer, LOCK)
    host, port = os.environ.get('GWENT_HOST', '127.0.0.1'), int(os.environ.get('GWENT_PORT', '4176'))
    desktop_session = os.environ.get('GWENT_DESKTOP_SESSION')
    if desktop_session:
        host = '127.0.0.1'
    with ThreadingHTTPServer((host, port), Handler) as server:
        server.desktop_session = desktop_session
        server.browser_ticket_lock = threading.Lock()
        origin = f'http://{host}:{server.server_port}'
        print(f"Gwent recognition: {origin} ({INDEX.health()['references']} artworks)", flush=True)
        if desktop_session:
            def stop_on_parent_exit():
                # The launcher owns the stdin pipe. EOF also handles a crash.
                sys.stdin.buffer.read()
                server.shutdown()
            threading.Thread(target=stop_on_parent_exit, daemon=True).start()
            print('GWENT_READY '+origin, flush=True)
        try:
            server.serve_forever()
        finally:
            INDEX.close()
            GAME_STORE.close()
            REGISTRY.close()
