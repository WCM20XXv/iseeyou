import { visible, type Clip, type Frame, type Point } from './tracking';

export type EventName = 'penultimate' | 'plant' | 'takeoff' | 'landing';
export type JumpSuggestions = {
  penultimate: number | null; plant: number | null; takeoff: number | null;
  landing: number | null; apex: number | null; reason: string;
};
type Sample = {time:number; hip:number; size:number; left:Point; right:Point};
const empty = (reason: string): JumpSuggestions => ({
  penultimate:null,plant:null,takeoff:null,landing:null,apex:null,reason,
});
function inView(point?: Point): point is Point {
  return visible(point) && (point.visibility ?? 1) >= .65 &&
    point.x > .015 && point.x < .985 && point.y > .015 && point.y < .985;
}
function sample(frame: Frame): Sample | null {
  const p=frame.points;
  if (![p[11],p[12],p[23],p[24],p[27],p[28],p[31],p[32]].every(inView)) return null;
  const hip=(p[23].y+p[24].y)/2;
  const shoulder=(p[11].y+p[12].y)/2;
  if (hip-shoulder < .035) return null;
  return {time:frame.time,hip,size:hip-shoulder,
    left:p[31].y >= p[27].y ? p[31] : p[27],
    right:p[32].y >= p[28].y ? p[32] : p[28]};
}
const bottom = (s: Sample) => Math.max(s.left.y,s.right.y);

type Candidate = {result:JumpSuggestions & {takeoff:number;landing:number;apex:number};score:number};
const shortOfFrames='Keep both shoes, hips, and shoulders visible through takeoff and landing.';
const noFlight='A complete flight with visible foot contact could not be identified. Mark clear events manually; keep hidden events unmarked.';

/** Every flight that passes the visibility and shape gates, possibly several per flight (one per hip peak). */
function candidates(clip: Pick<Clip,'frames'|'duration'>): Candidate[] | null {
  const samples=clip.frames.map(sample);
  const valid=samples.filter((s):s is Sample=>s!==null);
  if (valid.length < 12) return null;
  const step=clip.frames.length>1 ? clip.frames[1].time-clip.frames[0].time : 1/60;
  const maxGap=Math.max(.055,step*1.7);
  const found: Candidate[]=[];
  for (let apex=1;apex<valid.length-1;apex++) {
    const peak=valid[apex];
    if (peak.hip>valid[apex-1].hip || peak.hip>valid[apex+1].hip) continue;
    const before=valid.filter(s=>peak.time-s.time>=.12 && peak.time-s.time<=.9);
    const after=valid.filter(s=>s.time-peak.time>=.12 && s.time-peak.time<=.9);
    if (before.length<3 || after.length<3) continue;
    const pre=before.reduce((a,b)=>bottom(a)>bottom(b)?a:b);
    const post=after.reduce((a,b)=>bottom(a)>bottom(b)?a:b);
    if (peak.hip>pre.hip-peak.size*.22 || peak.hip>post.hip-peak.size*.22) continue;
    if (post.time-pre.time>1.6) continue;
    const segment=valid.filter(s=>s.time>=pre.time && s.time<=post.time);
    if (segment.some((s,i)=>i>0 && s.time-segment[i-1].time>maxGap)) continue;
    const ground=(s:Sample)=>bottom(pre)+(bottom(post)-bottom(pre))*(s.time-pre.time)/(post.time-pre.time);
    const margin=Math.max(.008,peak.size*.08);
    if (ground(peak)-bottom(peak)<Math.max(.025,peak.size*.22)) continue;
    const peakIndex=segment.findIndex(s=>s.time===peak.time);
    let start=peakIndex,end=peakIndex;
    while(start>0 && ground(segment[start])-bottom(segment[start])>margin) start--;
    while(end<segment.length-1 && ground(segment[end])-bottom(segment[end])>margin) end++;
    // The transition must be bracketed by visible grounded feet.
    if (start===peakIndex || end===peakIndex) continue;
    const takeoff=segment[start+1].time,landing=segment[end].time;
    if (landing-takeoff<.16 || landing-takeoff>1.2) continue;
    const contactWindow=valid.filter(s=>s.time>=takeoff-.85 && s.time<takeoff);
    const contacts: {time:number;leg:'left'|'right'}[]=[];
    for (const leg of ['left','right'] as const) {
      let airAt: number | null=null,contactAt:number|null=null,consecutive=0;
      for (let i=0;i<contactWindow.length;i++) {
        const s=contactWindow[i];
        if (i>0 && s.time-contactWindow[i-1].time>maxGap) {airAt=null;contactAt=null;consecutive=0;}
        const grounded=Math.abs(s[leg].y-ground(s))<=margin*1.6;
        if (!grounded) {
          if (contactAt!==null && consecutive>=2) contacts.push({time:contactAt,leg});
          airAt ??= s.time;contactAt=null;consecutive=0;
        } else {
          if (airAt!==null && s.time-airAt>=.06) contactAt ??= s.time;
          if (contactAt!==null) consecutive++;
        }
      }
      if (contactAt!==null && consecutive>=2) contacts.push({time:contactAt,leg});
    }
    contacts.sort((a,b)=>a.time-b.time);
    const last=contacts.filter(c=>c.time<takeoff-.025 && takeoff-c.time<.45).at(-1);
    const prior=last ? contacts.filter(c=>c.leg!==last.leg && c.time<last.time-.03).at(-1) : null;
    const score=(ground(peak)-bottom(peak))/peak.size;
    found.push({score,result:{
      penultimate:prior?.time??null,plant:last?.time??null,takeoff,landing,apex:peak.time,
      reason:'Suggestions use visible shoe movement and the hip rise in a fixed side view. Check each event before confirming.',
    }});
  }
  return found;
}

/**
 * Every separate jump in a clip, in time order. Overlapping candidates from the
 * same flight are merged by keeping the clearest one. Contact markers are
 * dropped when they fall inside the previous jump's flight.
 */
export function findJumps(clip: Pick<Clip,'frames'|'duration'>): (JumpSuggestions & {takeoff:number;landing:number;apex:number})[] {
  const found=candidates(clip);
  if (!found) return [];
  const kept: Candidate[]=[];
  for (const candidate of [...found].sort((a,b)=>b.score-a.score)) {
    const {takeoff,landing}=candidate.result;
    if (kept.some(other=>takeoff<other.result.landing+.05 && landing>other.result.takeoff-.05)) continue;
    kept.push(candidate);
  }
  const jumps=kept.map(candidate=>candidate.result).sort((a,b)=>a.takeoff-b.takeoff);
  return jumps.map((jump,index)=>{
    const previous=index>0?jumps[index-1].landing:-Infinity;
    const penultimate=jump.penultimate!=null && jump.penultimate>previous ? jump.penultimate : null;
    const plant=jump.plant!=null && jump.plant>previous ? jump.plant : null;
    return {...jump,plant,penultimate:plant===null?null:penultimate};
  });
}

/**
 * Conservative image-space suggestions for a fixed side view, never confirmed markers.
 * With `near`, picks the jump whose flight is closest to that time (for clips holding a set of jumps);
 * otherwise the clearest jump in the clip.
 */
export function suggestJumpEvents(clip: Pick<Clip,'frames'|'duration'>, near?: number | null): JumpSuggestions {
  const found=candidates(clip);
  if (!found) return empty(shortOfFrames);
  if (!found.length) return empty(noFlight);
  if (near!=null) {
    const distance=(jump:JumpSuggestions & {takeoff:number;landing:number})=>
      near<jump.takeoff?jump.takeoff-near:near>jump.landing?near-jump.landing:0;
    return findJumps(clip).reduce((a,b)=>distance(b)<distance(a)?b:a);
  }
  return found.reduce((a,b)=>b.score>a.score?b:a).result;
}

export function eventIsReviewed(clip: Clip, event: EventName) {
  if (clip[event] == null) return false;
  if (clip.reviewedEvents) return clip.reviewedEvents.includes(event);
  return clip.confirmed!==false && clip.alignment!=='estimated' && clip.alignment!=='none';
}

export function updateJumpEvent(clip: Clip, kind: EventName, time: number): Clip {
  if (!Number.isFinite(time) || time<0 || time>=clip.duration) throw Error('Choose a frame inside this clip.');
  const next: Clip={...clip,[kind]:time};
  if (kind==='takeoff') {
    next.confirmed=true;
    next.alignment='reviewed';
    if (next.penultimate!=null && next.penultimate>=time) next.penultimate=null;
    if (next.plant!=null && next.plant>=time) next.plant=null;
    if (next.landing!=null && next.landing<=time) next.landing=null;
  }
  const ordered=(['penultimate','plant','takeoff','landing'] as const)
    .filter(event=>event!=='takeoff' || next.confirmed!==false)
    .map(event=>next[event]).filter((value):value is number=>value!=null);
  if (ordered.some((value,index)=>index>0 && value<=ordered[index-1]))
    throw Error('Markers must follow this order: second-to-last contact, final plant, takeoff, then landing.');
  const reviewed=clip.reviewedEvents ??
    (['penultimate','plant','takeoff','landing'] as const).filter(event=>eventIsReviewed(clip,event));
  next.reviewedEvents=[...new Set([...reviewed,kind])].filter(event=>next[event]!=null);
  return next;
}

export function applyJumpSuggestions(clip: Clip): Clip {
  const suggestions=suggestJumpEvents(clip,clip.jumps?.length ? clip.jumps[clip.activeJump ?? 0]?.suggestions.apex : null);
  const reviewed=(['penultimate','plant','takeoff','landing'] as const).filter(event=>eventIsReviewed(clip,event));
  let next:Clip={...clip,suggestions,reviewedEvents:reviewed};
  for (const event of ['penultimate','plant','landing'] as const) {
    if(!reviewed.includes(event)) next[event]=null;
  }
  if(!reviewed.includes('takeoff')) {
    const candidate=suggestions.takeoff;
    const earlier=reviewed.filter(event=>event==='plant' || event==='penultimate').map(event=>clip[event]!);
    const later=reviewed.includes('landing') ? clip.landing : null;
    const fits=candidate!==null && earlier.every(time=>time<candidate) && (later===null || candidate<later);
    next.takeoff=fits?candidate!:0;
    next.confirmed=fits;
    next.alignment=fits?'estimated':'none';
    if(candidate!==null && !fits) next.suggestions={...suggestions,reason:'The takeoff suggestion conflicts with a checked contact marker. Set takeoff manually or correct that contact.'};
  }
  for(const event of ['plant','penultimate','landing'] as const) {
    if(reviewed.includes(event) || suggestions[event]===null)continue;
    const trial={...next,[event]:suggestions[event]};
    const ordered=(['penultimate','plant','takeoff','landing'] as const)
      .filter(key=>key!=='takeoff' || trial.confirmed!==false)
      .map(key=>trial[key]).filter((value):value is number=>value!=null);
    if(ordered.every((value,index)=>index===0 || value>ordered[index-1])) next=trial;
  }
  return next;
}

export function clearJumpEvent(clip: Clip, event: EventName): Clip {
  const reviewed=clip.reviewedEvents ??
    (['penultimate','plant','takeoff','landing'] as const).filter(key=>eventIsReviewed(clip,key));
  const next:Clip={...clip,reviewedEvents:reviewed.filter(key=>key!==event)};
  if(event==='takeoff') {
    next.takeoff=0;next.confirmed=false;next.alignment='none';
  } else next[event]=null;
  return next;
}
