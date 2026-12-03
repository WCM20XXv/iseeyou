import { pointFor, visible, type Clip, type Point } from './tracking';

const body = [0, 11, 12, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32];

export function framingIssue(points: Point[]) {
  if (!points.length) return 'Step into view so the camera can see you.';
  const inFrame = (point?: Point) => visible(point) && point.x > .015 && point.x < .985 && point.y > .015 && point.y < .985;
  if (!inFrame(points[0]) || ![27, 28, 31, 32].some(index => inFrame(points[index])))
    return 'Move back or tilt the camera so your head and feet stay in frame.';
  if (body.some(index => visible(points[index]) && !inFrame(points[index])))
    return 'Leave more room around your body, including above your jump.';
  if (![11,12].some(index => inFrame(points[index])) || ![23,24].some(index => inFrame(points[index])) ||
      ![25,26].some(index => inFrame(points[index])) || ![31,32].some(index => inFrame(points[index])))
    return 'Your full body is hard to see. Check for obstructions and keep your shoes visible.';
  return '';
}

export function lightingIssue(context: CanvasRenderingContext2D, video: HTMLVideoElement, points: Point[]) {
  const width = context.canvas.width, height = context.canvas.height;
  context.drawImage(video, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  const hip = visible(points[23]) ? points[23] : undefined;
  const shoulder = visible(points[11]) ? points[11] : undefined;
  let total = 0, dark = 0, bright = 0, torso = 0, torsoCount = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const luma = .2126 * pixels[i] + .7152 * pixels[i+1] + .0722 * pixels[i+2];
    total += luma;
    if (luma < 40) dark++;
    if (luma > 244) bright++;
    if (hip && shoulder && y / height >= shoulder.y && y / height <= hip.y &&
        Math.abs(x / width - (shoulder.x + hip.x) / 2) < .06) {
      torso += luma;
      torsoCount++;
    }
  }
  const count = width * height;
  const mean = total / count;
  if (mean < 57 || dark / count > .72) return 'The video looks dark. Turn on more light or move to a brighter spot.';
  if (mean > 215 || bright / count > .66) return 'The video looks washed out. Move away from direct light or reduce glare.';
  if (torsoCount >= 4 && torso / torsoCount < 58 && bright / count > .12)
    return 'You may be backlit. Put the main light in front of you.';
  return '';
}

export function approachDip(clip: Clip | null) {
  if (!clip || clip.confirmed === false) return null;
  const window = clip.frames.filter(frame => frame.time >= clip.takeoff - .45 && frame.time <= clip.takeoff);
  const hips = window.flatMap(frame => {
    const point = pointFor(frame, 'Hips');
    return point ? [{ time: frame.time, y: point.y }] : [];
  });
  const step = clip.frames.length > 1 ? clip.frames[1].time - clip.frames[0].time : 1 / 60;
  if (hips.length < 6 || hips[hips.length-1].time - hips[0].time < .32 || hips.length / window.length < .8) return null;
  // A short moving average keeps a single shaky landmark from setting the low point.
  const smooth = hips.slice(1, -1).map((point, i) => ({
    time: point.time, y: (hips[i].y + point.y + hips[i+2].y) / 3,
  }));
  const lowest = smooth.reduce((a, b) => a.y >= b.y ? a : b);
  const last = smooth[smooth.length - 1];
  if (lowest.y - last.y < .012 || lowest.time === smooth[0].time) return null;
  const threshold = lowest.y - .15 * (lowest.y - last.y);
  let start = smooth.indexOf(lowest);
  let end = start;
  while (start > 0 && smooth[start - 1].y >= threshold) start--;
  while (end < smooth.length - 1 && smooth[end + 1].y >= threshold) end++;
  const bottom = start > 0 && end < smooth.length - 1 &&
    smooth.slice(start - 1, end + 2).every((point, i, region) => !i || point.time - region[i - 1].time <= step * 1.6)
    ? crossing(smooth[end], smooth[end + 1], threshold) - crossing(smooth[start - 1], smooth[start], threshold)
    : null;
  return { before: clip.takeoff - lowest.time, bottom };
}

export function armRise(clip: Clip | null) {
  if (!clip || clip.confirmed === false) return null;
  const frames = clip.frames.filter(frame => frame.time >= clip.takeoff - .45 && frame.time <= clip.takeoff + .12);
  const step = clip.frames.length > 1 ? clip.frames[1].time - clip.frames[0].time : 1 / 60;
  const lag = Math.max(1, Math.round(.1 / step));
  let strongest: { before: number; rise: number } | null = null;
  for (let i = lag; i < frames.length; i++) {
    for (const [shoulder, wrist] of [[11,15], [12,16]]) {
      const from = frames[i - lag].points, to = frames[i].points;
      if (![from[shoulder], from[wrist], to[shoulder], to[wrist]].every(visible)) continue;
      const rise = (from[wrist].y - from[shoulder].y) - (to[wrist].y - to[shoulder].y);
      if (rise >= .025 && (!strongest || rise > strongest.rise)) {
        const center = (frames[i - lag].time + frames[i].time) / 2;
        strongest = { before: clip.takeoff - center, rise };
      }
    }
  }
  return strongest;
}

function crossing(a: { time: number; y: number }, b: { time: number; y: number }, threshold: number) {
  return a.time + (b.time - a.time) * (threshold - a.y) / (b.y - a.y);
}

export function kneeBendTime(clip: Clip | null, leg: 0 | 1) {
  if (!clip || clip.confirmed === false || clip.takeoff < .5) return null;
  const start = clip.takeoff - .5;
  const step = clip.frames.length > 1 ? clip.frames[1].time - clip.frames[0].time : 1 / 60;
  const frames = clip.frames.filter(frame => frame.time >= start - step && frame.time <= clip.takeoff + step);
  const samples = frames.map(frame => {
    const [hip, knee, ankle] = [23, 25, 27].map(index => frame.points[index + leg]);
    if (![hip, knee, ankle].every(point => visible(point) && point.x > 0 && point.x < 1 && point.y > 0 && point.y < 1)) return null;
    const ax = (hip.x - knee.x) * clip.width, ay = (hip.y - knee.y) * clip.height;
    const bx = (ankle.x - knee.x) * clip.width, by = (ankle.y - knee.y) * clip.height;
    const length = Math.hypot(ax, ay) * Math.hypot(bx, by);
    if (!length) return null;
    const cosine = Math.max(-1, Math.min(1, (ax * bx + ay * by) / length));
    return { time: frame.time, y: Math.acos(cosine) * 180 / Math.PI };
  });
  if (samples.length < 2 || samples.some(sample => sample === null)) return null;
  let duration = 0;
  let covered = 0;
  const threshold = 150;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1]!, b = samples[i]!;
    if (b.time - a.time > step * 1.6) return null;
    const from = Math.max(start, a.time), to = Math.min(clip.takeoff, b.time);
    if (to <= from) continue;
    covered += to - from;
    if (a.y <= threshold && b.y <= threshold) duration += to - from;
    else if ((a.y <= threshold) !== (b.y <= threshold)) {
      const boundary = Math.max(from, Math.min(to, crossing(a, b, threshold)));
      duration += a.y <= threshold ? boundary - from : to - boundary;
    }
  }
  return covered >= .49 ? duration : null;
}

function kneeAngle(clip: Clip, points: Point[], leg: 0 | 1) {
  const [hip, knee, ankle] = [23, 25, 27].map(index => points[index + leg]);
  if (![hip, knee, ankle].every(point => visible(point) && point.x > 0 && point.x < 1 && point.y > 0 && point.y < 1)) return null;
  const ax = (hip.x - knee.x) * clip.width, ay = (hip.y - knee.y) * clip.height;
  const bx = (ankle.x - knee.x) * clip.width, by = (ankle.y - knee.y) * clip.height;
  const length = Math.hypot(ax, ay) * Math.hypot(bx, by);
  if (!length) return null;
  return Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / length))) * 180 / Math.PI;
}

/** Smallest knee angle between two clip times. Each leg needs steady visibility; a 3-sample median rejects single-frame spikes. */
export function deepestKnee(clip: Clip | null, from: number, to: number) {
  if (!clip || to <= from) return null;
  const frames = clip.frames.filter(frame => frame.time >= from && frame.time <= to);
  if (frames.length < 5) return null;
  let best: { angle: number; time: number; leg: 0 | 1 } | null = null;
  for (const leg of [0, 1] as const) {
    const series = frames.map(frame => ({ time: frame.time, angle: kneeAngle(clip, frame.points, leg) }));
    if (series.filter(sample => sample.angle !== null).length / series.length < .8) continue;
    for (let i = 1; i < series.length - 1; i++) {
      const trio = [series[i - 1].angle, series[i].angle, series[i + 1].angle];
      if (trio.some(angle => angle === null)) continue;
      const angle = (trio as number[]).sort((a, b) => a - b)[1];
      if (!best || angle < best.angle) best = { angle, time: series[i].time, leg };
    }
  }
  return best;
}
