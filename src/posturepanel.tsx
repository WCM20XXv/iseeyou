import React, { useEffect, useMemo, useRef, useState } from 'react';
import { framingIssue } from './coach';
import { assessPosture, safety, type BodyResult, type View } from './posture';
import { assessMobility, mobilityTests, type MobilityTest } from './mobility';
import { historyCsv, loadHistory, poseCsv, saveHistory, toEntry, trend, type CheckKind, type HistoryEntry } from './history';
import { analyze, loadRuntime, pairs, visible, type Frame, type Point } from './tracking';

type Detector = Awaited<ReturnType<Awaited<ReturnType<typeof loadRuntime>>['make']>>;
type Capture = { frames: Frame[]; width: number; height: number; name: string; source: HistoryEntry['source'] };

const checks: { id: CheckKind; name: string; views: View[]; seconds: number; how: string }[] = [
  { id: 'posture', name: 'Standing posture', views: ['front', 'side'], seconds: 5,
    how: 'Stand relaxed in your normal posture, feet hip width apart, arms by your sides, looking straight ahead. Stay still while the camera reads you. Facing the camera checks left and right balance; a side view checks head, trunk, and hip position.' },
  ...(Object.keys(mobilityTests) as MobilityTest[]).map(id => ({ id, ...mobilityTests[id] })),
];
const viewName = (view: View) => view === 'front' ? 'Facing the camera' : 'Side view';
const number = (value: number | null | undefined, unit: string) =>
  value === null || value === undefined ? '—' : unit === '%' ? Math.round(value) + '%' : unit === '°' ? Math.round(value) + '°' : value.toFixed(2) + (unit ? ' ' + unit : '');

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const fileSafe = (text: string) => text.trim().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'athlete';

export function evaluate(check: CheckKind, frames: Frame[], view: View, size: { width: number; height: number }): BodyResult {
  return check === 'posture' ? assessPosture(frames, view, size) : assessMobility(check, frames, view, size);
}

function PoseSketch({ pose, width, height }: { pose: Point[]; width: number; height: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const layer = canvas.current;
    if (!layer) return;
    const scale = 360 / Math.max(width, height, 1);
    layer.width = Math.round(width * scale);
    layer.height = Math.round(height * scale);
    const ctx = layer.getContext('2d')!;
    ctx.fillStyle = '#172a2a';
    ctx.fillRect(0, 0, layer.width, layer.height);
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(layer.width / 2, 0);
    ctx.lineTo(layer.width / 2, layer.height);
    ctx.stroke();
    for (const [a, b] of pairs) {
      if (!visible(pose[a]) || !visible(pose[b])) continue;
      ctx.beginPath();
      ctx.moveTo(pose[a].x * layer.width, pose[a].y * layer.height);
      ctx.lineTo(pose[b].x * layer.width, pose[b].y * layer.height);
      ctx.strokeStyle = '#a9ebff';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    for (const index of [11, 12, 23, 24]) {
      if (!visible(pose[index])) continue;
      ctx.beginPath();
      ctx.arc(pose[index].x * layer.width, pose[index].y * layer.height, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#ffc77c';
      ctx.fill();
    }
  }, [pose, width, height]);
  return <canvas ref={canvas} className="pose-sketch" aria-label="Body outline at the measured moment" />;
}

export function BodyResultView({ result, title, action }: { result: BodyResult; title?: string; action?: (finding: BodyResult['findings'][number]) => React.ReactNode }) {
  const sided = result.metrics.some(metric => metric.left !== undefined || metric.right !== undefined);
  return <div className="body-result">
    {title && <h3>{title}</h3>}
    {result.reason && <p className="report-notice" role="status">{result.reason}</p>}
    {result.metrics.length > 0 && <div className="report-table-wrap"><table>
      <thead><tr><th>Measure</th><th>Result</th>{sided && <><th>Left</th><th>Right</th></>}</tr></thead>
      <tbody>{result.metrics.map(metric => <tr key={metric.key}>
        <th scope="row">{metric.label}{metric.note && <small>{metric.note}</small>}</th>
        <td>{number(metric.value, metric.unit)}</td>
        {sided && <><td>{metric.left === undefined ? '' : number(metric.left, metric.unit)}</td><td>{metric.right === undefined ? '' : number(metric.right, metric.unit)}</td></>}
      </tr>)}</tbody>
    </table></div>}
    {result.findings.length > 0 && <ul className="body-findings">
      {result.findings.map(finding => <li key={finding.id} className={finding.kind}>
        <strong>{finding.kind === 'fix' ? 'Work on: ' : 'Looks good: '}{finding.title}</strong>
        <span>{finding.evidence}</span>
        {finding.cue && <span><b>Cue</b> {finding.cue}</span>}
        {finding.exercise && <span><b>Try</b> {finding.exercise}</span>}
        {action?.(finding)}
      </li>)}
    </ul>}
    {!result.reason && result.metrics.length > 0 && !result.findings.some(finding => finding.kind === 'fix') && <p>Nothing stood out past the guide values in this check.</p>}
  </div>;
}

export function PosturePanel() {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const detector = useRef<Detector | null>(null);
  const mounted = useRef(false);
  const recording = useRef<Frame[] | null>(null);
  const started = useRef(0);
  const [check, setCheck] = useState<CheckKind>('posture');
  const [view, setView] = useState<View>('front');
  const [athlete, setAthlete] = useState(() => localStorage.getItem('jump-trace-body-athlete') ?? '');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('user');
  const [phase, setPhase] = useState<'off' | 'starting' | 'ready' | 'countdown' | 'capturing'>('off');
  const [count, setCount] = useState(0);
  const [framing, setFraming] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [capture, setCapture] = useState<Capture | null>(null);
  const [result, setResult] = useState<BodyResult | null>(null);
  const [resultFor, setResultFor] = useState<{ check: CheckKind; view: View } | null>(null);
  const [saved, setSaved] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const info = checks.find(item => item.id === check)!;
  const cameraOn = phase === 'ready' || phase === 'countdown' || phase === 'capturing';
  const busy = phase === 'starting' || phase === 'countdown' || phase === 'capturing' || !!status;

  useEffect(() => { if (!info.views.includes(view)) setView(info.views[0]); }, [check]);
  useEffect(() => { localStorage.setItem('jump-trace-body-athlete', athlete); }, [athlete]);

  function release() {
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    detector.current?.close();
    detector.current = null;
    recording.current = null;
    if (video.current) video.current.srcObject = null;
  }
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; release(); };
  }, []);

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access is unavailable here. Open Jump Trace in your regular browser over HTTPS, or import a video.');
      return;
    }
    setError('');
    setPhase('starting');
    try {
      const feed = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (!mounted.current) { feed.getTracks().forEach(track => track.stop()); return; }
      stream.current = feed;
      video.current!.srcObject = feed;
      await video.current!.play();
      const tracker = await (await loadRuntime()).make();
      if (!mounted.current) { tracker.close(); return; }
      detector.current = tracker;
      setPhase('ready');
    } catch (cause) {
      release();
      if (!mounted.current) return;
      setPhase('off');
      setError(cause instanceof DOMException && cause.name === 'NotAllowedError'
        ? 'Camera permission was denied. Allow camera access in your browser, then try again.'
        : 'The camera or pose tracker could not start. Check camera access and your internet connection, or import a video instead.');
    }
  }

  useEffect(() => {
    if (!cameraOn) return;
    const element = video.current!;
    const layer = canvas.current!;
    const ctx = layer.getContext('2d')!;
    let id = 0, last = -Infinity, videoTime = -1, lastFraming = -Infinity;
    function draw(now: number) {
      id = requestAnimationFrame(draw);
      const tracker = detector.current;
      if (!tracker || now - last < 45 || element.currentTime === videoTime || element.readyState < 2) return;
      last = now;
      videoTime = element.currentTime;
      const w = element.videoWidth, h = element.videoHeight;
      if (layer.width !== w || layer.height !== h) { layer.width = w; layer.height = h; }
      let points: Point[];
      try { points = tracker.detectForVideo(element, now).landmarks[0] ?? []; }
      catch { cancelAnimationFrame(id); release(); setPhase('off'); setError('Tracking stopped. Turn on the camera to try again.'); return; }
      if (recording.current) recording.current.push({ time: (now - started.current) / 1000, points });
      if (now - lastFraming > 500) { lastFraming = now; setFraming(framingIssue(points) ?? ''); }
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = 'round';
      for (const [a, b] of pairs) {
        if (!visible(points[a]) || !visible(points[b])) continue;
        ctx.beginPath();
        ctx.moveTo(points[a].x * w, points[a].y * h);
        ctx.lineTo(points[b].x * w, points[b].y * h);
        ctx.strokeStyle = '#a9ebff';
        ctx.lineWidth = 4;
        ctx.stroke();
      }
    }
    id = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(id); ctx.clearRect(0, 0, layer.width, layer.height); };
  }, [cameraOn]);

  function finish(next: Capture) {
    setCapture(next);
    const outcome = evaluate(check, next.frames, view, { width: next.width, height: next.height });
    setResult(outcome);
    setResultFor({ check, view });
    setSaved(false);
  }

  function begin() {
    if (phase !== 'ready') return;
    setResult(null);
    setPhase('countdown');
    let left = 3;
    setCount(left);
    const tick = window.setInterval(() => {
      left -= 1;
      if (!mounted.current || !detector.current) { clearInterval(tick); return; }
      if (left > 0) { setCount(left); return; }
      clearInterval(tick);
      recording.current = [];
      started.current = performance.now();
      setPhase('capturing');
      setCount(info.seconds);
      let remaining = info.seconds;
      const run = window.setInterval(() => {
        remaining -= 1;
        if (!mounted.current || !detector.current) { clearInterval(run); return; }
        if (remaining > 0) { setCount(remaining); return; }
        clearInterval(run);
        const frames = recording.current ?? [];
        recording.current = null;
        const element = video.current!;
        setPhase('ready');
        finish({ frames, width: element.videoWidth, height: element.videoHeight, name: 'camera', source: 'camera' });
      }, 1000);
    }, 1000);
  }

  async function importVideo(file: File) {
    setError('');
    setStatus('Opening video…');
    try {
      const clip = await analyze(file, label => mounted.current && setStatus(label));
      if (clip.url) URL.revokeObjectURL(clip.url);
      if (!mounted.current) return;
      if (!clip.frames.length) throw new Error(clip.note ?? 'No body was tracked in this video.');
      finish({ frames: clip.frames, width: clip.width, height: clip.height, name: file.name.replace(/\.[^.]+$/, ''), source: 'video' });
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'This video could not be analyzed.');
    } finally {
      if (mounted.current) setStatus('');
    }
  }

  function save() {
    if (!result || !resultFor || !capture || result.reason || !result.metrics.length) return;
    const next = [...history, toEntry(result, resultFor.check, resultFor.view, athlete, capture.source)];
    saveHistory(next);
    setHistory(next);
    setSaved(true);
  }
  function remove(id: string) {
    const next = history.filter(entry => entry.id !== id);
    saveHistory(next);
    setHistory(next);
  }

  const name = athlete.trim() || 'Unnamed';
  const mine = useMemo(() => history.filter(entry => entry.athlete.toLowerCase() === name.toLowerCase()).slice().reverse(), [history, name]);
  const changes = resultFor ? trend(history, name, resultFor.check, resultFor.view) : [];
  const checkName = (id: CheckKind) => checks.find(item => item.id === id)?.name ?? id;

  return <section className="replay live body-check" aria-label="Posture and mobility">
    <div className="replay-head"><h2>Posture and mobility check</h2>
      {phase === 'capturing' && <span className="record-badge" role="status">Reading · {count}s</span>}
    </div>
    <div className="body-setup">
      <label>Check <select value={check} disabled={busy} onChange={event => setCheck(event.target.value as CheckKind)}>
        {checks.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>
      <label>Camera angle <select value={view} disabled={busy || info.views.length < 2} onChange={event => setView(event.target.value as View)}>
        {info.views.map(item => <option key={item} value={item}>{viewName(item)}</option>)}
      </select></label>
      <label>Athlete <input value={athlete} placeholder="Name" maxLength={60} onChange={event => setAthlete(event.target.value)} /></label>
      <label>Camera <select value={facingMode} disabled={phase !== 'off'} onChange={event => setFacingMode(event.target.value as 'environment' | 'user')}>
        <option value="user">Front (selfie)</option><option value="environment">Back</option>
      </select></label>
    </div>
    <p className="body-how">{info.how} Place the camera at about hip height, 2 to 3 meters away, with your whole body in view.</p>
    <div className="stage live-stage" style={{ aspectRatio: 16 / 9 }}>
      <video ref={video} autoPlay muted playsInline className={facingMode === 'user' ? 'mirror' : undefined} />
      <canvas ref={canvas} className={facingMode === 'user' ? 'mirror' : undefined} aria-label="Live body outline" />
      {!cameraOn && <div className="empty-view">
        <strong>{phase === 'starting' ? 'Starting camera…' : 'Check posture, flexibility, and left and right balance'}</strong>
        {phase === 'off' && <><span>Use the camera, or import a short video of the movement.</span>
          <button className="enable-camera" disabled={!!status} onClick={() => void start()}>Turn on camera</button></>}
      </div>}
      {phase === 'countdown' && <div className="countdown" role="status">Get ready · {count}</div>}
    </div>
    {cameraOn && <div className={framing ? 'camera-check camera-warning' : 'camera-check'} role="status">{framing || 'Camera check · Whole body in view.'}</div>}
    <div className="capture-actions">
      {phase === 'ready' && <><button className="record" onClick={begin}>Start {info.seconds} second check</button>
        <button onClick={() => { release(); setPhase('off'); }}>Turn off camera</button></>}
      <label className="import-video">Import a video <input type="file" accept="video/*" disabled={busy || phase !== 'off'}
        onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importVideo(file); }} /></label>
      {status && <span role="status">{status}</span>}
    </div>
    {error && <p className="error capture-message" role="alert">{error}</p>}
    {result && resultFor && capture && <div className="jump-report">
      <h3>{checkName(resultFor.check)} · {viewName(resultFor.view)}</h3>
      <div className="body-layout">
        {result.pose && <PoseSketch pose={result.pose} width={capture.width} height={capture.height} />}
        <BodyResultView result={result} />
      </div>
      <p className="report-method">{safety} Angles come from one 2D camera, so a few degrees either way is normal noise. Compare readings taken from the same spot and angle.</p>
      <div className="capture-actions body-actions">
        <button disabled={saved || !!result.reason || !result.metrics.length} onClick={save}>{saved ? 'Saved to history' : 'Save to history'}</button>
        <button disabled={!capture.frames.length} onClick={() => download(fileSafe(name) + '-' + resultFor.check + '-pose.csv', poseCsv(capture))}>Download pose data (CSV)</button>
      </div>
      {changes.length > 0 && <>
        <h3>Change since first saved check</h3>
        <div className="report-table-wrap"><table>
          <thead><tr><th>Measure</th><th>First</th><th>Latest</th><th>Change</th></tr></thead>
          <tbody>{changes.map(change => <tr key={change.key}><th scope="row">{change.label}</th><td>{number(change.from, change.unit)}</td><td>{number(change.to, change.unit)}</td>
            <td>{(change.to - change.from >= 0 ? '+' : '') + number(change.to - change.from, change.unit)}</td></tr>)}</tbody>
          <caption>{changes[0].sessions} saved checks for {name}</caption>
        </table></div>
      </>}
    </div>}
    <div className="jump-report body-history">
      <h3>History for {name}</h3>
      {mine.length ? <div className="report-table-wrap"><table>
        <thead><tr><th>Date</th><th>Check</th><th>Angle</th><th>To work on</th><th></th></tr></thead>
        <tbody>{mine.slice(0, 20).map(entry => <tr key={entry.id}>
          <td>{new Date(entry.date).toLocaleDateString()}</td><td>{checkName(entry.check)}</td><td>{viewName(entry.view)}</td>
          <td>{entry.fixes.length ? entry.fixes.join('; ') : 'Nothing flagged'}</td>
          <td><button className="plain" aria-label={'Delete ' + checkName(entry.check) + ' from ' + new Date(entry.date).toLocaleDateString()} onClick={() => remove(entry.id)}>Delete</button></td>
        </tr>)}</tbody>
      </table></div> : <p>No saved checks yet. Save a result to follow changes over time. History stays in this browser.</p>}
      {history.length > 0 && <div className="capture-actions body-actions">
        <button onClick={() => download('jump-trace-body-history.csv', historyCsv(history))}>Download all history (CSV)</button>
      </div>}
    </div>
  </section>;
}
