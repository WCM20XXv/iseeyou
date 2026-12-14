import { TrackingConfidence } from './confidence';
import { bodyTrackingUnclearNear } from './quality';
import React, { useEffect, useMemo, useState } from 'react';
import { approachDip, armRise, kneeBendTime } from './coach';
import { eventIsReviewed, type EventName } from './events';
import { visible, type Clip } from './tracking';
import { coachJump, type TakeoffType } from './coaching';
import { measureReach, imperial, inches, feetPerSecond, proportions, type ReachSettings } from './reach';
import { buildPlan, planText } from './plan';
import { SetPanel } from './set';
import { judgeDunk, sampleRim, rimZones, type DunkResult } from './dunk';
import { landingBalance } from './symmetry';
import { BodyResultView } from './posturepanel';

export type Measurement = {key:string;label:string;value:number|null;unit:string;digits:number;reviewed:boolean};
export function jumpMeasurements(clip: Clip | null): Measurement[] {
  const takeoffReady=!!clip && clip.confirmed!==false && clip.alignment!=='none';
  const takeoffChecked=!!clip && eventIsReviewed(clip,'takeoff');
  const flight=takeoffReady && clip!.landing!=null && clip!.landing>clip!.takeoff ? clip!.landing-clip!.takeoff : null;
  const flightChecked=takeoffChecked && !!clip && eventIsReviewed(clip,'landing');
  const bodyAvailable=takeoffReady && clip!.trackingVerified!==false && !bodyTrackingUnclearNear(clip!,clip!.takeoff-.5,clip!.takeoff+.15);
  const dip=bodyAvailable ? approachDip(clip) : null;
  const swing=bodyAvailable ? armRise(clip) : null;
  return [
    {key:'rise',label:'Estimated rise',value:flight===null?null:9.80665*flight**2/8*100,unit:'cm',digits:0,reviewed:flightChecked},
    {key:'flight',label:'Flight time',value:flight,unit:'s',digits:2,reviewed:flightChecked},
    {key:'speed',label:'Estimated upward speed',value:flight===null?null:9.80665*flight/2,unit:'m/s',digits:2,reviewed:flightChecked},
    {key:'bottom',label:'Time near bottom',value:dip?.bottom??null,unit:'s',digits:2,reviewed:takeoffChecked},
    {key:'plant',label:'Final plant to takeoff',value:takeoffReady && clip!.plant!=null && clip!.plant<clip!.takeoff?clip!.takeoff-clip!.plant:null,unit:'s',digits:2,reviewed:takeoffChecked && !!clip && eventIsReviewed(clip,'plant')},
    {key:'step',label:'Final step interval',value:takeoffReady && clip!.penultimate!=null && clip!.plant!=null && clip!.penultimate<clip!.plant?clip!.plant-clip!.penultimate:null,unit:'s',digits:2,reviewed:!!clip && eventIsReviewed(clip,'penultimate') && eventIsReviewed(clip,'plant')},
    {key:'left',label:'Left knee bent',value:bodyAvailable?kneeBendTime(clip,0):null,unit:'s',digits:2,reviewed:takeoffChecked},
    {key:'right',label:'Right knee bent',value:bodyAvailable?kneeBendTime(clip,1):null,unit:'s',digits:2,reviewed:takeoffChecked},
    {key:'arm',label:'Wrist rise before takeoff',value:swing?.before??null,unit:'s',digits:2,reviewed:takeoffChecked},
  ];
}
const amount=(value:number,m:Measurement)=>m.unit==='cm'?inches(value):m.unit==='m/s'?feetPerSecond(value):value.toFixed(m.digits)+' '+m.unit;
const format=(m:Measurement)=>m.value===null?'—':amount(m.value,m);
function FeetInches({label,value,onChange,hint}:{label:string;value:number|null;onChange:(cm:number|null)=>void;hint?:string}) {
  const split=(cm:number|null)=>{
    if(cm===null||!Number.isFinite(cm)||cm<=0)return {feet:'',inch:''};
    const total=Math.round(cm/2.54*2)/2;
    return {feet:String(Math.floor(total/12)),inch:String(total%12)};
  };
  const toCm=(feet:string,inch:string)=>feet.trim()===''&&inch.trim()===''?null:
    Number.isFinite(Number(feet))&&Number.isFinite(Number(inch))?(Number(feet)*12+Number(inch))*2.54:null;
  const [text,setText]=useState(()=>split(value));
  // Follow outside changes, such as opening a saved session, without fighting what is being typed.
  useEffect(()=>{
    const current=toCm(text.feet,text.inch);
    if((current===null)!==(value===null) || (current!==null && value!==null && Math.abs(current-value)>.7))setText(split(value));
  },[value]);
  const change=(next:{feet:string;inch:string})=>{setText(next);onChange(toCm(next.feet,next.inch));};
  return <fieldset className="feet-inches"><legend>{label}</legend>
    <label><input type="number" inputMode="numeric" min="0" max="11" step="1" value={text.feet} aria-label={label+', feet'} onChange={event=>change({...text,feet:event.target.value})} /> ft</label>
    <label><input type="number" inputMode="decimal" min="0" max="11.5" step="0.5" value={text.inch} aria-label={label+', inches'} onChange={event=>change({...text,inch:event.target.value})} /> in</label>
    {hint && <small>{hint}</small>}
  </fieldset>;
}
const names:Record<EventName,string>={penultimate:'Second-to-last contact',plant:'Final plant',takeoff:'Takeoff',landing:'Landing'};

export function measuredDifferences(a: Measurement[], b: Measurement[]) {
  return a.flatMap((first,index)=>{
    const second=b[index];
    if (first.value===null || second.value===null || !first.reviewed || !second.reviewed) return [];
    const delta=second.value-first.value;
    const threshold=first.unit==='cm'?2:first.unit==='m/s'?.1:.03;
    return Math.abs(delta)>=threshold ? [{...first,delta}] : [];
  });
}

const takeoffNames:Record<TakeoffType,string>={unknown:'Not specified',standing:'Standing','one-foot':'Running · one foot','two-foot':'Running · two feet'};
export function JumpReport({clips,active,onSeek,onReview,takeoffType,onTakeoffType,reachSettings,onReachSettings,sample,markingRim,onMarkRim,onClearRim,onDunk,onSelectJump,frontClip=null}:{
  clips:(Clip|null)[];active:number;onSeek:(absoluteTime:number)=>void;onReview:()=>void;
  takeoffType:TakeoffType;onTakeoffType:(type:TakeoffType)=>void;
  reachSettings:ReachSettings;onReachSettings:(settings:ReachSettings)=>void;sample?:boolean;
  markingRim:boolean;onMarkRim:()=>void;onClearRim:()=>void;onDunk:(dunk:DunkResult|null)=>void;onSelectJump:(index:number)=>void;
  /** The front-view clip of the same attempt, when two cameras are in use. */
  frontClip?:Clip|null;
}) {
  const [checking,setChecking]=useState('');
  const [checkNote,setCheckNote]=useState('');
  useEffect(()=>{setCheckNote('');},[clips[active]?.url,clips[active]?.rim]);
  const [sameAthlete,setSameAthlete]=useState(false);
  const [sameSetup,setSameSetup]=useState(false);
  const [normalSpeed,setNormalSpeed]=useState(false);
  useEffect(()=>{setSameAthlete(false);setSameSetup(false);setNormalSpeed(false);},[clips[0]?.url,clips[1]?.url]);
  const measurements=useMemo(()=>[jumpMeasurements(clips[0]),jumpMeasurements(clips[1])],[clips[0],clips[1]]);
  const clip=clips[active];
  const coaching=useMemo(()=>coachJump(clip,takeoffType),[clip,takeoffType]);
  const {reach,reason:reachReason}=useMemo(()=>measureReach(clip,reachSettings),[clip,reachSettings]);
  const balance=useMemo(()=>landingBalance(clip,frontClip,takeoffType),[clip,frontClip,takeoffType]);
  const plan=useMemo(()=>buildPlan(coaching.findings,takeoffType,reach?.toDunkCm??null),[coaching,takeoffType,reach]);
  const planUrl=useMemo(()=>URL.createObjectURL(new Blob([planText(plan)],{type:'text/plain'})),[plan]);
  useEffect(()=>()=>URL.revokeObjectURL(planUrl),[planUrl]);
  const fixes=coaching.findings.filter(finding=>finding.kind==='fix'),keeps=coaching.findings.filter(finding=>finding.kind==='keep');
  const values=measurements[active];
  const differences=useMemo(()=>measuredDifferences(measurements[0],measurements[1]),[measurements]);
  const ready=!!clips[0] && !!clips[1];
  const comparable=ready && sameAthlete && sameSetup && normalSpeed;
  const dip=useMemo(()=>clip && clip.trackingVerified!==false && clip.confirmed!==false?approachDip(clip):null,[clip]);
  const swing=useMemo(()=>clip && clip.trackingVerified!==false && clip.confirmed!==false?armRise(clip):null,[clip]);
  let peak=clip?.suggestions?.apex??null;
  if (peak===null && clip && clip.confirmed!==false && clip.landing!==null && clip.trackingVerified!==false) {
    const flight=clip.frames.filter(frame=>frame.time>=clip.takeoff && frame.time<=clip.landing! &&
      visible(frame.points[23]) && visible(frame.points[24]));
    if (flight.length) peak=flight.reduce((a,b)=>(a.points[23].y+a.points[24].y)<(b.points[23].y+b.points[24].y)?a:b).time;
  }
  const timingChanged=differences.find(d=>['step','plant','bottom','arm'].includes(d.key));
  const riseChanged=differences.find(d=>d.key==='rise');
  return <section className="jump-report" aria-labelledby="report-title">
    <div className="report-heading"><h2 id="report-title">Jump {active+1} report{clip?.jumps && clip.jumps.length>1?' · rep '+((clip.activeJump??0)+1)+' of '+clip.jumps.length:''}</h2>
      {clip?.url && <button onClick={onReview}>Review jump markers</button>}</div>
    {sample && <p className="report-notice">This report describes the built-in sample motion, so you can see how measurements, reach, and coaching read. Record or import your own jump to replace it.</p>}
    {!clip ? <p>Add a side-view recording to see its jump report.</p> : <>
      <SetPanel clip={clip} onSelect={onSelectJump} onSeek={onSeek} />
      {clip.alignment==='estimated' || clip.confirmed===false
        ? <p className="report-notice">Marker suggestions are estimates. Check takeoff and landing in the replay before using the measurements.</p>
        : <p>Measurements below use the checked markers where available. Missing events and unclear body points appear as a dash.</p>}
      {clip.suggestions && <p>{clip.suggestions.reason}</p>}
      <dl className="report-measurements">{values.map(m=><div key={m.key}>
        <dt>{m.label}</dt><dd>{format(m)}{m.value!==null && !m.reviewed && <small>suggested</small>}</dd>
      </div>)}</dl>
      <p className="report-method">Flight time, estimated rise, and upward speed require footage playing at real speed. Rise and speed also assume similar body height at takeoff and landing.
        Near bottom measures the lowest 15% of the hip rise toward takeoff. Knee time counts angles at 150° or less in the last half-second.
        Positive wrist timing means before takeoff; negative means after.</p>
      <TrackingConfidence clip={clip} onSeek={onSeek} />
      <h3>Replay moments</h3>
      <div className="report-moments">
        {(['penultimate','plant','takeoff','landing'] as const).map(event=>{
          const time=clip[event];
          if(time==null || (event==='takeoff' && clip.confirmed===false))return null;
          return <button key={event} onClick={()=>onSeek(time)}>{names[event]} · {time.toFixed(2)} s{!eventIsReviewed(clip,event)?' · suggested':''}</button>;
        })}
        {dip && <button onClick={()=>onSeek(clip.takeoff-dip.before)}>Hip dip · {(clip.takeoff-dip.before).toFixed(2)} s</button>}
        {swing && <button onClick={()=>onSeek(clip.takeoff-swing.before)}>Arm swing · {(clip.takeoff-swing.before).toFixed(2)} s</button>}
        {peak!==null && <button onClick={()=>onSeek(peak!)}>Tracked peak · {peak.toFixed(2)} s</button>}
      </div>
      <h3>Reach and rim</h3>
      <p>The app needs a ruler to turn distances in the video into real feet and inches. Mark the rim if it is in the shot, since its height is known. Otherwise your height is the ruler. With both, the app checks one against the other.</p>
      <div className="report-moments rim-tools">
        <button aria-pressed={markingRim} onClick={onMarkRim}>{markingRim?'Cancel rim marking':clip.rim?'Move the rim mark':'Mark the rim in the video'}</button>
        {clip.rim && <button onClick={onClearRim}>Clear rim mark</button>}
        {clip.rim && <span>Rim marked</span>}
      </div>
      <div className="reach-inputs">
        <FeetInches label="Your height" value={reachSettings.heightCm} onChange={cm=>onReachSettings({...reachSettings,heightCm:cm})} />
        <FeetInches label="Standing reach (optional)" value={reachSettings.standingReachCm} onChange={cm=>onReachSettings({...reachSettings,standingReachCm:cm})} hint="Flat-footed, one arm up. Estimated from height if blank." />
        <FeetInches label="Rim height" value={reachSettings.rimCm} onChange={cm=>onReachSettings({...reachSettings,rimCm:cm??0})} hint="Regulation rim is 10 ft." />
      </div>
      {clip.rim && clip.url && <div className="dunk-result">
        <h4>Did the dunk go in?</h4>
        {clip.dunk ? <p><strong>{clip.dunk.result==='made'?'Made':'Missed'}</strong>{clip.dunk.reviewed?' · confirmed by you':' · suggested by the rim check, not confirmed yet'}
          {clip.dunk.at!=null && <> · <button className="plain" onClick={()=>onSeek(clip.dunk!.at!)}>Replay at {clip.dunk.at.toFixed(2)} s</button></>}</p>
          : <p>No result yet. Let the app check the video, or set it yourself.</p>}
        {checkNote && <p>{checkNote}</p>}
        <div className="report-moments">
          <button disabled={!!checking || clip.confirmed===false || !rimZones(clip,reach?.scale??null)} onClick={async()=>{
            setChecking('Checking the rim…');setCheckNote('');
            try {
              const verdict=judgeDunk(await sampleRim(clip,reach?.scale??null,setChecking));
              setCheckNote(verdict.reason+(verdict.result==='unclear'?'':' Watch the replay and confirm below.'));
              if(verdict.result!=='unclear')onDunk({result:verdict.result,reviewed:false,at:verdict.at});
            } catch(error){setCheckNote(error instanceof Error?error.message:'The rim could not be checked.');}
            finally{setChecking('');}
          }}>{checking||'Check the video'}</button>
          <button aria-pressed={clip.dunk?.reviewed&&clip.dunk.result==='made'} onClick={()=>onDunk({result:'made',reviewed:true,at:clip.dunk?.result==='made'?clip.dunk.at:null})}>Made</button>
          <button aria-pressed={clip.dunk?.reviewed&&clip.dunk.result==='missed'} onClick={()=>onDunk({result:'missed',reviewed:true,at:clip.dunk?.result==='missed'?clip.dunk.at:null})}>Missed</button>
          {clip.dunk && <button onClick={()=>onDunk(null)}>Clear</button>}
        </div>
        <p className="report-method">The check looks for a ball-coloured object above the marked rim and then inside the net. It needs a fixed camera and an orange or brown ball, and it can be fooled by a hand in the net, so the result stays a suggestion until you confirm it.</p>
      </div>}
      {!reach ? <p>{reachReason}</p> : <>
        {reach.peakReachCm===null ? <p>No overhead reach was tracked during the flight. Reach up with one or both hands at the top of the jump to measure it.</p> : <>
          <p className={'reach-verdict '+(reach.toDunkCm!<=0?'clear':reach.toRimCm!>=0?'near':'')}>
            <strong>{reach.toDunkCm!<=0 ? 'High enough to dunk' : reach.toRimCm!>=0 ? 'Fingertips above the rim' : 'Below the rim'}</strong>
            {' '}Peak fingertip reach was about {imperial(reach.peakReachCm)}{reach.clipped?' or higher, because a hand left the top of the frame':''}, {inches(reach.toRimCm!)} {reach.toRimCm!>=0?'above':'below'} a {imperial(reach.rimCm)} rim.
            {reach.toDunkCm!>0 ? ' A one-hand dunk usually needs the fingertips about '+inches(proportions.dunkClearanceCm)+' above the rim, so you need roughly '+inches(reach.toDunkCm!)+' more.' : ' That clears the roughly '+inches(proportions.dunkClearanceCm)+' above the rim that a one-hand dunk usually needs.'}
          </p>
          {reach.overRimAt!==undefined && <p className="reach-verdict">{reach.overRimAt!==null
            ? <><strong>Hand over the rim at {reach.overRimAt.toFixed(2)} s.</strong> A hand was above the marked rim and within reach of it, which is where a dunk happens. Use “Did the dunk go in?” above to check whether the ball went through. <button className="plain" onClick={()=>onSeek(reach.overRimAt!)}>Replay</button></>
            : <><strong>No hand over the rim.</strong> No tracked hand was both above the marked rim and within reach of it during the flight.</>}</p>}
          {reach.peakTime!==null && <div className="report-moments"><button onClick={()=>onSeek(reach.peakTime!)}>Peak reach · {reach.peakTime.toFixed(2)} s</button></div>}
        </>}
        <dl className="report-measurements">
          <div><dt>Peak fingertip reach</dt><dd>{reach.peakReachCm===null?'—':imperial(reach.peakReachCm)}</dd></div>
          <div><dt>Jump above standing reach</dt><dd>{reach.touchVerticalCm===null?'—':(reach.touchVerticalCm<0?'−':'')+inches(reach.touchVerticalCm)}{reach.touchVerticalCm!==null && !reach.standingReachMeasured && <small>standing reach estimated</small>}{reach.standingReachCm===null && <small>enter your height</small>}</dd></div>
          <div><dt>Hip travel after takeoff</dt><dd>{reach.hipTravelCm===null?'—':inches(reach.hipTravelCm)}{reach.flightRiseCm!==null && <small>flight time gives {inches(reach.flightRiseCm)}</small>}</dd></div>
        </dl>
        {reach.agrees===false && <p className="report-notice">Hip travel and flight time disagree. Check that the video plays at real speed, the takeoff and landing markers are right, and the camera is level.</p>}
        {reach.scalesAgree===false && <p className="report-notice">The rim mark and your height give different scales. The rim may be nearer to or farther from the camera than you were at takeoff, or the mark may be off. The numbers here use the rim.</p>}
        <p className="report-method">{reach.scaleSource==='rim'?'The scale comes from the marked rim and the floor under your feet at takeoff, so it assumes you took off about as far from the camera as the rim.':'The scale comes from your height and your tallest tracked pose before takeoff, using average body proportions.'} Expect an inch or two of error, more if the camera is tilted or you move toward or away from it.{reach.scaleSource==='rim'?'':' Rim distance is calculated from the rim height you entered.'} The app does not detect the rim or the ball by itself.</p>
      </>}
      <h3>Coaching focus</h3>
      <label className="takeoff-type">Takeoff type <select value={takeoffType} onChange={event=>onTakeoffType(event.target.value as TakeoffType)}>
        {Object.entries(takeoffNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select></label>
      {fixes.length ? <ol className="coach-list">{fixes.map((finding,index)=><li key={finding.id} className={index===0?'coach-first':''}>
        <strong>{index===0?'Work on this first: ':''}{finding.title}</strong>
        <p>{finding.evidence}</p>
        <p><b>Try:</b> {finding.cue}</p>
        <p><b>Drill:</b> {finding.drill}</p>
        {finding.at!==null && <button onClick={()=>onSeek(finding.at!)}>Replay at {finding.at.toFixed(2)} s</button>}
      </li>)}</ol>
        : keeps.length ? <p>Nothing in the checked measurements falls outside the guide ranges. Keep the setup the same and record another attempt to see whether it repeats.</p>
        : <p>No technique feedback is available for this clip yet.</p>}
      {keeps.length>0 && <><h4>Looks good</h4><ul className="coach-keeps">{keeps.map(finding=><li key={finding.id}>
        <strong>{finding.title}.</strong> {finding.evidence} {finding.at!==null && <button className="plain" onClick={()=>onSeek(finding.at!)}>Replay</button>}
      </li>)}</ul></>}
      {coaching.locked.length>0 && <details className="coach-locked"><summary>Get more feedback from this clip ({coaching.locked.length})</summary>
        <ul>{coaching.locked.map(reason=><li key={reason}>{reason}</li>)}</ul></details>}
      {fixes.length>0 && <p className="report-method">Change one thing at a time, then record another attempt from the same camera position and compare. The guide ranges are general coaching rules of thumb for a side view, not measurements validated for you, and this is not medical or injury advice.</p>}
      {coaching.findings.length>0 && <details className="plan"><summary>Training week from this report</summary>
        <p>{plan.summary}</p>
        {plan.days.map(day=><div key={day.title}><h4>{day.title} · {day.focus}</h4><ul>{day.items.map(item=><li key={item}>{item}</li>)}</ul></div>)}
        <p>{plan.retest}</p><p className="report-method">{plan.caution}</p>
        <a className="save-clip" href={planUrl} download="jump-trace-training-week.txt">Save plan</a>
      </details>}
      <h3>Left and right balance</h3>
      {balance.metrics.length || balance.findings.length
        ? <BodyResultView result={{metrics:balance.metrics,findings:balance.findings,reason:'',pose:null,at:null}}
            action={finding=>finding.at!=null && !finding.id.startsWith('landing-valgus') ? <button className="plain" onClick={()=>onSeek(finding.at!)}>Replay at {finding.at.toFixed(2)} s</button> : null} />
        : <p>No landing comparison is available for this clip yet.</p>}
      {balance.locked.length>0 && <details className="coach-locked"><summary>Get more balance feedback ({balance.locked.length})</summary>
        <ul>{balance.locked.map(reason=><li key={reason}>{reason}</li>)}</ul></details>}
      <p className="report-method">Left and right compare the athlete’s own legs on landing. A side view sees the near leg best, so a front-view clip of the same jump (two cameras) gives the most reliable knee alignment. Screening estimates only, not an injury assessment.</p>
    </>}
    <h3>Compare attempts</h3>
    {sample ? <p>Add two of your own clips to compare attempts.</p> : !ready ? <p>Add a second side-view clip to compare attempts.</p> : <>
      <div className="comparison-checks">
        <label><input type="checkbox" checked={sameAthlete} onChange={event=>setSameAthlete(event.target.checked)} /> Same athlete</label>
        <label><input type="checkbox" checked={sameSetup} onChange={event=>setSameSetup(event.target.checked)} /> Same camera angle and position</label>
        <label><input type="checkbox" checked={normalSpeed} onChange={event=>setNormalSpeed(event.target.checked)} /> Both videos play at real speed</label>
      </div>
      <div className="report-table-wrap"><table><caption>Side-view measurements</caption><thead><tr><th>Measurement</th><th>Jump 1</th><th>Jump 2</th></tr></thead>
        <tbody>{measurements[0].map((m,index)=><tr key={m.key}><th scope="row">{m.label}</th>
          {[m,measurements[1][index]].map((item,j)=><td key={j}>{format(item)}{item.value!==null && !item.reviewed && <small>suggested</small>}</td>)}
        </tr>)}</tbody></table></div>
      {!comparable ? <p>Confirm the athlete, camera setup, and playback speed above to interpret differences between these attempts.</p>
        : differences.length ? <>
          <ul className="measured-differences">{differences.filter(d=>!['flight','speed'].includes(d.key)).slice(0,4).map(d=><li key={d.key}>
            Jump 2 {d.label.toLowerCase()} is {amount(Math.abs(d.delta),d)} {d.delta>0?'greater':'less'} than Jump 1.
          </li>)}</ul>
          {timingChanged && riseChanged
            ? <p>Replay the {riseChanged.delta>0?'second':'first'} attempt alongside the other. Its {timingChanged.label.toLowerCase()} differs by {Math.abs(timingChanged.delta).toFixed(2)} s. Try reproducing that timing on your next attempt and check whether the change repeats.</p>
            : <p>Use the replay links to inspect these differences. Change one part of the approach at a time and compare another attempt.</p>}
        </> : <p>There are no clear differences in the checked measurements yet. Review missing markers or record another attempt from the same setup.</p>}
    </>}
  </section>;
}
