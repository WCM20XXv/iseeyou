"""Process the extracted UCF101 BasketballDunk set into a static replay library.
Model output is a proposed track and alignment. Reviewed event times are kept
separately in dataset-review.json so reruns cannot silently overwrite them.
"""
import os
os.environ['TF_CPP_MIN_LOG_LEVEL'] = '3'
from pathlib import Path
import json, math, sys, csv
import cv2
import numpy as np
import mediapipe as mp
from mediapipe.tasks.python import vision
from mediapipe.tasks.python.core.base_options import BaseOptions
from concurrent.futures import ProcessPoolExecutor, as_completed

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'dist' / 'dataset'
MODEL = '/private/tmp/jump-pose-full.task'
_REVIEW_FILE = ROOT/'scripts'/'dataset-review.json'  # local only, not committed (UCF101-derived)
REVIEWS = json.loads(_REVIEW_FILE.read_text()) if _REVIEW_FILE.exists() else {}
BODY = [0,11,12,13,14,15,16,23,24,25,26,27,28,29,30,31,32]

def coord(points, a, b=None):
    p = points[a]
    if not p or p.get('visibility',0) < .5: return None
    if b is None: return np.array([p['x'],p['y']])
    q = coord(points,b)
    return (np.array([p['x'],p['y']])+q)/2 if q is not None else None

def process(path):
    target = DATA / 'poses' / (path.stem + '.json')
    if target.exists(): return json.loads(target.read_text())['summary']
    capture = cv2.VideoCapture(str(path))
    fps = capture.get(cv2.CAP_PROP_FPS)
    width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
    if not fps or not width or not height: raise ValueError('Cannot decode '+path.name)
    options = vision.PoseLandmarkerOptions(base_options=BaseOptions(model_asset_path=MODEL),
        running_mode=vision.RunningMode.VIDEO, num_poses=4,
        min_pose_detection_confidence=.35, min_pose_presence_confidence=.35,
        min_tracking_confidence=.4)
    tracks = []
    raw = []
    index = 0
    area = REVIEWS.get(path.stem,{}).get('area',(0,0,1,1))
    x,y,w,h = area
    try:
        with vision.PoseLandmarker.create_from_options(options) as detector:
            while True:
                ok, bgr = capture.read()
                if not ok: break
                crop = bgr[int(y*height):int((y+h)*height),int(x*width):int((x+w)*width)]
                if max(crop.shape[:2]) < 480:
                    crop = cv2.resize(crop, None, fx=480/max(crop.shape[:2]),fy=480/max(crop.shape[:2]),interpolation=cv2.INTER_CUBIC)
                result = detector.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB,
                    data=np.ascontiguousarray(cv2.cvtColor(crop,cv2.COLOR_BGR2RGB))), round(index*1000/fps))
                poses = []
                for pose in result.pose_landmarks:
                    points = [None]*33
                    for j in BODY:
                        p = pose[j]
                        points[j] = {'x':round(x+p.x*w,4),'y':round(y+p.y*h,4),
                                     'visibility':round(p.visibility,3)}
                    center = coord(points,23,24)
                    shoulder = coord(points,11,12)
                    if center is not None and shoulder is not None:
                        size = float(np.linalg.norm((center-shoulder)*[width/height,1]))
                        if size > .025: poses.append((points,center,size))
                available = set(range(len(poses)))
                # Match body center and scale to each track, with a short gap allowance.
                edges = []
                for ti, track in enumerate(tracks):
                    if index-track['last'] > max(4,fps*.25): continue
                    for pi,(points,center,size) in enumerate(poses):
                        distance = float(np.linalg.norm((center-track['center'])*[width/height,1]))
                        scale = abs(math.log(size/track['size']))
                        if distance < max(.16,track['size']*1.2) and scale < .7:
                            edges.append((distance+scale*.06,ti,pi))
                used = set()
                for _,ti,pi in sorted(edges):
                    if ti in used or pi not in available: continue
                    points,center,size = poses[pi]
                    tracks[ti].update(center=center,size=size,last=index)
                    tracks[ti]['frames'][index]=points
                    used.add(ti);available.remove(pi)
                for pi in available:
                    points,center,size = poses[pi]
                    tracks.append({'center':center,'size':size,'last':index,'frames':{index:points}})
                raw.append(index)
                index+=1
    finally:
        capture.release()
    duration=index/fps

    def best_arc(track):
        entries=[]
        for i,p in track['frames'].items():
            hips=coord(p,23,24);shoulders=coord(p,11,12)
            if hips is None or shoulders is None: continue
            entries.append((i,float(hips[1]),float(np.linalg.norm((hips-shoulders)*[width/height,1]))))
        if len(entries)<max(10,fps*.5): return None
        best=None
        for at,(i,hip,size) in enumerate(entries):
            before=[e for e in entries[:at] if .08<=(i-e[0])/fps<=1.0]
            after=[e for e in entries[at+1:] if .08<=(e[0]-i)/fps<=1.0]
            if not before: continue
            pre=max(before,key=lambda e:e[1])
            rise=pre[1]-hip
            # Favor a rise with a visible return, a raised wrist, and continuity.
            fall=max([e[1]-hip for e in after],default=0)
            points=track['frames'][i]
            wrists=[coord(points,j) for j in [15,16]]
            overhead=any(p is not None and p[1]<hip-size*.8 for p in wrists)
            continuity=len([e for e in entries if pre[0]<=e[0]<=i])/max(1,i-pre[0]+1)
            score=(max(0,rise)/max(.05,size)) * (.55+min(max(fall,0)/max(rise,.001),1)*.45) * continuity
            if not overhead: score*=.5
            if best is None or score>best['score']:
                best={'score':score,'apex':i,'low':pre[0],'rise':rise,'size':size}
        return best

    scored=[(best_arc(track),track) for track in tracks]
    scored=[(arc,track) for arc,track in scored if arc]
    if scored:
        arc, selected = max(scored,key=lambda item:item[0]['score'])
        selected_frames=selected['frames']
        apex=arc['apex']/fps
        # Estimate takeoff/landing from feet leaving their local pre-jump level.
        foots=[]
        for i,p in selected_frames.items():
            pts=[coord(p,j) for j in [27,28,31,32]]
            ys=[v[1] for v in pts if v is not None and 0<v[1]<1]
            if ys: foots.append((i,max(ys)))
        pre=[f for f in foots if arc['low']<=f[0]<arc['apex']]
        ground=max([f[1] for f in pre],default=0)
        takeoff=None;landing=None
        if pre and arc['rise']>.03:
            margin=max(.018,arc['size']*.18)
            for j,(i,fy) in enumerate(pre):
                if fy<ground-margin and i>arc['low']:
                    takeoff=max(0,(i-1)/fps);break
            if takeoff is not None:
                for i,fy in foots:
                    if i>arc['apex'] and fy>=ground-margin:
                        landing=i/fps;break
            if landing is not None and not .12<landing-takeoff<1.15: landing=None
        frames=[{'time':round(i/fps,5),'points':selected_frames.get(i,[])} for i in range(index)]
        hips=sum(coord(frame['points'],23,24) is not None for frame in frames if len(frame['points'])>24)
        quality=round(hips/max(index,1),3)
        if takeoff is None: takeoff=arc['low']/fps
        summary={'id':path.stem,'name':path.name,'group':path.stem.split('_')[2],
          'duration':round(duration,4),'fps':round(fps,4),'width':width,'height':height,
          'takeoff':round(takeoff,4),'landing':None if landing is None else round(landing,4),
          'apex':round(apex,4),'coverage':quality,'trackCount':len(tracks),
          'status':'estimated' if quality>=.65 and arc['score']>=.35 else 'limited',
          'note':'Automatic athlete selection and event estimates need review.'}
    else:
        frames=[{'time':round(i/fps,5),'points':[]} for i in range(index)]
        summary={'id':path.stem,'name':path.name,'group':path.stem.split('_')[2],
          'duration':round(duration,4),'fps':round(fps,4),'width':width,'height':height,
          'takeoff':0,'landing':None,'apex':None,'coverage':0,'trackCount':len(tracks),
          'status':'failed','note':'No continuous jump track found. Video is available for manual review.'}
    target.write_text(json.dumps({'summary':summary,'frames':frames},separators=(',',':')))
    return summary

def main():
    files=sorted((DATA/'videos').glob('*.mp4'))
    workers=int(sys.argv[1]) if len(sys.argv)>1 else 2
    results=[]
    with ProcessPoolExecutor(max_workers=workers) as pool:
        future={pool.submit(process,p):p for p in files}
        for done in as_completed(future):
            path=future[done]
            try:
                result=done.result();results.append(result)
                print(f"{len(results)}/{len(files)} {path.stem} {result['status']} coverage={result['coverage']}",flush=True)
            except Exception as error:
                print('FAILED '+path.name+' '+str(error),flush=True)
    for result in results:
        review = REVIEWS.get(result['id'],{})
        if 'takeoff' in review:
            result.update({key:value for key,value in review.items() if key != 'area'})
        if review.get('suppressPose'):
            posefile=DATA/'poses'/(result['id']+'.json')
            pose=json.loads(posefile.read_text())
            for frame in pose['frames']: frame['points']=[]
            pose['summary'].update(result)
            posefile.write_text(json.dumps(pose,separators=(',',':')))
        result.setdefault('trackingVerified', False)
        result.setdefault('eventReview', 'none' if result['status'] == 'failed' else 'estimated')
        if result['status'] == 'failed' and result['eventReview'] == 'none':
            result['landing'] = None
            result['note'] = 'No reliable athlete track or takeoff alignment. Video retained for manual review.'
    (DATA/'index.json').write_text(json.dumps(sorted(results,key=lambda r:r['id']),indent=2))
    fields=['id','duration','fps','width','height','coverage','status','eventReview','trackingVerified','penultimate','plant','takeoff','landing','note']
    with (DATA/'alignment-report.csv').open('w',newline='') as report:
        writer=csv.DictWriter(report,fieldnames=fields,extrasaction='ignore')
        writer.writeheader();writer.writerows(sorted(results,key=lambda r:r['id']))
    print('Saved '+str(len(results))+' library records',flush=True)
if __name__=='__main__': main()
