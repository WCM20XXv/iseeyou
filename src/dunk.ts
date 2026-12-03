import { visible, type Clip } from './tracking';

export type DunkResult = { result: 'made' | 'missed'; reviewed: boolean; at?: number | null };
export type RimSample = { time: number; above: number; net: number };
export type DunkSuggestion = { result: 'made' | 'missed' | 'unclear'; at: number | null; reason: string };

/** Share of pixels with a basketball's orange-to-brown colour in an RGBA buffer. */
export function ballColourShare(pixels: Uint8ClampedArray | number[]) {
  let warm = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    if (r > 50 && r > g * 1.3 && r > b * 1.3) warm++;
  }
  return pixels.length ? warm / (pixels.length / 4) : 0;
}

/**
 * Two boxes around a marked rim, as fractions of the frame: one ball-height tall
 * directly above the rim, and the net just below it. The rim's size in the frame
 * comes from the reach scale when there is one, otherwise from the athlete's
 * torso, which is about one rim diameter long.
 */
export function rimZones(clip: Clip, scale: number | null) {
  const rim = clip.rim;
  if (!rim) return null;
  let diameter: number;
  if (scale) diameter = 45.7 / scale;
  else {
    const torsos = clip.frames.filter(frame => Math.abs(frame.time - clip.takeoff) <= .6).flatMap(frame => {
      const p = frame.points;
      return [11, 12, 23, 24].every(index => visible(p[index])) ? [(p[23].y + p[24].y - p[11].y - p[12].y) / 2] : [];
    }).filter(length => length > .03).sort((a, b) => a - b);
    if (torsos.length < 3) return null;
    diameter = torsos[Math.floor(torsos.length / 2)] * .9;
  }
  const half = diameter / 2 * clip.height / clip.width;
  const box = (x0: number, y0: number, x1: number, y1: number) =>
    ({ x: Math.max(0, x0), y: Math.max(0, y0), width: Math.min(1, x1) - Math.max(0, x0), height: Math.min(1, y1) - Math.max(0, y0) });
  const above = box(rim.x - half, rim.y - diameter * .55, rim.x + half, rim.y - diameter * .03);
  const net = box(rim.x - half * .75, rim.y + diameter * .13, rim.x + half * .75, rim.y + diameter * .87);
  return above.width > 0 && above.height > 0 && net.width > 0 && net.height > 0 ? { above, net } : null;
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
function runs(samples: RimSample[], on: (sample: RimSample) => boolean) {
  const found: { start: number; end: number }[] = [];
  let start: number | null = null;
  samples.forEach((sample, index) => {
    if (on(sample)) start ??= sample.time;
    if (start !== null && (!on(sample) || index === samples.length - 1)) {
      const end = on(sample) ? sample.time : samples[index - 1].time;
      if (end - start >= .07) found.push({ start, end });
      start = null;
    }
  });
  return found;
}

/**
 * Reads the ball-colour share above the rim and in the net over time. A made
 * basket shows the ball above the rim and then, within half a second, in the net.
 * The rim itself is orange, so shares are compared with the start of the window.
 * This is a suggestion for the user to confirm, tuned on very little real footage.
 */
export function judgeDunk(samples: RimSample[]): DunkSuggestion {
  if (samples.length < 8) return { result: 'unclear', at: null, reason: 'There were too few frames around the jump to check the rim.' };
  const early = samples.slice(0, Math.max(3, Math.floor(samples.length * .2)));
  const baseAbove = median(early.map(sample => sample.above)), baseNet = median(early.map(sample => sample.net));
  const atRim = runs(samples, sample => sample.above - baseAbove >= .15);
  if (!atRim.length) return { result: 'unclear', at: null,
    reason: 'No ball-coloured object was seen just above the rim. Check the rim mark, or set the result yourself.' };
  for (const seen of atRim) {
    const through = runs(samples.filter(sample => sample.time >= seen.start && sample.time <= seen.end + .5), sample => sample.net - baseNet >= .06);
    if (through.length) return { result: 'made', at: through[0].start,
      reason: 'The ball was seen above the rim and then inside the net.' };
  }
  return { result: 'missed', at: atRim[0].start,
    reason: 'The ball was seen above the rim but not inside the net afterwards.' };
}

/** Samples the rim zones from the clip's video around the jump. Browser only. */
export async function sampleRim(clip: Clip, scale: number | null, progress: (label: string) => void): Promise<RimSample[]> {
  const zones = rimZones(clip, scale);
  if (!zones || !clip.url) throw Error('Mark the rim in a clip with video first.');
  if (clip.confirmed === false) throw Error('Set the takeoff marker first.');
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  const seek = (event: string, start: () => void) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('The video took too long to read.')), 8000);
    video.addEventListener(event, () => { clearTimeout(timer); resolve(); }, { once: true });
    video.addEventListener('error', () => { clearTimeout(timer); reject(Error('The video could not be read.')); }, { once: true });
    start();
  });
  try {
    await seek('loadeddata', () => { video.src = clip.url!; });
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    const share = (zone: { x: number; y: number; width: number; height: number }) => {
      const w = Math.max(2, Math.round(zone.width * canvas.width)), h = Math.max(2, Math.round(zone.height * canvas.height));
      return ballColourShare(context.getImageData(Math.round(zone.x * canvas.width), Math.round(zone.y * canvas.height), w, h).data);
    };
    const from = Math.max(0, clip.takeoff - .3);
    const to = Math.min(clip.duration - .001, (clip.landing != null && clip.landing > clip.takeoff ? clip.landing : clip.takeoff + .9) + .5);
    const step = 1 / Math.min(60, Math.max(25, clip.fps ?? 30));
    const samples: RimSample[] = [];
    for (let time = from; time <= to; time += step) {
      if (Math.abs(video.currentTime - time) > .0001) await seek('seeked', () => { video.currentTime = time; });
      context.drawImage(video, 0, 0);
      samples.push({ time, above: share(zones.above), net: share(zones.net) });
      if (samples.length % 10 === 0) progress('Checking the rim ' + Math.round((time - from) / (to - from) * 100) + '%…');
    }
    return samples;
  } finally { video.removeAttribute('src'); video.load(); }
}
