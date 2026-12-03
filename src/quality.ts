import { visible, type Clip, type Frame, type Point } from './tracking';

export type TrackingIssue = { start:number; end:number; kind:'hips'|'feet'|'movement' };
export type TrackingQuality = { hipCoverage:number; footCoverage:number; issues:TrackingIssue[] };
export function inside(point?:Point): point is Point {
  return visible(point) && point.x>.01 && point.x<.99 && point.y>.01 && point.y<.99;
}
function hips(frame:Frame) {
  const p=frame.points;
  return inside(p[23]) && inside(p[24]) ? {x:(p[23].x+p[24].x)/2,y:(p[23].y+p[24].y)/2} : null;
}
export function assessTracking(clip:Clip):TrackingQuality {
  if(!clip.frames.length)return {hipCoverage:0,footCoverage:0,issues:[
    {start:0,end:clip.duration,kind:'hips'},{start:0,end:clip.duration,kind:'feet'},
  ]};
  let hipTime=0,footTime=0,total=0;
  const issues:TrackingIssue[]=[];
  const fallback=clip.frames.length>1?clip.frames[1].time-clip.frames[0].time:1/60;
  let previous:ReturnType<typeof hips>=null;
  let previousTime=0;
  for(let i=0;i<clip.frames.length;i++) {
    const frame=clip.frames[i];
    const end=Math.min(clip.duration,clip.frames[i+1]?.time??frame.time+fallback);
    const dt=Math.max(0,end-frame.time);
    total+=dt;
    const center=hips(frame);
    const feet=[27,28,31,32].every(index=>inside(frame.points[index]));
    if(center)hipTime+=dt;
    if(feet)footTime+=dt;
    const kinds:TrackingIssue['kind'][]=[];
    if(!center)kinds.push('hips');
    if(!feet)kinds.push('feet');
    if(center && previous && frame.time-previousTime<.12) {
      const displacement=Math.hypot(center.x-previous.x,center.y-previous.y);
      if(displacement>Math.max(.065,(frame.time-previousTime)*1.8))kinds.push('movement');
    }
    for(const kind of kinds) {
      const last=issues.findLast(issue=>issue.kind===kind);
      if(last && frame.time-last.end<fallback*.55) last.end=end;
      else issues.push({start:frame.time,end,kind});
    }
    previous=center;previousTime=frame.time;
  }
  return {
    hipCoverage:total?hipTime/total:0,
    footCoverage:total?footTime/total:0,
    issues:issues.filter(issue=>issue.kind==='movement'||issue.end-issue.start>=Math.max(.06,fallback*1.5)),
  };
}
export function bodyTrackingUnclearNear(clip:Clip,start:number,end:number) {
  return assessTracking(clip).issues.some(issue=>(issue.kind==='movement'||issue.kind==='hips') && issue.start<=end && issue.end>=start);
}
export const issueNames:Record<TrackingIssue['kind'],string>={
  hips:'Hips unclear',feet:'Shoes unclear',movement:'Abrupt landmark movement',
};
