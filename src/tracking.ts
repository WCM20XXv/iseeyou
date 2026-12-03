import { suggestJumpEvents, type EventName, type JumpSuggestions } from './events';
import { withJumps } from './sets';
export type Point = { x: number; y: number; visibility?: number };
export type TrackingArea = { x: number; y: number; width: number; height: number };
export type Frame = { time: number; points: Point[] };
export type Clip = {
  name: string; url?: string; duration: number; fps?: number; takeoff: number;
  landing: number | null; penultimate?: number | null; plant?: number | null;
  suggestions?: JumpSuggestions; reviewedEvents?: EventName[]; trackingVerified?: boolean; alignment?: 'estimated' | 'reviewed' | 'none'; libraryId?: string; note?: string;
  confirmed?: boolean; frames: Frame[]; width: number; height: number;
  /** Where the user marked the front of the rim, as a fraction of the frame. */
  rim?: { x: number; y: number } | null;
  /** Whether the dunk went in: a suggestion from the rim check until the user confirms it. */
  dunk?: { result: 'made' | 'missed'; reviewed: boolean; at?: number | null } | null;
  /** Present when the clip holds a set of two or more jumps. The clip's own markers describe `activeJump`. */
  jumps?: SetJump[]; activeJump?: number;
};
/** The saved markers of one jump in a set, swapped into the clip when that jump is selected. */
export type SetJump = {
  suggestions: JumpSuggestions; takeoff: number; landing: number | null; plant: number | null; penultimate: number | null;
  reviewedEvents: EventName[]; alignment: 'estimated' | 'reviewed' | 'none'; confirmed: boolean;
  dunk?: Clip['dunk'];
};

const version = '0.10.32';
const packageUrl = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + version;
type Detector = { detectForVideo(video: HTMLVideoElement | HTMLCanvasElement, timestamp: number): { landmarks: Point[][] }; close(): void };
let runtime: Promise<{ make: () => Promise<Detector> }> | undefined;
export function loadRuntime() {
  runtime ??= (async () => {
    const moduleUrl = packageUrl + '/vision_bundle.mjs';
    const { FilesetResolver, PoseLandmarker } = await import(moduleUrl);
    const files = await FilesetResolver.forVisionTasks(packageUrl + '/wasm');
    return { make: () => PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task' },
      runningMode: 'VIDEO', numPoses: 1,
    }) };
  })().catch(error => { runtime = undefined; throw error; });
  return runtime;
}

function onVideo(video: HTMLVideoElement, event: string, start: () => void) {
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timer);
      video.removeEventListener(event, success);
      video.removeEventListener('error', failure);
      error ? reject(error) : resolve();
    };
    const success = () => finish();
    const failure = () => finish(new Error('This video could not be decoded. Try an H.264 MP4.'));
    const timer = setTimeout(() => finish(new Error('Video decoding timed out. Try a shorter MP4.')), 8000);
    video.addEventListener(event, success, { once: true });
    video.addEventListener('error', failure, { once: true });
    start();
  });
}

export async function analyze(file: File, progress: (label: string) => void, recordedDuration?: number, area?: TrackingArea): Promise<Clip> {
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  let detector: Detector | undefined;
  let keepUrl = false;
  try {
    await onVideo(video, 'loadeddata', () => { video.src = url; });
    // Some MediaRecorder WebM files omit a duration in their header.
    const duration = Number.isFinite(video.duration) ? video.duration : recordedDuration ?? video.duration;
    if (!Number.isFinite(duration) || duration < 0.2 || duration > 45)
      throw new Error('Trim the clip to between 0.2 and 45 seconds, including the approach and landing.');
    const original:Clip={name:file.name,url,duration,takeoff:0,landing:null,confirmed:false,alignment:'none',
      trackingVerified:false,frames:[],width:video.videoWidth,height:video.videoHeight};
    progress('Loading pose tracker…');
    try { detector = await (await loadRuntime()).make(); }
    catch {
      keepUrl=true;
      return {...original,note:'The pose tracker could not load. The original video is available for playback and saving; check your connection and reimport to retry tracking.'};
    }
    const crop = area ? document.createElement('canvas') : null;
    const cropWidth = area ? video.videoWidth * area.width : 0;
    const cropHeight = area ? video.videoHeight * area.height : 0;
    if (crop) {
      const scale = Math.max(1, 480 / Math.max(cropWidth, cropHeight));
      crop.width = Math.round(cropWidth * scale);
      crop.height = Math.round(cropHeight * scale);
    }
    const context = crop?.getContext('2d');
    const frames: Frame[] = [];
    const rate = 60;
    for (let frame = 0; frame / rate < duration; frame++) {
      const time = frame / rate;
      if (Math.abs(video.currentTime - time) > 0.0001)
        await onVideo(video, 'seeked', () => { video.currentTime = time; });
      if (area && crop && context)
        context.drawImage(video, area.x * video.videoWidth, area.y * video.videoHeight, cropWidth, cropHeight, 0, 0, crop.width, crop.height);
      const pose = detector.detectForVideo(context && crop ? crop : video, time * 1000).landmarks[0] ?? [];
      const points = area ? pose.map(point => ({
        ...point, x: area.x + point.x * area.width, y: area.y + point.y * area.height,
      })) : pose;
      frames.push({ time, points });
      if (frame % 12 === 0) {
        progress('Tracking ' + Math.round(time / duration * 100) + '%…');
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    if (frames.filter(frame => pointFor(frame, 'Hips')).length < 4) {
      keepUrl=true;
      return {...original,frames,note:'The athlete could not be tracked reliably. The original video can still be saved and marked manually.'};
    }
    keepUrl = true;
    const suggestions = suggestJumpEvents({frames,duration});
    return withJumps({ name:file.name,url,duration,takeoff:suggestions.takeoff ?? 0,landing:suggestions.landing,
      plant:suggestions.plant,penultimate:suggestions.penultimate,frames,
      width:video.videoWidth,height:video.videoHeight,suggestions,reviewedEvents:[],
      confirmed:suggestions.takeoff !== null,alignment:suggestions.takeoff !== null ? 'estimated' : 'none' });
  } finally {
    detector?.close();
    video.removeAttribute('src');
    video.load();
    if (!keepUrl) URL.revokeObjectURL(url);
  }
}

export function visible(point?: Point): point is Point {
  return !!point && (point.visibility ?? 1) >= 0.5 && Number.isFinite(point.x) && Number.isFinite(point.y);
}
export const targets = ['Hips', 'Left wrist', 'Right wrist', 'Left shoe', 'Right shoe'] as const;
export type Target = typeof targets[number];
export function pointFor(frame: Frame, target: Target): Point | undefined {
  const p = frame.points;
  if (target === 'Hips') {
    return visible(p[23]) && visible(p[24]) ? { x: (p[23].x + p[24].x) / 2, y: (p[23].y + p[24].y) / 2 } : undefined;
  }
  const point = p[({ 'Left wrist': 15, 'Right wrist': 16, 'Left shoe': 31, 'Right shoe': 32 })[target]];
  return visible(point) ? point : undefined;
}

export function demoClip(attempt: number, view: number): Clip {
  const flight = attempt ? .62 : .52;
  const frames = Array.from({ length: 151 }, (_, i) => {
    const time = i / 60;
    const t = time - 1.1;
    const approach = Math.min(0, t);
    const airborne = Math.max(0, Math.min(t, flight));
    const rise = 1.82 * airborne * (flight - airborne);
    const dip = Math.max(0, 1 - Math.abs(t + (attempt ? .20 : .13)) * 6) * (attempt ? .049 : .063);
    const x = view ? .52 + (attempt ? .08 : -.04) * Math.max(0, t) : .55 + approach * .28 + Math.max(0, t) * .15;
    const y = .594 + dip - rise;
    const stride = t < 0 ? Math.sin(t * 18) * Math.min(.092, -t * .35) : 0;
    const swing = Math.max(-.11, Math.min(.15, (t + (attempt ? .16 : .10)) * .58));
    const points: Point[] = [];
    for (const side of [-1, 1]) {
      const index = side === -1 ? 0 : 1;
      const offset = side * (view ? .025 : .012);
      const hipX = x + offset;
      const shoulderX = hipX + (view ? offset * .6 : .022 + dip * .48);
      const lift = Math.max(0, Math.sin(Math.PI * airborne / flight)) * (side === 1 ? .055 : .025);
      const footX = hipX + side * stride + (view ? side * .025 : -.012);
      const footY = .84 - rise - lift - Math.max(0, side * stride) * .55;
      points[11 + index] = { x: shoulderX, y: y - .192 };
      points[13 + index] = { x: shoulderX + (view ? side * .035 : swing * .46), y: y - .115 - swing * .78 };
      points[15 + index] = { x: shoulderX + (view ? side * .054 : swing * .82), y: y - .058 - swing * 1.9 };
      points[23 + index] = { x: hipX, y };
      points[25 + index] = { x: (hipX + footX) / 2 + (view ? 0 : .027 + dip * .45), y: (y + footY) / 2 };
      points[27 + index] = { x: footX, y: footY - .023 };
      points[29 + index] = { x: footX - .012, y: footY };
      points[31 + index] = { x: footX + .018, y: footY };
    }
    points[0] = { x: (points[11].x + points[12].x) / 2, y: y - .256 };
    return { time, points };
  });
  return { name: 'Sample jump ' + (attempt + 1), duration: 2.5, takeoff: 1.1, landing: 1.1 + flight, frames, width: 960, height: 540 };
}

/** A synthetic standing set: five two-foot jumps that get lower as the athlete tires. */
export function demoSet(): Clip {
  const flights = [.60, .62, .58, .55, .51], starts = [1.2, 3.6, 6.0, 8.4, 10.8];
  const frames = Array.from({ length: 13 * 60 }, (_, i) => {
    const time = i / 60;
    let k = 0;
    for (let j = 0; j < starts.length; j++) if (Math.abs(time - starts[j] - .3) < Math.abs(time - starts[k] - .3)) k = j;
    const flight = flights[k], t = time - starts[k];
    const airborne = Math.max(0, Math.min(t, flight));
    const rise = 1.82 * airborne * (flight - airborne);
    const dip = Math.max(0, 1 - Math.abs(t + .14) * 5) * (.05 + k * .004) + Math.max(0, 1 - Math.abs(t - flight - .12) * 6) * .04;
    const y = .594 + dip - rise;
    const swing = Math.max(-.11, Math.min(.15, (t + .12) * .58)) * (t < flight + .3 ? 1 : 0);
    const points: Point[] = [];
    for (const side of [-1, 1]) {
      const index = side === -1 ? 0 : 1;
      const hipX = .5 + side * .012;
      const shoulderX = hipX + .022 + dip * .48;
      const lift = Math.max(0, Math.sin(Math.PI * airborne / flight)) * (side === 1 ? .055 : .025);
      const footX = hipX - .012, footY = .84 - rise - lift;
      points[11 + index] = { x: shoulderX, y: y - .192 };
      points[13 + index] = { x: shoulderX + swing * .46, y: y - .115 - swing * .78 };
      points[15 + index] = { x: shoulderX + swing * .82, y: y - .058 - swing * 1.9 };
      points[23 + index] = { x: hipX, y };
      points[25 + index] = { x: (hipX + footX) / 2 + .027 + dip * .45, y: (y + footY) / 2 };
      points[27 + index] = { x: footX, y: footY - .023 };
      points[29 + index] = { x: footX - .012, y: footY };
      points[31 + index] = { x: footX + .018, y: footY };
    }
    points[0] = { x: (points[11].x + points[12].x) / 2, y: y - .256 };
    return { time, points };
  });
  const clip: Clip = { name: 'Sample set', duration: 13, takeoff: 0, landing: null, frames, width: 960, height: 540,
    confirmed: false, alignment: 'none', trackingVerified: true,
    note: 'Sample set of five standing jumps. Record or import your own set to replace it.' };
  return withJumps({ ...clip, ...(() => { const s = suggestJumpEvents(clip); return { takeoff: s.takeoff ?? 0, landing: s.landing, suggestions: s,
    confirmed: s.takeoff !== null, alignment: s.takeoff !== null ? 'estimated' as const : 'none' as const, reviewedEvents: [] }; })() });
}

export const pairs = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],
  [23,25],[25,27],[24,26],[26,28],[27,29],[29,31],[28,30],[30,32]];


export function frameAt(frames: Frame[], time: number): Frame | undefined {
  if (!frames.length) return undefined;
  let lo = 0, hi = frames.length - 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (frames[mid].time < time) lo = mid + 1;
    else hi = mid;
  }
  const previous = frames[Math.max(0, lo - 1)];
  return Math.abs(previous.time - time) <= Math.abs(frames[lo].time - time) ? previous : frames[lo];
}
