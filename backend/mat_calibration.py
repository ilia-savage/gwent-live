"""Initial board orientation from the printed layout, without a saved baseline."""
import cv2
import numpy as np


def orient_mat(image, corners, layout='classic'):
    if not isinstance(corners,list) or len(corners)!=4:
        raise ValueError('Mark all four corners of the mat')
    try:points=np.float32([[p['x'],p['y']] for p in corners])
    except (KeyError,TypeError,ValueError):raise ValueError('Invalid corners')
    if not np.isfinite(points).all() or (points<0).any() or (points>1).any() or not cv2.isContourConvex(points) or cv2.contourArea(points,oriented=True)<.01:
        raise ValueError('Corners must run clockwise without crossing')
    height,width=image.shape[:2]
    source=points*np.float32([width-1,height-1])
    if layout == 'retail-2025':
        return orient_retail(image, source, points)
    if layout != 'classic':
        raise ValueError('Unknown board layout')
    target=np.float32([[0,0],[479,0],[479,679],[0,679]])
    rows=[(.04,.177),(.177,.314),(.329,.466),(.505,.642),(.657,.794),(.809,.946)]
    results=[]
    for turns in range(4):
        ordered=np.roll(source,turns,axis=0)
        warp=cv2.warpPerspective(image,cv2.getPerspectiveTransform(ordered,target),(480,680))
        hsv=cv2.cvtColor(warp,cv2.COLOR_BGR2HSV)
        white=((hsv[:,:,1]<100)&(hsv[:,:,2]>145)).astype(np.float32)
        best=None
        for x in range(58,131):
            supports=[]
            for top,bottom in rows:
                y0,y1=int((top+.012)*680),int((bottom-.012)*680)
                # Cloth creases may bend an individual strip slightly.
                support=max(float(white[y0:y1,max(0,xx-2):xx+3].mean()) for xx in range(x-7,x+8,2))
                supports.append(support)
            ordered_scores=sorted(supports)
            score=float(np.mean(ordered_scores[:5]))
            if best is None or score>best['score']:best={'turns':turns,'score':score,'rows':sum(s>.28 for s in supports),'markerX':x/480}
        results.append(best)
    ranked=sorted(results,key=lambda item:item['score'],reverse=True)
    winner,runner=ranked[:2]
    reliable=winner['score']>.38 and winner['rows']>=5 and winner['score']-runner['score']>.16
    ordered=np.roll(points,winner['turns'],axis=0)
    bounds=None
    if reliable:
        warp=cv2.warpPerspective(image,cv2.getPerspectiveTransform(np.roll(source,winner['turns'],axis=0),target),(480,680))
        hsv=cv2.cvtColor(warp,cv2.COLOR_BGR2HSV)
        white=((hsv[:,:,1]<100)&(hsv[:,:,2]>145)).astype(np.uint8)
        center=int(np.argmax(white[20:650,58:141].mean(axis=0)))+58
        profile=(white[:,max(0,center-12):center+13].sum(axis=1)>=2).astype(np.uint8)
        profile=cv2.morphologyEx(profile[:,None],cv2.MORPH_CLOSE,np.ones((3,1),np.uint8)).ravel()
        starts=np.flatnonzero(np.diff(np.r_[0,profile,0].astype(np.int16))==1)
        ends=np.flatnonzero(np.diff(np.r_[0,profile,0].astype(np.int16))==-1)
        spans=[(int(a),int(b)) for a,b in zip(starts,ends) if 55<=b-a<=130 and a>10 and b<670]
        if len(spans)==6 and all(abs((a+b)/1360-(top+bottom)/2)<.075 for (a,b),(top,bottom) in zip(spans,rows)):
            bounds=[{'y':a/680+.003,'h':(b-a)/680-.006} for a,b in spans]
    # A continuous bright table edge is not six distinct printed horn strips.
    reliable=reliable and bounds is not None
    return {'reliable':bool(reliable),'turns':winner['turns'],'corners':[{'x':float(x),'y':float(y)} for x,y in ordered], 'score':round(winner['score'],3),'margin':round(winner['score']-runner['score'],3),'markers':winner['rows'],'rowBounds':bounds,'candidates':results}


def orient_retail(image, source, points):
    width, height = 680, 504
    target = np.float32([[0, 0], [width-1, 0], [width-1, height-1], [0, height-1]])
    # The four ruler bands are inside the shared weather slot's top/bottom
    # edges. The center divider and two rail edges reject sideways matches.
    ruler_bands = ((.409, .451), (.463, .490), (.510, .545), (.550, .584))

    def measure(turns):
        matrix = cv2.getPerspectiveTransform(np.roll(source, turns, axis=0), target)
        warp = cv2.warpPerspective(image, matrix, (width, height))
        gray = cv2.GaussianBlur(cv2.cvtColor(warp, cv2.COLOR_BGR2GRAY), (3, 3), 0).astype(np.float32)
        dy = np.abs(gray[4:] - gray[:-4])
        dx = np.abs(gray[:, 4:] - gray[:, :-4])

        def horizontal(x0, x1, y0, y1):
            strip = dy[round(y0*height)-2:round(y1*height)-2, round(x0*width):round(x1*width)]
            return np.percentile(strip, 35, axis=1).max()

        def rail(x):
            strip = dx[round(.20*height):round(.80*height), round((x-.027)*width)-2:round((x+.027)*width)-2]
            return np.percentile(strip, 35, axis=0).max()

        right = np.array([horizontal(.818, .949, lo, hi) for lo, hi in ruler_bands])
        left = np.array([horizontal(.036, .170, lo, hi) for lo, hi in ruler_bands])
        excess = right - left
        bands = np.count_nonzero((right > 5) & (excess > 3))
        # A mat with a dense design on both sides can produce several long
        # lines too. The inside of the retail weather slot is much quieter.
        asymmetric = np.median(left) < .42 * np.median(right)
        structure = horizontal(.35, .74, .473, .527) > 5 and min(rail(.210), rail(.789)) > 9
        return turns, float(np.median(excess)), bands >= 3 and asymmetric and structure

    ranked = sorted((measure(turns) for turns in range(4)), key=lambda result: result[1], reverse=True)
    (turns, score, structure), (_, runner, _) = ranked[:2]
    margin = score - runner
    return {
        'reliable': bool(structure and score >= 4 and margin >= 3),
        'turns': turns,
        'corners': [{'x': float(x), 'y': float(y)} for x, y in np.roll(points, turns, axis=0)],
        'score': round(score, 3),
        'margin': round(margin, 3),
    }
