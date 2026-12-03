import { assessTracking } from '../src/quality';
import assert from 'node:assert/strict';
import { suggestJumpEvents, updateJumpEvent, eventIsReviewed, applyJumpSuggestions, clearJumpEvent, findJumps } from '../src/events';
import { withJumps, selectJump, summarizeSet } from '../src/sets';
import { demoSet } from '../src/tracking';
import { jumpMeasurements, measuredDifferences } from '../src/report';
import type { Clip, Frame, Point } from '../src/tracking';
import { coachJump, type TakeoffType } from '../src/coaching';
import { createLiveJumpDetector } from '../src/livejump';
import { measureReach, imperial, inches, feetPerSecond } from '../src/reach';
import { buildPlan, planText } from '../src/plan';
import { judgeDunk, ballColourShare, rimZones } from '../src/dunk';

function fixture({fps=60,flight=.6,oneFoot=false,hidden=false,standing=false}={}): Clip {
  const takeoff=1,landing=takeoff+flight;
  const frames: Frame[]=Array.from({length:Math.round(2.5*fps)},(_,index)=>{
    const time=index/fps;
    const airborne=standing?0:Math.max(0,Math.min(flight,time-takeoff));
    const rise=standing?0:1.5*airborne*(flight-airborne);
    const points: Point[]=Array.from({length:33},()=>({x:.5,y:.5,visibility:.99}));
    points[11]={x:.46,y:.35-rise};points[12]={x:.54,y:.35-rise};
    points[23]={x:.47,y:.55-rise};points[24]={x:.53,y:.55-rise};
    for(const side of [0,1]) {
      points[25+side]={x:.48+side*.04,y:.67-rise};
      const footRise=oneFoot && side===1?0:rise;
      points[27+side]={x:.47+side*.06,y:.82-footRise};
      points[31+side]={x:.48+side*.06,y:.84-footRise};
      if(hidden && time>.9 && time<1.16)points[31+side].visibility=.1;
    }
    return {time,points};
  });
  return {name:'fixture',url:'fixture',duration:2.5,frames,width:1000,height:1000,takeoff:0,landing:null,confirmed:false};
}
for(const fps of [25,30,60]) {
  const clip=fixture({fps});
  const result=suggestJumpEvents(clip);
  assert.ok(result.takeoff!==null && Math.abs(result.takeoff-1)<.08,JSON.stringify(result));
  assert.ok(result.landing!==null && Math.abs(result.landing-1.6)<.08,JSON.stringify(result));
  assert.equal(result.plant,null,'Standing start must not invent a plant contact');
}
assert.equal(suggestJumpEvents(fixture({standing:true})).takeoff,null);
assert.equal(suggestJumpEvents(fixture({oneFoot:true})).takeoff,null,'One lifted leg is not a jump');
assert.equal(suggestJumpEvents(fixture({hidden:true})).takeoff,null,'Missing feet must not invent contact');
let clip=fixture();
clip=updateJumpEvent(clip,'plant',.8);
assert.equal(clip.plant,.8,'A plant can be marked before takeoff is known');
clip=updateJumpEvent(clip,'takeoff',1);
clip=updateJumpEvent(clip,'landing',1.6);
assert.ok(eventIsReviewed(clip,'landing'));
assert.throws(()=>updateJumpEvent(clip,'plant',1.2),/order/);
const moved=updateJumpEvent(clip,'takeoff',1.7);
assert.equal(moved.landing,null);
assert.equal(eventIsReviewed(moved,'landing'),false);
const report=jumpMeasurements(clip);
assert.ok(Math.abs(report.find(m=>m.key==='rise')!.value!-44.129925)<.0001);
const suggested={...clip,alignment:'estimated' as const,reviewedEvents:[]};
assert.equal(jumpMeasurements(suggested).find(m=>m.key==='flight')!.reviewed,false);
assert.equal(measuredDifferences(report,jumpMeasurements(suggested)).length,0,'Unreviewed events cannot generate coaching differences');
assert.equal(jumpMeasurements({...clip,trackingVerified:false}).find(m=>m.key==='bottom')!.value,null);
console.log('Jump detection, 25/30/60 fps, missing feet, marker ordering, timing math, and coaching gates passed');

const running=fixture();
for(const frame of running.frames) {
  if(frame.time<1) {
    if(frame.time<.65){frame.points[27].y-=.05;frame.points[31].y-=.05;}
    if(frame.time>.7 && frame.time<.82){frame.points[28].y-=.06;frame.points[32].y-=.06;}
  }
}
const run=suggestJumpEvents(running);
assert.ok(run.plant!==null && Math.abs(run.plant-.82)<.04,JSON.stringify(run));
assert.ok(run.penultimate!==null && Math.abs(run.penultimate-.65)<.04,JSON.stringify(run));
const checked=updateJumpEvent(fixture(),'takeoff',1.02);
const filled=applyJumpSuggestions(checked);
assert.equal(filled.takeoff,1.02);
assert.ok(eventIsReviewed(filled,'takeoff'));
assert.ok(filled.landing!==null);
assert.equal(eventIsReviewed(filled,'landing'),false);
console.log('Running final-contact proposals and preservation of reviewed markers passed');

const cleared=clearJumpEvent(clip,'landing');
assert.equal(cleared.landing,null);
assert.equal(eventIsReviewed(cleared,'landing'),false);
const unknown=clearJumpEvent(clip,'takeoff');
assert.equal(unknown.confirmed,false);
assert.equal(jumpMeasurements(unknown).find(m=>m.key==='flight')!.value,null);
console.log('Clearing a marker withdraws dependent measurements');

const incompatible=applyJumpSuggestions(updateJumpEvent(fixture(),'plant',1.2));
assert.equal(incompatible.plant,1.2);
assert.equal(incompatible.confirmed,false,'A proposal cannot contradict a checked contact');
console.log('Conflicting suggestions preserve checked events and withhold alignment');

const clearTrack=fixture();
assert.equal(assessTracking(clearTrack).hipCoverage,1);
assert.equal(assessTracking(clearTrack).footCoverage,1);
const gap=fixture();
for(const frame of gap.frames)if(frame.time>.6&&frame.time<1)frame.points[31].visibility=.1;
const quality=assessTracking(gap);
assert.ok(quality.footCoverage<.9);
assert.equal(quality.hipCoverage,1);
assert.ok(quality.issues.some(issue=>issue.kind==='feet'&&issue.end-issue.start>.3));
const switched=fixture();
for(const index of [23,24])switched.frames[55].points[index].x+=.3;
assert.ok(assessTracking(switched).issues.some(issue=>issue.kind==='movement'));
const badBody={...switched,takeoff:1,landing:1.6,confirmed:true,alignment:'reviewed' as const};
assert.equal(jumpMeasurements(badBody).find(m=>m.key==='bottom')!.value,null,'Abrupt motion withholds body-derived metrics');
console.log('Visibility gaps, sudden landmark movement, and affected measurement gates passed');

// Technique coaching
{
  const base=()=>{let c=fixture();c=updateJumpEvent(c,'takeoff',1);return updateJumpEvent(c,'landing',1.6);};
  const ids=(c:Clip,type:TakeoffType='standing')=>Object.fromEntries(coachJump(c,type).findings.map(f=>[f.id,f]));
  assert.deepEqual(coachJump(null).findings,[]);
  const unchecked=coachJump({...fixture(),takeoff:1,confirmed:true,alignment:'estimated',reviewedEvents:[]});
  assert.equal(unchecked.findings.length,0,'Suggested markers cannot produce coaching');
  assert.equal(unchecked.locked.length,1);

  const stiff=ids(base());
  assert.equal(stiff.arms.kind,'fix');assert.match(stiff.arms.title,/Little arm swing/);
  assert.match(stiff.depth.title,/Shallow/);
  assert.match(stiff.landing.title,/Stiff landing/);
  assert.equal(stiff.contact,undefined,'A standing jump has no plant contact feedback');

  const swing=(center:number)=>{
    const c=base();
    for(const frame of c.frames) {
      const lift=.3*Math.max(0,Math.min(1,(frame.time-(center-.1))/.2));
      for(const side of [0,1])frame.points[15+side]={x:.5,y:frame.points[11].y+.25-lift,visibility:.99};
    }
    return c;
  };
  assert.equal(ids(swing(.9)).arms.kind,'keep');
  assert.match(ids(swing(1.06)).arms.title,/late/);
  assert.match(ids(swing(.55)).arms.title,/early/);

  const bent=base();
  for(const frame of bent.frames)if(frame.time>.6 && frame.time<1)for(const side of [0,1])frame.points[25+side].x+=.1;
  assert.equal(ids(bent).depth.kind,'keep','About 100° is a useful standing knee bend');
  assert.match(ids(bent,'one-foot').depth.title,/collapses/);
  assert.ok(coachJump(bent,'unknown').locked.some(reason=>/takeoff type/.test(reason)));
  for(const frame of bent.frames)if(frame.time>1.6 && frame.time<2)for(const side of [0,1])frame.points[25+side].x+=.1;
  assert.equal(ids(bent).landing.kind,'keep');

  let run=updateJumpEvent(updateJumpEvent(base(),'plant',.7),'penultimate',.4);
  assert.equal(ids(run,'two-foot').contact.kind,'keep');
  assert.equal(ids(run,'one-foot').contact.kind,'fix');
  assert.match(ids(run,'two-foot').rhythm.title,/Slow final two steps/);
  assert.ok(coachJump(base(),'two-foot').locked.some(reason=>/final plant/.test(reason)));
  const suggestedPlant={...run,reviewedEvents:run.reviewedEvents!.filter(event=>event!=='plant')};
  assert.equal(ids(suggestedPlant,'one-foot').contact,undefined,'A suggested plant cannot produce contact feedback');

  const unverified=coachJump({...run,trackingVerified:false},'one-foot');
  assert.deepEqual(unverified.findings.map(f=>f.id),['contact'],'Unverified tracks only get marker-based feedback');
  assert.ok(unverified.locked.some(reason=>/not been verified/.test(reason)));
  const order=coachJump(swing(.9),'standing').findings.map(f=>f.kind);
  assert.deepEqual(order,[...order].sort((a,b)=>Number(b==='fix')-Number(a==='fix')),'Things to fix are listed before things that look good');
  console.log('Coaching findings, guide ranges, takeoff-type rules, and review gates passed');
}

// Live jump detection
{
  const detect=(clip:Clip,jitter=0)=>{
    const detector=createLiveJumpDetector();
    let seed=7;
    const noise=()=>{seed=(seed*16807)%2147483647;return (seed/2147483647-.5)*2*jitter;};
    return clip.frames.flatMap(frame=>{
      const points=frame.points.map(point=>({...point,y:point.y+noise()}));
      const jump=detector.push(frame.time,points);
      return jump?[jump]:[];
    });
  };
  for(const fps of [15,20,30,60]) for(const flight of [.4,.6]) {
    const found=detect(fixture({fps,flight}),.003);
    assert.equal(found.length,1,'One jump at '+fps+' fps');
    assert.ok(Math.abs(found[0].flight-flight)<=1.2/fps+.02,fps+' fps flight '+found[0].flight);
    assert.ok(Math.abs(found[0].takeoff-1)<=1/fps+.02);
  }
  assert.equal(detect(fixture({fps:20,standing:true}),.004).length,0);
  assert.equal(detect(fixture({fps:20,oneFoot:true})).length,0,'One lifted leg is not a jump');
  assert.equal(detect(fixture({fps:20,hidden:true})).length,0,'A hidden takeoff is not timed');
  const approach=fixture({fps:20});
  for(const frame of approach.frames) if(frame.time<1) {
    const lifted=Math.floor(frame.time/.2)%2;
    frame.points[27+lifted].y-=.06;frame.points[31+lifted].y-=.06;
  }
  const afterRun=detect(approach,.003);
  assert.equal(afterRun.length,1,'Alternating approach steps are not jumps');
  const twice=fixture({fps:20});
  const second=fixture({fps:20}).frames.map(frame=>({...frame,time:frame.time+2.5}));
  assert.equal(detect({...twice,frames:[...twice.frames,...second]}).length,2);
  const lost=fixture({fps:20});
  for(const frame of lost.frames)if(frame.time>1.2 && frame.time<1.5)frame.points=[];
  assert.equal(detect(lost).length,0,'Losing the athlete in the air discards the jump');
  console.log('Live jump detection at 15–60 fps, approach steps, hidden takeoffs, and lost tracking passed');
}

// Height calibration, reach, and the training week
{
  const reaching=(flight=.6)=>{
    let c=fixture({flight});
    for(const frame of c.frames) {
      const rise=frame.points[11].y-.35;
      frame.points[0]={x:.5,y:.28+rise,visibility:.99};
      const up=frame.time>=1 ? .3 : 0;
      for(const side of [0,1])frame.points[15+side]={x:.5,y:frame.points[11].y+.1-up,visibility:.99};
    }
    c=updateJumpEvent(c,'takeoff',1);
    return updateJumpEvent(c,'landing',1+flight);
  };
  const settings={heightCm:180,rimCm:305,standingReachCm:null};
  const clip=reaching();
  assert.match(measureReach(clip,{...settings,heightCm:null}).reason,/height/);
  assert.match(measureReach({...clip,trackingVerified:false},settings).reason,/verified/);
  assert.match(measureReach({...clip,alignment:'estimated',reviewedEvents:[]},settings).reason,/takeoff/);
  const {reach}=measureReach(clip,settings);
  assert.ok(reach);
  // Nose to floor spans .56 of the frame and stands for 91.5% of 180 cm.
  assert.ok(Math.abs(reach.scale-180*.915/.56)<1,String(reach.scale));
  // Wrists peak .135 + .2 above the shoulders at .35, floor at .84.
  const expected=(.84-(.35-.135-.2))*reach.scale+180*.108;
  assert.ok(Math.abs(reach.peakReachCm!-expected)<1.5,reach.peakReachCm+' vs '+expected);
  assert.ok(Math.abs(reach.hipTravelCm!-.135*reach.scale)<1.5);
  assert.equal(reach.agrees,true,'Hip travel of '+reach.hipTravelCm+' cm matches the flight-time rise');
  assert.equal(reach.standingReachMeasured,false);
  assert.ok(Math.abs(reach.toRimCm!-(reach.peakReachCm!-305))<1e-9);
  assert.ok(Math.abs(reach.toDunkCm!-(320-reach.peakReachCm!))<1e-9);
  const own=measureReach(clip,{...settings,standingReachCm:240}).reach!;
  assert.equal(own.standingReachMeasured,true);
  assert.ok(Math.abs(own.touchVerticalCm!-(own.peakReachCm!-240))<1e-9);
  const slow={...clip,landing:2.2,reviewedEvents:clip.reviewedEvents};
  assert.equal(measureReach(slow,settings).reach!.agrees,false,'Slow-motion flight time disagrees with hip travel');
  const armsDown=fixture();
  for(const frame of armsDown.frames)frame.points[0]={x:.5,y:frame.points[11].y-.07,visibility:.99};
  assert.equal(measureReach(updateJumpEvent(armsDown,'takeoff',1),settings).reach!.peakReachCm,null,'Hands below the shoulders are not a reach');
  const cropped=reaching();
  for(const frame of cropped.frames)if(frame.time>1.2&&frame.time<1.4)for(const side of [0,1])frame.points[15+side].y=.005;
  assert.equal(measureReach(cropped,settings).reach!.clipped,true);
  assert.equal(imperial(305),'10 ft 0 in');

  const findings=coachJump(clip,'two-foot').findings;
  const far=buildPlan(findings,'two-foot',40),close=buildPlan(findings,'two-foot',6),none=buildPlan([],'standing',null);
  assert.match(far.days[0].title,/Day 1 · Strength/);
  assert.match(close.days[0].title,/Day 1 · Technique/);
  assert.ok(close.days[0].items.some(item=>item.includes(findings[0].drill)),'Technique day uses the top finding');
  assert.equal(none.days.length,3);
  assert.match(planText(far),/Day 3/);
  console.log('Height calibration, reach, rim distance, cross-checks, and training week passed');
}
assert.equal(inches(44.13),'17.5 in');
assert.equal(inches(15),'6 in');
assert.equal(feetPerSecond(2.94),'9.6 ft/s');
console.log('Feet, inches, and feet-per-second display passed');

// Rim marking
{
  let clip=fixture();
  for(const frame of clip.frames) {
    const rise=frame.points[11].y-.35;
    frame.points[0]={x:.5,y:.28+rise,visibility:.99};
    for(const side of [0,1])frame.points[15+side]={x:.5,y:frame.points[11].y+.1-(frame.time>=1?.3:0),visibility:.99};
  }
  clip=updateJumpEvent(updateJumpEvent(clip,'takeoff',1),'landing',1.6);
  // A low 150 cm practice rim keeps the mark inside this tightly framed fixture.
  const none={heightCm:null,rimCm:150,standingReachCm:null};
  assert.equal(measureReach(clip,none).reach,null,'No ruler without a height or a rim mark');
  const scale=180*.915/.56,rimY=.84-150/scale;
  const marked={...clip,rim:{x:.52,y:rimY}};
  const byRim=measureReach(marked,none).reach!;
  assert.equal(byRim.scaleSource,'rim');
  assert.ok(Math.abs(byRim.scale-scale)<.01);
  assert.equal(byRim.scalesAgree,null);
  assert.equal(byRim.touchVerticalCm,null,'Standing reach is unknown without a height');
  assert.ok(Math.abs(byRim.toRimCm!-((rimY-.015)*scale+19))<1.5,String(byRim.toRimCm));
  const both=measureReach(marked,{...none,heightCm:180}).reach!;
  assert.equal(both.scalesAgree,true);
  const byHeight=measureReach(clip,{...none,heightCm:180}).reach!;
  assert.ok(Math.abs(both.toRimCm!-byHeight.toRimCm!)<1,'Rim and height rulers agree on the same scene');
  assert.equal(byHeight.overRimAt,undefined);
  assert.equal(measureReach({...clip,rim:{x:.52,y:.6}},{...none,heightCm:180}).reach!.scalesAgree,false,'A misplaced rim mark is flagged');
  assert.ok(both.overRimAt!=null && both.overRimAt>=1 && both.overRimAt<1.6,String(both.overRimAt));
  assert.equal(measureReach({...clip,rim:{x:.9,y:rimY}},none).reach!.overRimAt,null,'A hand far to the side of the rim does not count');
  assert.match(measureReach({...clip,rim:{x:.5,y:.8}},none).reason,/too close to the floor/);
  console.log('Rim marking, rim-based scale, ruler cross-check, and hand-over-rim passed');
}

// Made-dunk check
{
  const series=(above:[number,number]|null,net:[number,number]|null)=>Array.from({length:40},(_,i)=>{
    const time=2+i/25;
    return {time,above:.3+(above && time>=above[0] && time<=above[1]?.3:0),net:.02+(net && time>=net[0] && time<=net[1]?.12:0)};
  });
  assert.equal(judgeDunk(series([2.5,2.8],[2.85,3.05])).result,'made');
  assert.ok(Math.abs(judgeDunk(series([2.5,2.8],[2.85,3.05])).at!-2.84)<.05);
  assert.equal(judgeDunk(series([2.5,2.8],null)).result,'missed','Ball at the rim but never in the net');
  assert.equal(judgeDunk(series(null,[2.85,3.05])).result,'unclear','Something in the net without a ball at the rim is not a make');
  assert.equal(judgeDunk(series([2.5,2.8],[2.2,2.4])).result,'missed','Net activity before the ball arrives does not count');
  assert.equal(judgeDunk(series([2.5,2.52],[2.85,3.05])).result,'unclear','A single-frame flash at the rim is ignored');
  assert.equal(judgeDunk(series([2.5,2.8],[3.5,3.58])).result,'missed','The net must fill within half a second');
  assert.equal(judgeDunk([]).result,'unclear');
  assert.equal(ballColourShare([200,90,40,255, 240,240,240,255, 30,90,40,255, 150,100,60,255]),.5);
  const clip={...fixture(),takeoff:1,rim:{x:.5,y:.2}};
  const zones=rimZones(clip,300)!;
  assert.ok(Math.abs(zones.above.width-45.7/300)<1e-6 && zones.above.y+zones.above.height<.2 && zones.net.y>.2);
  const byTorso=rimZones(clip,null)!;
  assert.ok(Math.abs(byTorso.above.width-.2*.9)<1e-6,'Without a scale the torso sets the rim size');
  assert.equal(rimZones({...clip,rim:null},300),null);
  console.log('Made-dunk suggestion, ball colour, and rim zones passed');
}

// Sets of several jumps in one clip
{
  const set=(flights:number[])=>{
    const frames=flights.flatMap((flight,k)=>fixture({flight}).frames.map(frame=>({...frame,time:frame.time+k*2.5})));
    return {...fixture(),frames,duration:flights.length*2.5};
  };
  assert.deepEqual(findJumps(fixture()).length,1);
  assert.equal(withJumps(fixture()).jumps,undefined,'A single jump is not a set');
  const clip=set([.6,.62,.56,.5]);
  const jumps=findJumps(clip);
  assert.equal(jumps.length,4);
  jumps.forEach((jump,k)=>{
    assert.ok(Math.abs(jump.takeoff-(1+k*2.5))<.08,'takeoff '+k+' '+jump.takeoff);
    assert.ok(Math.abs(jump.landing-jump.takeoff-[.6,.62,.56,.5][k])<.08);
  });
  // The clip-level suggestion is still the clearest jump, and the set opens on it.
  const imported=withJumps({...clip,...(()=>{const s=suggestJumpEvents(clip);return {takeoff:s.takeoff!,landing:s.landing,confirmed:true,alignment:'estimated' as const,reviewedEvents:[]};})()});
  assert.equal(imported.jumps!.length,4);
  assert.ok(Math.abs(imported.takeoff-imported.jumps![imported.activeJump!].takeoff)<1e-9);
  assert.equal(Math.abs(suggestJumpEvents(clip,8.7).takeoff!-8.5)<.08,true,'near picks the jump around that time');

  let reviewed=updateJumpEvent(selectJump(imported,0),'landing',1.61);
  reviewed=updateJumpEvent(reviewed,'takeoff',1.0);
  const moved=selectJump(reviewed,2);
  assert.ok(Math.abs(moved.takeoff-6)<.08);
  assert.equal(eventIsReviewed(moved,'landing'),false,'Another jump starts with suggested markers');
  const back=selectJump(moved,0);
  assert.equal(back.takeoff,1.0);assert.equal(back.landing,1.61);
  assert.ok(eventIsReviewed(back,'takeoff') && eventIsReviewed(back,'landing'),'Checked markers survive switching jumps');
  const found=applyJumpSuggestions(clearJumpEvent(selectJump(back,3),'landing'));
  assert.ok(Math.abs(found.takeoff-8.5)<.08 && found.landing!>found.takeoff,'Find missing markers stays on the active jump');

  const summary=summarizeSet(back)!;
  assert.equal(summary.count,4);
  assert.equal(summary.rows[0].checked,true);
  assert.equal(summary.best!.riseCm,Math.max(...summary.rows.map(row=>row.riseCm!)));
  assert.ok(Math.abs(summary.rows[0].flight!-.61)<1e-9,'The checked landing sets the airtime of that jump');
  assert.equal(summary.trend!.kind,'drop');
  assert.equal(summarizeSet(withJumps(set([.6,.6,.61,.6])))!.trend!.kind,'steady');
  assert.equal(summarizeSet(withJumps(set([.5,.52,.6,.62])))!.trend!.kind,'gain');
  assert.equal(summarizeSet(withJumps(set([.6,.55,.5])))!.trend,null,'Three jumps are too few for a trend');
  assert.equal(summarizeSet(fixture()),null);

  const sample=demoSet();
  assert.equal(sample.jumps!.length,5,'The sample set contains five jumps');
  assert.equal(summarizeSet(sample)!.trend!.kind,'drop');
  console.log('Several jumps per clip, switching jumps, set summary, fatigue trend, and the sample set passed');
}
