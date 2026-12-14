import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Sessions, defaultSessionMeta } from './sessions';
import { saveSession, restoreSession, type SessionMeta } from './storage';
import { ConfidenceTimeline } from './confidence';
import { JumpReport, jumpMeasurements } from './report';
import { eventIsReviewed, updateJumpEvent, clearJumpEvent, applyJumpSuggestions, type EventName } from './events';
import { DunkLibrary, indexUrl, loadLibraryClip, type LibraryEntry } from './library';
import { FocusClip } from './focus';
import { selectJump } from './sets';
import { defaultRimCm, inches, feetPerSecond } from './reach';
import { LiveCapture } from './live';
import { PosturePanel, download } from './posturepanel';
import { poseCsv } from './history';
import { approachDip, armRise, kneeBendTime } from './coach';
import { pairs, frameAt, analyze, demoClip, demoSet, pointFor, targets, visible, type Clip, type Frame, type Target, type TrackingArea } from './tracking';

const colors = ['#ffc77c', '#a9ebff'];
const viewNames = ['Side view', 'Front view'];
const samples = [demoClip(0,0), demoClip(1,0), demoClip(0,1), demoClip(1,1)];
const signed = (time: number) => (time < -.004 ? '−' : '+') + Math.abs(time).toFixed(2) + ' s';
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function Icon({ name }: { name: string }) {
  const paths: Record<string, string> = {
    trace:'M2 17h4l4-10 4 13 4-8h4', upload:'M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5',
    play:'m8 5 12 7-12 7z', pause:'M9 5v14m6-14v14', prev:'M6 5v14m12-14L8 12l10 7z',
    next:'M18 5v14M6 5l10 7-10 7z', lock:'M6 10h12v10H6zM9 10V7a3 3 0 0 1 6 0v3',
    camera:'M3 6h13v12H3zM16 10l5-3v10l-5-3',
  };
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

function ReplayView({ clips, title, time, target, trail, skeleton, active, fullPath, playing, speed, provisional, onPick }: {
  clips: (Clip | null)[]; title: string; time: number; target: Target; trail: boolean;
  skeleton: boolean; active: number; fullPath: boolean; playing: boolean; speed: number; provisional: boolean;
  onPick?: (point: { x: number; y: number }) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const base = clips[active];
  const width = 960;
  const height = base ? Math.round(width * base.height / base.width) : 540;
  const isDemo = base && !base.url;
  const localTime = base ? time + (base.confirmed === false ? 0 : base.takeoff) : 0;
  useEffect(() => {
    const element = video.current;
    if (!element || !base || element.readyState < 1) return;
    const t = clamp(localTime, 0, Math.max(0, base.duration - .001));
    const shouldPlay = playing && localTime >= 0 && localTime < base.duration;
    if (Math.abs(element.currentTime - t) > (shouldPlay ? .085 : .008))
      element.currentTime = t;
    if (shouldPlay) {
      element.playbackRate = speed;
      if (element.paused) void element.play().catch(() => {});
    } else if (!element.paused) element.pause();
  }, [base, localTime, playing, speed]);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    function stroke(points: [number, number][], color: string, thickness: number) {
      if (!ctx || points.length < 2) return;
      ctx.beginPath();
      ctx.moveTo(...points[0]);
      for (const point of points.slice(1)) ctx.lineTo(...point);
      ctx.lineWidth = thickness;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
    ctx.lineJoin = ctx.lineCap = 'round';
    if (isDemo) {
      ctx.fillStyle = '#172a2a';
      ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#243c38';
      ctx.fillRect(0, height * .84, width, height * .16);
      for (let x = 0; x < width; x += 80)
        stroke([[x,0],[x,height*.84]], '#ffffff0c', 1);
      for (let y = 40; y < height*.84; y += 40)
        stroke([[0,y],[width,y]], '#ffffff0c', 1);
      stroke([[0,height*.84],[width,height*.84]], '#8fa99a', 2);
      stroke([[0,height*.95],[width,height*.95]], '#d9d8a430', 1);
    }
    const toXY = (p: {x: number;y: number}): [number,number] => [p.x * width, p.y * height];
    if (base?.rim) {
      const [x, y] = toXY(base.rim);
      stroke([[x - 26, y], [x + 26, y]], '#162a28', 7);
      stroke([[x - 26, y], [x + 26, y]], '#ff7a3d', 4);
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
    }
    for (const [index, clip] of clips.entries()) {
      if (!base || base.confirmed === false || !clip || clip.confirmed === false || (clip.trackingVerified === false && !provisional)) continue;
      const t = time + clip.takeoff;
      const color = colors[index];
      if (trail) {
        let segment: [number,number][] = [];
        const start = Math.max(0, clip.takeoff - 1.1);
        const end = fullPath ? Math.min(clip.duration, clip.landing ?? clip.takeoff + .65) : t;
        for (const frame of clip.frames) {
          if (frame.time < start) continue;
          if (frame.time > end) break;
          const point = pointFor(frame, target);
          if (point) segment.push(toXY(point));
          else { stroke(segment, color, 3); segment = []; }
        }
        stroke(segment, color, 3);
      }
      if (t < 0 || t > clip.duration) continue;
      const frame = frameAt(clip.frames, t);
      if (!frame) continue;
      const points = frame.points;
      if (skeleton) {
        ctx.globalAlpha = index === active ? .96 : .64;
        ctx.setLineDash(index === active ? [] : [5, 6]);
        for (const [a,b] of pairs) {
          const p = points[a], q = points[b];
          if (visible(p) && visible(q)) stroke([toXY(p), toXY(q)], color, index === active ? 3 : 2.5);
        }
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        for (const i of [11,12,13,14,15,16,23,24,25,26,27,28]) {
          if (!visible(points[i])) continue;
          ctx.beginPath();
          ctx.arc(...toXY(points[i]), 2.7, 0, Math.PI * 2);
          ctx.fill();
        }
        if (visible(points[0])) {
          ctx.beginPath();
          ctx.arc(...toXY(points[0]), 10, 0, Math.PI * 2);
          ctx.strokeStyle = color;
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      const selected = pointFor(frame, target);
      if (selected && trail) {
        ctx.beginPath();
        ctx.arc(...toXY(selected), 5.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#162a28';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }
  }, [clips, height, isDemo, time, target, trail, skeleton, active, fullPath, provisional, base?.rim]);
  return <div className="view">
    <div className={onPick ? 'stage picking' : 'stage'} style={{aspectRatio: width + '/' + height}} onClick={onPick && (event => {
      const rect = event.currentTarget.getBoundingClientRect();
      onPick({ x: clamp((event.clientX - rect.left) / rect.width, 0, 1), y: clamp((event.clientY - rect.top) / rect.height, 0, 1) });
    })}>
      {base?.url && <video key={base.url} ref={video} src={base.url} preload="auto" playsInline muted onLoadedData={event => {
        const element = event.currentTarget;
        element.currentTime = clamp(localTime, 0, Math.max(0, base.duration - .001));
        if (playing && localTime >= 0 && localTime < base.duration) {
          element.playbackRate = speed;
          void element.play().catch(() => {});
        }
      }} />}
      <canvas ref={canvas} width={width} height={height} aria-label={title + ' motion overlay'} />
      {isDemo && <span className="floor-label">Floor reference</span>}
      <div className="view-tag"><Icon name="camera" /> {title}{base?.url ? ' · Jump ' + (active + 1) : ''}</div>
      {!base && <div className="empty-view"><Icon name="upload" /><strong>Jump {active + 1} has no {title.toLowerCase()} clip</strong><span>Add it in the Jump clips panel.</span></div>}
    </div>
  </div>;
}

function SaveClip({ clip }: { clip: { url?: string; name: string } }) {
  return clip.url ? <a className="save-clip" href={clip.url} download={clip.name}>Save clip</a> : null;
}

function App() {
  const [screen, setScreen] = useState<'live' | 'replay' | 'library' | 'sessions' | 'body'>(new URLSearchParams(location.search).has('sessions') ? 'sessions' : new URLSearchParams(location.search).has('body') ? 'body' : new URLSearchParams(location.search).has('library') ? 'library' : 'live');
  const [sessionMeta,setSessionMeta]=useState<SessionMeta>(()=>defaultSessionMeta());
  const [draftBaseline,setDraftBaseline]=useState<SessionMeta>(sessionMeta);
  const [sessionId,setSessionId]=useState<string|null>(null);
  const [sessionRevision,setSessionRevision]=useState(0);
  const [sessionSaving,setSessionSaving]=useState(false);
  const [sessionListVersion,setSessionListVersion]=useState(0);
  const [savedSnapshot,setSavedSnapshot]=useState<{clips:(Clip|null)[];mode:number;meta:SessionMeta}|null>(null);
  const [capturing, setCapturing] = useState(false);
  const [demo, setDemo] = useState(true);
  const [mode, setMode] = useState(1);
  const [clips, setClips] = useState<(Clip | null)[]>(samples);
  const [target, setTarget] = useState<Target>('Hips');
  const [time, setTime] = useState(.22);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(.5);
  const [active, setActive] = useState(1);
  const [trail, setTrail] = useState(true);
  const [skeleton, setSkeleton] = useState(true);
  const [provisional, setProvisional] = useState(false);
  const [fullPath, setFullPath] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [untrackedRecording, setUntrackedRecording] = useState<{ url: string; name: string } | null>(null);
  const [pendingClip, setPendingClip] = useState<{file: File; slot: number} | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [markTime, setMarkTime] = useState(0);
  const [markingRim, setMarkingRim] = useState(false);
  const savingSessionRef=useRef(false);
  const libraryInit = useRef(false);
  const hasSessionClips=!demo && clips.some(clip=>!!clip?.url);
  const sessionDirty=!!sessionId && !!savedSnapshot &&
    (savedSnapshot.clips!==clips || savedSnapshot.mode!==mode || savedSnapshot.meta!==sessionMeta);
  const hasUnsavedLocal=hasSessionClips && clips.some(clip=>clip?.url&&!clip.libraryId) && !sessionId;
  const newDraftDirty=!sessionId && hasSessionClips && JSON.stringify(sessionMeta)!==JSON.stringify(draftBaseline);
  const warnOnLeave=hasUnsavedLocal||sessionDirty||newDraftDirty;
  const markerVideo = useRef<HTMLVideoElement>(null);
  const relevant = clips.slice(0, mode * 2).filter((clip, index): clip is Clip => !!clip && index % 2 === active);
  const takeoffFor = (clip: Clip) => clip.confirmed === false ? 0 : clip.takeoff;
  const hasTakeoff = relevant.some(clip => clip.confirmed !== false);
  const min = relevant.length ? Math.min(...relevant.map(clip => -takeoffFor(clip))) : 0;
  const max = relevant.length ? Math.max(...relevant.map(clip => clip.duration - takeoffFor(clip))) : 0;
  const cursor = clamp(time, min, max);
  const frameStep = relevant[0]?.fps ? 1 / relevant[0].fps : 1 / 60;

  useEffect(() => {
    if (libraryInit.current) return;
    libraryInit.current = true;
    const params = new URLSearchParams(location.search);
    const savedId=new URLSearchParams(location.hash.slice(1)).get('session');
    if(savedId){void openSession(savedId);return;}
    if (!params.has('jump1')) return;
    setScreen('replay');
    setBusy(0);
    setStatus('Loading saved comparison…');
    fetch(indexUrl).then(response => {
      if (!response.ok) throw Error('The saved comparison could not load.');
      return response.json();
    }).then(async (entries: LibraryEntry[]) => {
      const first = entries.find(entry => entry.id === params.get('jump1'));
      const second = entries.find(entry => entry.id === params.get('jump2'));
      if (!first) throw Error('The requested library clip is unavailable.');
      const loaded = await Promise.all([loadLibraryClip(first), second ? loadLibraryClip(second) : Promise.resolve(null)]);
      setClips([loaded[0],loaded[1],null,null]);const meta=defaultSessionMeta(true);setSessionMeta(meta);setDraftBaseline(meta);setDemo(false);setActive(0);setTime(0);
    }).catch(error => setError(error.message)).finally(()=>{setBusy(null);setStatus('');});
  }, []);
  useEffect(() => {
    if(sessionId)return;
    for (const clip of clips) {
      if (!clip?.libraryId) continue;
      try {
        localStorage.setItem('jump-trace-markers-'+clip.libraryId,JSON.stringify({
          takeoff:clip.takeoff,landing:clip.landing,penultimate:clip.penultimate,plant:clip.plant,
          alignment:clip.alignment,confirmed:clip.confirmed,reviewedEvents:clip.reviewedEvents,
        }));
      } catch { /* Read-only and private browsers can still play the saved dataset. */ }
    }
  }, [clips,sessionId]);

  useEffect(()=>{
    if(!warnOnLeave)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};
    window.addEventListener('beforeunload',warn);
    return()=>window.removeEventListener('beforeunload',warn);
  },[warnOnLeave]);

  function releaseClips(current:(Clip|null)[]) {
    current.forEach(clip=>{if(clip?.url?.startsWith('blob:'))URL.revokeObjectURL(clip.url);});
  }
  async function persistSession() {
    if(savingSessionRef.current)return;
    savingSessionRef.current=true;
    const snapshot={clips,mode,meta:sessionMeta};
    setSessionSaving(true);setError('');
    try {
      const result=await saveSession({id:sessionId??undefined,revision:sessionRevision,...snapshot});
      setSessionId(result.id);setSessionRevision(result.revision);
      setSessionMeta(result.meta);setDraftBaseline(result.meta);
      setSavedSnapshot({...snapshot,meta:result.meta});
      setSessionListVersion(value=>value+1);
      history.replaceState(null,'','?sessions=1#session='+encodeURIComponent(result.id));
    } catch(error){setError(error instanceof Error?error.message:'This session could not be saved.');}
    finally{savingSessionRef.current=false;setSessionSaving(false);}
  }
  async function openSession(id:string) {
    if(warnOnLeave && !window.confirm('Your current comparison has unsaved changes. Open the saved session instead?'))return;
    setPlaying(false);setBusy(0);setStatus('Opening saved videos…');setError('');
    try {
      const restored=await restoreSession(id);
      releaseClips(clips);
      setClips(restored.clips);setMode(restored.session.mode);setDemo(false);
      setSessionMeta(restored.session.meta);setDraftBaseline(restored.session.meta);setSessionId(restored.session.id);setSessionRevision(restored.session.revision);
      setSavedSnapshot({clips:restored.clips,mode:restored.session.mode,meta:restored.session.meta});
      setActive(restored.clips[0]||restored.clips[2]?0:1);setTime(0);setScreen('replay');
      history.replaceState(null,'','?sessions=1#session='+encodeURIComponent(id));
    } catch(error){setError(error instanceof Error?error.message:'This saved session could not load.');setScreen('sessions');}
    finally{setBusy(null);setStatus('');}
  }
  function newSession() {
    setSessionId(null);setSessionRevision(0);setSavedSnapshot(null);
    setSessionMeta({...sessionMeta,title:'Jump session'});
    setDraftBaseline(defaultSessionMeta(clips.some(clip=>!!clip?.libraryId)));
    history.replaceState(null,'','?sessions=1');
  }

  async function chooseLibrary(entry: LibraryEntry, slot: number) {
    setPlaying(false);setBusy(slot);setError('');setStatus('Loading '+entry.name+'…');
    try {
      const clip = await loadLibraryClip(entry);
      const next = demo ? Array<Clip|null>(4).fill(null) : [...clips];
      if (next[slot]?.url?.startsWith('blob:')) URL.revokeObjectURL(next[slot]!.url!);
      next[slot]=clip;setClips(next);
      if(demo){const meta=defaultSessionMeta(true);setSessionMeta(meta);setDraftBaseline(meta);}
      else {setSessionMeta(meta=>({...meta,testData:true}));setDraftBaseline(meta=>({...meta,testData:true}));}
      setDemo(false);setActive(slot);setTime(0);setMode(1);
      setScreen('replay');
    } catch (error) {setError(error instanceof Error ? error.message : 'The clip could not load.');}
    finally {setBusy(null);setStatus('');}
  }

  useEffect(() => {
    if (!playing) return;
    let handle = 0;
    let last = performance.now();
    function tick(now: number) {
      const delta = (now - last) / 1000;
      last = now;
      setTime(previous => Math.min(max, previous + delta * speed));
      handle = requestAnimationFrame(tick);
    }
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing, speed, max]);
  useEffect(() => { if (playing && cursor >= max) setPlaying(false); }, [playing, cursor, max]);
  useEffect(() => {
    if (markerVideo.current?.readyState) markerVideo.current.currentTime = markTime;
  }, [markTime, editing]);

  async function importClip(file: File, slot: number, duration?: number, area?: TrackingArea) {
    setScreen('replay');
    setPlaying(false);
    setBusy(slot);
    setError('');
    if (duration !== undefined && untrackedRecording) {
      URL.revokeObjectURL(untrackedRecording.url);
      setUntrackedRecording(null);
    }
    setStatus('Opening clip…');
    try {
      const clip = await analyze(file, setStatus, duration, area);
      if (clips[slot]?.url?.startsWith('blob:')) URL.revokeObjectURL(clips[slot]!.url!);
      const next = demo ? Array<Clip | null>(4).fill(null) : [...clips];
      next[slot] = clip;
      setClips(next);
      if(demo){const meta=defaultSessionMeta(false);setSessionMeta(meta);setDraftBaseline(meta);}
      setDemo(false);
      setActive(slot % 2);
      setTime(0);
      setMarkTime(clip.takeoff);
      setEditing(slot);
    } catch (error) {
      if (duration !== undefined)
        setUntrackedRecording({ url: URL.createObjectURL(file), name: file.name });
      setError(error instanceof Error ? error.message : 'This clip could not be analyzed.');
    } finally { setBusy(null); setStatus(''); }
  }

  function resetDemo() {
    if(warnOnLeave && !window.confirm('Discard unsaved changes and show the sample motion?'))return;
    releaseClips(clips);
    setSessionId(null);setSessionRevision(0);setSavedSnapshot(null);const meta=defaultSessionMeta();setSessionMeta(meta);setDraftBaseline(meta);
    setClips(samples);
    setDemo(true);
    setActive(1);
    setTime(.22);
    setPlaying(false);
    setEditing(null);
    setError('');
  }

  function mark(kind: 'penultimate' | 'plant' | 'takeoff' | 'landing') {
    if (editing === null) return;
    const clip = clips[editing];
    if (!clip) return;
    try {
      const next=[...clips];
      next[editing]=updateJumpEvent(clip,kind,markTime);
      setClips(next);setError('');
    } catch(error) {
      setError(error instanceof Error?error.message:'This marker could not be updated.');
    }
  }

  function setRim(point: { x: number; y: number } | null) {
    const clip = clips[active];
    if (clip) { const next = [...clips]; next[active] = { ...clip, rim: point, dunk: null }; setClips(next); }
    setMarkingRim(false);
  }
  function step(delta: number) {
    setPlaying(false);
    setTime(clamp(cursor + delta, min, max));
  }
  function clearMarker(event:EventName) {
    if(editing===null || !clips[editing])return;
    const next=[...clips];next[editing]=clearJumpEvent(clips[editing]!,event);
    setClips(next);setError('');
  }

  function findMarkers() {
    if(editing===null || !clips[editing])return;
    const next=[...clips];
    next[editing]=applyJumpSuggestions(clips[editing]!);
    setClips(next);setError('');
  }

  function confirmMarkers() {
    if(editing===null || !clips[editing]) return;
    const clip=clips[editing]!;
    if(clip.confirmed===false){setError('Set a takeoff marker first.');return;}
    const events=(['penultimate','plant','takeoff','landing'] as const).filter(event=>clip[event]!=null);
    const next=[...clips];
    next[editing]={...clip,alignment:'reviewed',reviewedEvents:[...events]};
    setClips(next);setError('');
  }
  const marking = editing === null ? null : clips[editing];

  return <>
    <header className="top"><div className="top-inner">
      <div className="brand"><div className="logo"><Icon name="trace" /></div> Jump Trace</div>
      <div className="privacy"><Icon name="lock" /> Your recordings stay on this device</div>
    </div></header>
    <main>
      <div className="intro">
        <div><h1>{screen === 'body' ? 'Posture and mobility' : screen === 'live' ? 'Record a jump' : screen === 'library' ? 'Dunk library' : screen === 'sessions' ? 'Saved sessions' : 'Jump comparison'}</h1><p>{screen === 'body' ? 'Screen standing posture, flexibility, and left and right balance, and follow changes over time.' : screen === 'live' ? 'Watch your motion traced directly on the camera feed.' : screen === 'library' ? 'Prepared clips, saved tracks, and jump event alignment.' : screen === 'sessions' ? 'Keep your recordings and follow an athlete’s progress.' : 'See what changed from the final steps to takeoff and landing.'}</p></div>
        <div className="seg" role="group" aria-label="Workspace">
          <button aria-pressed={screen === 'live'} disabled={sessionSaving || busy !== null || !!marking} onClick={() => {setPlaying(false);setScreen('live');}}>Live camera</button>
          <button aria-pressed={screen === 'replay'} disabled={sessionSaving || capturing || busy !== null || !!marking} onClick={() => setScreen('replay')}>Compare clips</button>
          <button aria-pressed={screen === 'sessions'} disabled={capturing||busy!==null||!!marking||sessionSaving} onClick={()=>{setPlaying(false);setScreen('sessions');}}>Sessions</button>
          <button aria-pressed={screen === 'library'} disabled={sessionSaving || capturing || busy !== null || !!marking} onClick={()=>{setPlaying(false);setScreen('library');}}>Dunk library</button>
          <button aria-pressed={screen === 'body'} disabled={sessionSaving || capturing || busy !== null || !!marking} onClick={()=>{setPlaying(false);setScreen('body');}}>Posture and mobility</button>
        </div>
      </div>
      {error && (screen === 'library' || screen === 'sessions') && <p role="alert" className="error">{error}</p>}
      {hasSessionClips && screen!=='sessions' && screen!=='body' && <div className="session-bar">
        <span>{sessionId?sessionMeta.athlete+' · '+(sessionDirty?'Unsaved changes':'Saved in this browser'):'Keep this comparison as a saved session'}</span>
        <button disabled={sessionSaving||busy!==null||!!marking||capturing} onClick={()=>{setPlaying(false);setScreen('sessions');}}>{sessionId?'Session details':'Save session'}</button>
      </div>}
      {busy !== null && <p className="library-loading" role="status">{status}</p>}
      {screen === 'body' ? <PosturePanel /> : screen === 'live' ? <LiveCapture initialSlot={!demo && clips[0] && !clips[1] ? 1 : 0} onRecordingChange={setCapturing} onSave={(file, slot, duration) => {setCapturing(false);void importClip(file, slot, duration);}} /> : screen === 'sessions' ? <Sessions meta={sessionMeta} onMeta={setSessionMeta} onSave={()=>void persistSession()}
        onOpen={id=>void openSession(id)} onNew={newSession} onDeleted={id=>{
          if(id===sessionId){setSessionId(null);setSessionRevision(0);setSavedSnapshot(null);history.replaceState(null,'','?sessions=1');}
        }} hasClips={hasSessionClips} saving={sessionSaving||busy!==null}
        currentId={sessionId} dirty={sessionDirty} version={sessionListVersion} /> : screen === 'library' ? <DunkLibrary onSelect={(entry,slot)=>void chooseLibrary(entry,slot)} disabled={busy !== null} /> : <>
      <div className="compare-settings"><div className="seg" role="group" aria-label="Camera mode">
          {[1,2].map(n => <button key={n} aria-pressed={mode === n} disabled={sessionSaving || busy !== null || !!marking} onClick={() => {setMode(n);setPlaying(false);}}>{n} {n === 1 ? 'camera' : 'cameras'}</button>)}
        </div>
      </div>
      <div className="workspace">
        <section className="replay" aria-labelledby="replay-title">
          <div className="replay-head"><h2 id="replay-title">Motion replay</h2>{demo && <span className="badge">Sample motion</span>}
            {!demo && <div className="seg footage" role="group" aria-label="Replay footage">
              {[0,1].map(jump => <button key={jump} aria-pressed={active === jump} onClick={() => {
                setPlaying(false);
                setActive(jump);
                setTime(cursor);
              }}>View Jump {jump + 1}</button>)}
            </div>}
            <div className="legend"><span><i />Jump 1</span><span><i />Jump 2</span></div>
          </div>
          {clips[active]?.alignment === 'estimated' && <p className="alignment-note">Aligned to an automatic takeoff estimate. Review the jump markers before using timing measurements.</p>}
          {clips[active]?.note && <p className="alignment-note">{clips[active]!.note}</p>}
          {markingRim && <p className="alignment-note" role="status">Click the front edge of the rim in the {mode===2?'side-view ':''}video. Scrub to a frame where it is clear first if you need to. <button className="plain" onClick={()=>setMarkingRim(false)}>Cancel</button></p>}
          <div className={mode === 2 ? 'views dual' : 'views'}>
            {viewNames.slice(0,mode).map((name,i) => <ReplayView key={name} clips={clips.slice(i*2,i*2+2)} title={name} time={cursor} target={target} trail={trail} skeleton={skeleton} active={active} fullPath={fullPath} playing={playing} speed={speed} provisional={provisional} onPick={markingRim && i===0 ? point=>setRim(point) : undefined} />)}
          </div>
          <div className="transport">
            <div className="time-head"><label htmlFor="timeline">{hasTakeoff ? 'Time from takeoff' : 'Clip time'}</label><span className="time-readout">{signed(cursor)}</span></div>
            <div className="range-wrap"><input id="timeline" aria-valuetext={signed(cursor)} type="range" min={min} max={max} step=".001" value={cursor} disabled={!relevant.length} onChange={event => {setPlaying(false);setTime(Number(event.target.value));}} />
              {hasTakeoff && max > min && <span className="takeoff-tick" style={{left: 100 * -min / (max - min) + '%'}} />}
            </div>
            {!demo && clips[active] && <><ConfidenceTimeline clip={clips[active]!} min={min} max={max} offset={takeoffFor(clips[active]!)} onSeek={value=>{setPlaying(false);setTime(value);}} /><p className="confidence-key">Amber: shoes or hips unclear · Red: abrupt landmark movement</p></>}
            <div className="transport-bottom">
              <div className="play-tools">
                <button className="icon-button" title="Back one frame" aria-label="Back one frame" disabled={!relevant.length} onClick={() => step(-frameStep)}><Icon name="prev" /></button>
                <button className="play" aria-label={playing ? 'Pause' : 'Play'} disabled={!relevant.length} onClick={() => {if (cursor >= max) setTime(min);setPlaying(!playing);}}><Icon name={playing ? 'pause' : 'play'} /></button>
                <button className="icon-button" title="Forward one frame" aria-label="Forward one frame" disabled={!relevant.length} onClick={() => step(frameStep)}><Icon name="next" /></button>
              </div>
              <button className="plain" disabled={!hasTakeoff} onClick={() => {setPlaying(false);setTime(0);}}>Go to takeoff</button>
              <select aria-label="Playback speed" value={speed} onChange={event => setSpeed(Number(event.target.value))}><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1">1×</option></select>
            </div>
          </div>
          <div className="overlay-tools">
            <label>Track <select aria-label="Track target" value={target} onChange={event => setTarget(event.target.value as Target)}>{targets.map(item => <option key={item}>{item}</option>)}</select></label>
            <label><input type="checkbox" checked={trail} onChange={event => setTrail(event.target.checked)} /> Tracers</label>
            <label><input type="checkbox" checked={skeleton} onChange={event => setSkeleton(event.target.checked)} /> Wireframes</label>
            {clips[active]?.trackingVerified === false && <label><input type="checkbox" checked={provisional} onChange={event=>setProvisional(event.target.checked)} /> Show provisional track</label>}
            <label><input type="checkbox" checked={fullPath} disabled={!trail} onChange={event => setFullPath(event.target.checked)} /> Full path</label>

          </div>
          <JumpReport onSelectJump={index=>{const clip=clips[active];if(clip){const next=[...clips];next[active]=selectJump(clip,index);setClips(next);setPlaying(false);setTime(0);}}} onDunk={dunk=>{const clip=clips[active];if(clip){const next=[...clips];next[active]={...clip,dunk};setClips(next);}}} markingRim={markingRim} onMarkRim={()=>{setPlaying(false);setMarkingRim(!markingRim);if(!markingRim)document.getElementById('replay-title')?.scrollIntoView({behavior:'smooth',block:'start'});}} onClearRim={()=>setRim(null)} sample={demo} reachSettings={{heightCm:sessionMeta.heightCm??null,rimCm:sessionMeta.rimCm??defaultRimCm,standingReachCm:sessionMeta.standingReachCm??null}} onReachSettings={settings=>{setSessionMeta(meta=>({...meta,...settings}));if(!sessionMeta.testData){try{localStorage.setItem('jump-trace-athlete',JSON.stringify(settings));}catch{/* Settings still apply to this session. */}}}} clips={clips.slice(0,2)} frontClip={mode===2?clips[2+active]??null:null} active={active} takeoffType={sessionMeta.takeoffType} onTakeoffType={type=>setSessionMeta(meta=>({...meta,takeoffType:type}))} onSeek={absoluteTime=>{
            const clip=clips[active];
            if(clip){setPlaying(false);setTime(absoluteTime-takeoffFor(clip));}
          }} onReview={()=>{
            const clip=clips[active];
            if(clip){setPlaying(false);setError('');setMarkTime(clip.takeoff);setEditing(active);}
          }} />
        </section>
        <aside className="clips" aria-labelledby="clip-title">
          <div className="clip-head"><h2 id="clip-title">Jump clips</h2>{!demo && <button className="plain" disabled={sessionSaving || busy !== null || !!marking} onClick={resetDemo}>Reset to sample</button>}</div>
          <p>{mode === 1 ? 'Use the same fixed side view for both attempts.' : 'Keep both camera positions and framing fixed across attempts. Mark the same takeoff moment in both views to sync them.'}</p>
          {[0,1].map(attempt => {
            const clip = clips[attempt];
            const measurements=jumpMeasurements(clip);
            const measured=(key:string)=>{
              const metric=measurements.find(metric=>metric.key===key);
              return metric?.reviewed?metric.value:null;
            };
            const height=measured('rise'),flight=measured('flight'),upwardSpeed=measured('speed');
            const bottom=measured('bottom'),bend=[measured('left'),measured('right')];
            const stepTime=measured('step'),plantTime=measured('plant');
            return <div className="attempt" key={attempt}>
              <div className="attempt-title"><h3><i style={{background:colors[attempt]}} /> Jump {attempt + 1}</h3>{demo && <span>Sample</span>}</div>
              {viewNames.slice(0,mode).map((view,i) => {
                const slot = i * 2 + attempt;
                const source = clips[slot];
                return <div className="clip-slot" key={view}>
                  <label className="upload"><Icon name="upload" /><span>{source?.url ? 'Replace ' + view.toLowerCase() : 'Add ' + view.toLowerCase()}</span>
                    <input type="file" accept="video/*,.mov,.mp4" aria-label={'Jump ' + (attempt+1) + ' ' + view} disabled={sessionSaving || busy !== null || !!marking} onChange={event => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file) { setPlaying(false);setPendingClip({file, slot}); }
                    }} />
                  </label>
                  {source?.url && <><span className="filename" title={source.name}>{source.name}</span><button className="plain markers" disabled={sessionSaving || busy !== null || !!marking} onClick={() => {
                    setPlaying(false);setError('');setMarkTime(source.takeoff);setEditing(slot);
                  }}>{source.confirmed === false ? 'Mark jump events' : 'Edit jump events'}</button> <SaveClip clip={source} />{source.frames.length>0 && <button className="plain" onClick={()=>download(source.name.replace(/\.[^.]+$/,'')+'-pose.csv',poseCsv(source))}>Pose data (CSV)</button>}</>}
                  {busy === slot && <p role="status" className="status">{status}</p>}
                </div>;
              })}
              <div className="measure"><span>Estimated rise</span><strong>{height === null ? '—' : inches(height)}</strong></div>
              <div className="measure"><span>Final step interval</span><strong>{stepTime===null?'—':stepTime.toFixed(2)+' s'}</strong></div>
              <div className="measure"><span>Plant to takeoff</span><strong>{plantTime===null?'—':plantTime.toFixed(2)+' s'}</strong></div>
              <div className="measure"><span>Flight time</span><strong>{flight === null ? '—' : flight.toFixed(2) + ' s'}</strong></div>
              <div className="measure"><span>Est. upward speed</span><strong>{upwardSpeed === null ? '—' : feetPerSecond(upwardSpeed)}</strong></div>
              {!demo && <>
                <div className="measure"><span>Near bottom</span><strong>{bottom === null ? '—' : bottom.toFixed(2) + ' s'}</strong></div>
                <div className="measure"><span>Left knee bent</span><strong>{bend[0] === null ? '—' : bend[0].toFixed(2) + ' s'}</strong></div>
                <div className="measure"><span>Right knee bent</span><strong>{bend[1] === null ? '—' : bend[1].toFixed(2) + ' s'}</strong></div>
              </>}
            </div>;
          })}
          {error && !marking && <p role="alert" className="error">{error}</p>}
          {untrackedRecording && <p>Untracked recording <SaveClip clip={untrackedRecording} /></p>}
          {demo && <button className="plain" onClick={()=>{setClips([demoSet(),null,null,null]);const meta=defaultSessionMeta(false);setSessionMeta(meta);setDraftBaseline(meta);setDemo(false);setActive(0);setMode(1);setTime(0);setPlaying(false);}}>Try a sample set of five jumps</button>}
          <p className="hint">Clips can be up to 45 seconds. Record one jump, or a set of several from the same spot, and each jump gets its own numbers. Keep the entire athlete and landing area in frame.</p>
        </aside>
      </div>
      <p className="footnote">Timing measurements require footage playing at real speed. Rise and upward takeoff speed use side-view flight time; different body positions at takeoff and landing can affect both.
        Near bottom is the time your hips stay within the lowest 15% of their rise toward takeoff, as seen from the side.
        Knee time counts how long each visible knee is at 150° or less in the final half-second before takeoff.</p>
      </>}
    </main>
    {pendingClip && <FocusClip file={pendingClip.file} close={() => setPendingClip(null)} track={area => {
      setPendingClip(null);
      void importClip(pendingClip.file, pendingClip.slot, undefined, area);
    }} />}
    {marking && <MarkerDialog clip={marking} time={markTime} setTime={setMarkTime} video={markerVideo} error={error} mark={mark} confirm={confirmMarkers} suggest={findMarkers} clear={clearMarker} close={() => {
      setEditing(null);setError('');setTime(0);
    }} />}
  </>;
}

function MarkerDialog({ clip, time, setTime, video, error, mark, confirm, suggest, clear, close }: {
  clip: Clip; time: number; setTime: (time: number) => void; video: React.RefObject<HTMLVideoElement | null>;
  error: string; mark: (kind: 'penultimate' | 'plant' | 'takeoff' | 'landing') => void; confirm:()=>void; suggest:()=>void; clear:(event:EventName)=>void; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const end = Math.max(0, clip.duration - .001);
  const frameStep = clip.fps ? 1 / clip.fps : 1 / 60;
  return <dialog ref={dialog} onCancel={event => {event.preventDefault();close();}} aria-labelledby="marker-title">
    <div className="marker-heading"><h2 id="marker-title">Review your jump</h2><SaveClip clip={clip} /></div>
    <p>For a running approach, mark the second-to-last foot contact and the final takeoff-foot plant. Then mark the first frame with both feet off the ground, and the first landing contact. Skip any event hidden by the camera.</p>
    <button onClick={suggest}>Find missing markers</button>
    {clip.suggestions && <p className="report-notice">{clip.suggestions.reason}</p>}
    <video ref={video} src={clip.url} muted playsInline preload="auto" onLoadedData={event => { event.currentTarget.currentTime = time; }} />
    <label className="time-head" htmlFor="marker-time">Clip position <output>{time.toFixed(3)} s</output></label>
    <input id="marker-time" type="range" min="0" max={end} step=".001" value={time} onChange={event => setTime(Number(event.target.value))} />
    <div className="marker-controls">
      <button aria-label="Back one frame" onClick={() => setTime(clamp(time - frameStep, 0, end))}><Icon name="prev" /></button>
      <button aria-label="Forward one frame" onClick={() => setTime(clamp(time + frameStep, 0, end))}><Icon name="next" /></button>
      <button onClick={() => mark('penultimate')}>Set second-to-last contact</button>
      <button onClick={() => mark('plant')}>Set final plant</button>
      <button onClick={() => mark('takeoff')}>Set takeoff</button>
      <button disabled={clip.confirmed === false} onClick={() => mark('landing')}>Set landing</button>
    </div>
    <div className="event-review-list">{(['penultimate','plant','takeoff','landing'] as const).map(event=>{
      const time=clip[event];
      const available=time!=null && (event!=='takeoff' || clip.confirmed!==false);
      const label=({penultimate:'Second-to-last contact',plant:'Final plant',takeoff:'Takeoff',landing:'Landing'})[event];
      return <div key={event}><span>{label}</span><span>{available?time!.toFixed(3)+' s':'unmarked'} {available?(eventIsReviewed(clip,event)?'· checked':'· suggested'):''}</span>
        {available && <span className="event-actions"><button aria-label={'View '+label.toLowerCase()+' frame'} onClick={()=>setTime(time!)}>View</button><button aria-label={'Clear '+label.toLowerCase()+' marker'} onClick={()=>clear(event)}>Clear</button></span>}</div>;
    })}</div>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="marker-controls">
      <button disabled={clip.confirmed===false} onClick={confirm}>Confirm these markers</button>
      <button className="done" onClick={close}>View jump report</button>
    </div>
  </dialog>;
}

createRoot(document.getElementById('root')!).render(<App />);
// Keeps the app shell and the pose tracker available after the first visit, including offline.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1'))
  window.addEventListener('load', () => { void navigator.serviceWorker.register('./sw.js').catch(() => {}); });
