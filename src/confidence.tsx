import React, { useMemo } from 'react';
import { assessTracking, issueNames } from './quality';
import type { Clip } from './tracking';

export function TrackingConfidence({clip,onSeek}:{clip:Clip;onSeek:(absolute:number)=>void}) {
  const quality=useMemo(()=>assessTracking(clip),[clip]);
  const issues=quality.issues.slice().sort((a,b)=>a.start-b.start);
  return <section className="tracking-confidence" aria-labelledby="confidence-title">
    <h3 id="confidence-title">Tracking visibility</h3>
    <p>Hips visible in {Math.round(quality.hipCoverage*100)}% of the clip · Both shoes visible in {Math.round(quality.footCoverage*100)}%.</p>
    {clip.trackingVerified===false && <p className="report-notice">The jumper’s identity has not been verified for this track. Review the provisional overlay before using technique feedback.</p>}
    {issues.length?<details><summary>{issues.length} sections to check</summary><ul>
      {issues.slice(0,20).map((issue,index)=><li key={index}><button onClick={()=>onSeek(issue.start)}>{issueNames[issue.kind]} · {issue.start.toFixed(2)}–{issue.end.toFixed(2)} s</button></li>)}
      {issues.length>20 && <li>Showing the first 20 sections.</li>}
    </ul></details>:<p>No sustained visibility gaps were detected. Check that the wireframe follows the jumper in the replay.</p>}
  </section>;
}
export function ConfidenceTimeline({clip,min,max,offset,onSeek}:{clip:Clip;min:number;max:number;offset:number;onSeek:(relative:number)=>void}) {
  const quality=useMemo(()=>assessTracking(clip),[clip]);
  if(max<=min)return null;
  return <div className="confidence-timeline" aria-label="Tracking visibility timeline">
    {quality.issues.map((issue,index)=>{
      const start=Math.max(min,issue.start-offset),end=Math.min(max,issue.end-offset);
      if(end<=start)return null;
      return <button key={index} className={issue.kind==='movement'?'movement':''}
        style={{left:100*(start-min)/(max-min)+'%',width:Math.max(.3,100*(end-start)/(max-min))+'%'}}
        aria-label={issueNames[issue.kind]+' at '+issue.start.toFixed(2)+' seconds'}
        title={issueNames[issue.kind]} onClick={()=>onSeek(start)} />;
    })}
  </div>;
}
