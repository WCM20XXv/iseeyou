import { framingIssue, lightingIssue } from './coach';
import React, { useEffect, useRef, useState } from 'react';
import { inches } from './reach';
import { createLiveJumpDetector, type LiveJump } from './livejump';
import { loadRuntime, pairs, pointFor, targets, visible, type Point, type Target } from './tracking';

type Detector = Awaited<ReturnType<Awaited<ReturnType<typeof loadRuntime>>['make']>>;
const LIMIT = 44;
const types = ['video/mp4', 'video/webm;codecs=vp8', 'video/webm'];

export function LiveCapture({ initialSlot, onRecordingChange, onSave }: {
  initialSlot: number; onRecordingChange: (recording: boolean) => void;
  onSave: (file: File, slot: number, duration: number) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const detector = useRef<Detector | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const mounted = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const autoTimer = useRef<number | undefined>(undefined);
  const jumpDetector = useRef(createLiveJumpDetector());
  const autoStopRef = useRef(true);
  const [autoStop, setAutoStop] = useState(true);
  const [jumps, setJumps] = useState<LiveJump[]>([]);
  const [airborne, setAirborne] = useState(false);
  const [phase, setPhase] = useState<'off' | 'starting' | 'ready' | 'recording' | 'saving'>('off');
  const [quality, setQuality] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<Target>('Hips');
  const [wireframe, setWireframe] = useState(true);
  const [tracers, setTracers] = useState(true);
  const [slot, setSlot] = useState(initialSlot);
  const [aspect, setAspect] = useState(16 / 9);
  const cameraOn = phase === 'ready' || phase === 'recording' || phase === 'saving';

  function release() {
    clearTimeout(timer.current);
    clearTimeout(autoTimer.current);
    jumpDetector.current.reset();
    if (recorder.current?.state === 'recording') recorder.current.stop();
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    detector.current?.close();
    detector.current = null;
    if (video.current) video.current.srcObject = null;
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; release(); };
  }, []);

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access is unavailable here. Open Jump Trace in your regular browser over HTTPS.');
      return;
    }
    setQuality([]);
    setPhase('starting');
    setError('');
    try {
      const feed = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      if (!mounted.current) { feed.getTracks().forEach(track => track.stop()); return; }
      stream.current = feed;
      const element = video.current!;
      element.srcObject = feed;
      await element.play();
      setAspect(element.videoWidth / element.videoHeight || 16 / 9);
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
        : cause instanceof DOMException && cause.name === 'NotFoundError'
          ? 'No camera was found. Connect one and try again.'
          : 'The camera or pose tracker could not start. Check camera access and your internet connection, then try again.');
    }
  }

  useEffect(() => {
    if (!cameraOn) return;
    const element = video.current!;
    const layer = canvas.current!;
    const ctx = layer.getContext('2d')!;
    let id = 0;
    let last = -Infinity;
    let videoTime = -1;
    let lastQuality = -Infinity;
    let previousIssues = '';
    let wasAirborne = false;
    const sample = document.createElement('canvas');
    sample.width = 48;
    sample.height = 32;
    const sampleContext = sample.getContext('2d', { willReadFrequently: true })!;
    let path: (Point | undefined)[] = [];
    function draw(now: number) {
      id = requestAnimationFrame(draw);
      const tracker = detector.current;
      if (!tracker || now - last < 45 || element.currentTime === videoTime || element.readyState < 2) return;
      last = now;
      videoTime = element.currentTime;
      const w = element.videoWidth;
      const h = element.videoHeight;
      if (layer.width !== w || layer.height !== h) {
        layer.width = w;
        layer.height = h;
        setAspect(w / h);
        path = [];
      }
      let points: Point[];
      try { points = tracker.detectForVideo(element, now).landmarks[0] ?? []; }
      catch {
        cancelAnimationFrame(id);
        if (recorder.current) recorder.current.onstop = null;
        release();
        setPhase('off');
        onRecordingChange(false);
        setError('Live tracking stopped. Turn on the camera to try again.');
        return;
      }
      const jump = jumpDetector.current.push(videoTime, points);
      if (jumpDetector.current.airborne !== wasAirborne) {
        wasAirborne = jumpDetector.current.airborne;
        setAirborne(wasAirborne);
      }
      if (jump) {
        setJumps(current => [...current.slice(-19), jump]);
        // Leave a moment of landing footage for the marker review.
        if (autoStopRef.current && recorder.current?.state === 'recording') {
          clearTimeout(autoTimer.current);
          autoTimer.current = window.setTimeout(stopRecording, 900);
        }
      }
      if (now - lastQuality >= 500) {
        lastQuality = now;
        const issues = [framingIssue(points), lightingIssue(sampleContext, element, points)].filter(Boolean);
        const key = issues.join(' ');
        if (key === previousIssues) setQuality(current => current.join(' ') === key ? current : issues);
        previousIssues = key;
      }
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = ctx.lineJoin = 'round';
      function line(a: Point, b: Point, color: string, width: number) {
        ctx.beginPath();
        ctx.moveTo(a.x * w, a.y * h);
        ctx.lineTo(b.x * w, b.y * h);
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      }
      if (wireframe) for (const [a, b] of pairs) {
        if (visible(points[a]) && visible(points[b])) {
          line(points[a], points[b], '#142b2b', 6);
          line(points[a], points[b], '#a9ebff', 3);
        }
      }
      if (tracers) {
        const point = pointFor({ time: videoTime, points }, target);
        path.push(point);
        if (path.length > 44) path.shift();
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1], b = path[i];
          if (a && b) line(a, b, '#ffc77c', 4);
        }
        if (point) {
          ctx.beginPath();
          ctx.arc(point.x * w, point.y * h, 6, 0, Math.PI * 2);
          ctx.fillStyle = '#ffc77c';
          ctx.fill();
          ctx.strokeStyle = '#142b2b';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
    }
    id = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(id); ctx.clearRect(0, 0, layer.width, layer.height); };
  }, [cameraOn, target, wireframe, tracers]);

  function stopRecording() {
    clearTimeout(timer.current);
    clearTimeout(autoTimer.current);
    if (recorder.current?.state === 'recording') {
      setPhase('saving');
      recorder.current.stop();
    }
  }

  function record() {
    if (!stream.current || phase !== 'ready') return;
    setError('');
    try {
      const mimeType = types.find(type => MediaRecorder.isTypeSupported(type));
      const capture = new MediaRecorder(stream.current, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      recorder.current = capture;
      let startTime = 0;
      capture.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      capture.onerror = () => {
        clearTimeout(timer.current);
        capture.onstop = null;
        onRecordingChange(false);
        setError('Recording failed. Check your camera and try again.');
        setPhase('ready');
      };
      capture.onstop = () => {
        clearTimeout(timer.current);
        if (!mounted.current) return;
        const duration = (performance.now() - startTime) / 1000;
        if (!chunks.length || duration < .25) {
          onRecordingChange(false);
          setError('Record at least a quarter of a second, including the approach and landing.');
          setPhase('ready');
          return;
        }
        const extension = capture.mimeType.includes('mp4') ? 'mp4' : 'webm';
        const file = new File(chunks, 'Camera jump ' + (slot + 1) + '.' + extension, { type: capture.mimeType });
        onSave(file, slot, Math.min(45, duration));
      };
      capture.start();
      startTime = performance.now();
      onRecordingChange(true);
      setPhase('recording');
      timer.current = window.setTimeout(stopRecording, LIMIT * 1000);
    } catch {
      setError('This browser could not start recording. You can record with your camera app and import the clip.');
    }
  }

  const last = jumps.at(-1);
  return <section className="replay live" aria-label="Live camera">
    <div className="replay-head"><h2>Camera preview</h2>
      {phase === 'recording' && <span className="record-badge" role="status">Recording</span>}
    </div>
    <div className="stage live-stage" style={{aspectRatio: aspect}}>
      <video ref={video} autoPlay muted playsInline />
      <canvas ref={canvas} aria-label="Live motion overlay" />
      {!cameraOn && <div className="empty-view">
        <strong>{phase === 'starting' ? 'Starting camera…' : 'See your jump on live video'}</strong>
        {phase === 'off' && <><span>Set the device down so your approach, takeoff, and landing are in frame.</span>
        <button className="enable-camera" onClick={() => void start()}>Turn on camera</button></>}
      </div>}
    </div>
    {cameraOn && <div className={quality.length ? 'camera-check camera-warning' : 'camera-check'} role="status">
      {quality.length ? <ul>{quality.map(issue => <li key={issue}>{issue}</li>)}</ul> : 'Camera check · Keep your head and feet visible through the jump.'}
    </div>}
    {cameraOn && <div className="live-jump" role="status">
      {airborne ? <strong>In the air…</strong> : last ? <>
        <strong>Jump detected</strong> · about {last.flight.toFixed(2)} s in the air · roughly {inches(last.riseCm)} rise
        {jumps.length > 1 && <span> · {jumps.length} jumps seen, best about {inches(Math.max(...jumps.map(jump => jump.riseCm)))}</span>}
      </> : 'Jump detection is on. Jump with both shoes, hips, and shoulders in view.'}
      {last && !airborne && <small>Preview estimate from live tracking. Record the jump and check its markers for a measurement you can compare.</small>}
    </div>}
    <div className="overlay-tools">
      <label>Track <select aria-label="Live track target" value={target} onChange={event => setTarget(event.target.value as Target)}>
        {targets.map(item => <option key={item}>{item}</option>)}
      </select></label>
      <label><input type="checkbox" checked={tracers} onChange={event => setTracers(event.target.checked)} /> Tracers</label>
      <label><input type="checkbox" checked={wireframe} onChange={event => setWireframe(event.target.checked)} /> Wireframe</label>
      <label><input type="checkbox" checked={autoStop} onChange={event => { setAutoStop(event.target.checked); autoStopRef.current = event.target.checked; }} /> Stop recording after landing</label>
    </div>
    <div className="capture-actions">
      <label>Save as <select aria-label="Save recording as" value={slot} disabled={phase === 'recording' || phase === 'saving'} onChange={event => setSlot(Number(event.target.value))}>
        <option value="0">Jump 1 · Side view</option><option value="1">Jump 2 · Side view</option>
      </select></label>
      {phase === 'ready' && <><button className="record" onClick={record}>Record jump</button><button onClick={() => { release(); setPhase('off'); }}>Turn off camera</button></>}
      {phase === 'recording' && <button className="record" onClick={stopRecording}>Stop recording</button>}
      {phase === 'saving' && <span role="status">Saving recording…</span>}
    </div>
    {error && <p className="error capture-message" role="alert">{error}</p>}
    <p className="capture-message">With “Stop recording after landing” on, the recording ends about a second after the first detected landing. Turn it off to record a set of jumps in one clip (up to 45 seconds) and get numbers for each one. Live capture uses one camera. For two-angle replay, record the other view at the same time and import it under Compare clips.</p>
  </section>;
}
