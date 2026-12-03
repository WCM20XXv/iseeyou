import { eventIsReviewed } from './events';
import { bodyTrackingUnclearNear, inside } from './quality';
import { frameAt, type Clip, type Frame } from './tracking';

export type ReachSettings = { heightCm: number | null; rimCm: number; standingReachCm: number | null };
export type Reach = {
  /** Centimetres per unit of frame height at the athlete's distance from the camera. */
  scale: number;
  peakReachCm: number | null; peakTime: number | null;
  /** True when a hand left the top of the frame, so the real reach was higher. */
  clipped: boolean;
  hipTravelCm: number | null; flightRiseCm: number | null; agrees: boolean | null;
  /** Null when the scale comes from the rim alone and no height was entered. */
  standingReachCm: number | null; standingReachMeasured: boolean;
  /** Which ruler set the scale, and whether the rim mark and the entered height agree (null when only one is available). */
  scaleSource: 'rim' | 'height'; scalesAgree: boolean | null;
  /** With a marked rim: the first time a hand was above it and within reach of it, or null if never. Undefined without a rim mark. */
  overRimAt?: number | null;
  touchVerticalCm: number | null;
  rimCm: number; toRimCm: number | null; toDunkCm: number | null;
};
/** Body proportions used to turn a tracked pose into centimetres. Population averages, so expect a few percent of error. */
export const proportions = { noseHeight: .915, hand: .108, averageHandCm: 19, standingReach: 1.33, dunkClearanceCm: 15, rimReachCm: 35 };
export const defaultRimCm = 305;

const footY = (frame: Frame) => {
  const p = frame.points;
  if (![27, 28].every(index => inside(p[index])) || ![31, 32].some(index => inside(p[index]))) return null;
  return Math.max(...[27, 28, 29, 30, 31, 32].filter(index => inside(p[index])).map(index => p[index].y));
};
const hipY = (frame?: Frame) => frame && inside(frame.points[23]) && inside(frame.points[24])
  ? (frame.points[23].y + frame.points[24].y) / 2 : null;
const percentile = (values: number[], fraction: number) =>
  [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * fraction))];

/**
 * Scales a side-view clip, then measures how high the hands and hips travelled.
 * A rim marked in the video is the preferred ruler because its height is known
 * and it sits where the jump happens; otherwise the athlete's standing height is
 * used. Assumes a level, fixed camera and an athlete who stays about the same
 * distance from it. Returns a reason when it cannot measure.
 */
export function measureReach(clip: Clip | null, settings: ReachSettings): { reach: Reach | null; reason: string } {
  const no = (reason: string) => ({ reach: null, reason });
  if (!clip) return no('Add a side-view clip to measure reach.');
  const entered = settings.heightCm;
  const height = entered != null && Number.isFinite(entered) && entered >= 120 && entered <= 230 ? entered : null;
  const rim = clip.rim && inside(clip.rim) ? clip.rim : null;
  if (height === null && !rim)
    return no('Enter your height (between 4 ft and 7 ft 6 in) or mark the rim in the video to measure reach and distance to the rim.');
  if (clip.confirmed === false || !eventIsReviewed(clip, 'takeoff')) return no('Check the takeoff marker to measure reach.');
  if (clip.trackingVerified === false) return no('Reach is withheld because the tracked athlete has not been verified for this clip.');
  const takeoff = clip.takeoff;
  const end = clip.landing != null && clip.landing > takeoff ? clip.landing : Math.min(clip.duration, takeoff + .9);
  if (bodyTrackingUnclearNear(clip, takeoff - .3, end)) return no('Reach is withheld because the hips were unclear or jumped abruptly around the jump.');

  const stance = clip.frames.filter(frame => frame.time >= takeoff - .25 && frame.time <= takeoff - .02)
    .flatMap(frame => { const foot = footY(frame); return foot === null ? [] : [foot]; });
  if (stance.length < 2) return no('Reach needs both feet in view just before takeoff.');
  const floor = percentile(stance, .5);
  const rimCm = Number.isFinite(settings.rimCm) && settings.rimCm >= 150 && settings.rimCm <= 320 ? settings.rimCm : defaultRimCm;

  const upright = clip.frames.filter(frame => frame.time >= takeoff - 1.2 && frame.time <= takeoff - .02).flatMap(frame => {
    const foot = footY(frame), nose = frame.points[0];
    return foot !== null && inside(nose) && foot - nose.y > .12 ? [foot - nose.y] : [];
  });
  // The tallest poses before takeoff are the closest to standing upright.
  const heightScale = height !== null && upright.length >= 6 ? height * proportions.noseHeight / percentile(upright, .85) : null;
  if (rim && floor - rim.y < .15) return no('The rim mark is too close to the floor. Mark the front of the rim again.');
  const rimScale = rim ? rimCm / (floor - rim.y) : null;
  if (rimScale === null && heightScale === null) return no('Reach needs the head and both feet in view for the second before takeoff.');
  const scale = rimScale ?? heightScale!;
  const scalesAgree = rimScale !== null && heightScale !== null ? Math.abs(rimScale - heightScale) <= heightScale * .15 : null;
  const hand = height !== null ? height * proportions.hand : proportions.averageHandCm;

  const flight = clip.frames.filter(frame => frame.time >= takeoff && frame.time <= end);
  let peak: { y: number; time: number } | null = null, clipped = false, overRimAt: number | null = null;
  const sideways = scale * clip.width / clip.height;
  for (const frame of flight) for (const [wrist, shoulder] of [[15, 11], [16, 12]]) {
    const point = frame.points[wrist], top = frame.points[shoulder];
    if (point && (point.visibility ?? 1) >= .5 && point.y <= .02) clipped = true;
    if (!inside(point) || !inside(top) || point.y >= top.y) continue;
    if (!peak || point.y < peak.y) peak = { y: point.y, time: frame.time };
    // Fingertips above the rim and within about a rim's width of where it was marked.
    if (rim && overRimAt === null && (rim.y - point.y) * scale + hand > 0 && Math.abs(point.x - rim.x) * sideways <= proportions.rimReachCm)
      overRimAt = frame.time;
  }
  const toRimCm = !peak ? null : rim ? (rim.y - peak.y) * scale + hand : (floor - peak.y) * scale + hand - rimCm;
  const peakReachCm = toRimCm === null ? null : toRimCm + rimCm;

  const start = hipY(frameAt(clip.frames, takeoff));
  const hips = flight.flatMap(frame => { const y = hipY(frame); return y === null ? [] : [y]; });
  const hipTravelCm = start !== null && hips.length >= 3 ? Math.max(0, (start - Math.min(...hips)) * scale) : null;
  const flightRiseCm = clip.landing != null && clip.landing > takeoff && eventIsReviewed(clip, 'landing')
    ? 9.80665 * (clip.landing - takeoff) ** 2 / 8 * 100 : null;
  const agrees = hipTravelCm !== null && flightRiseCm !== null
    ? Math.abs(hipTravelCm - flightRiseCm) <= Math.max(8, flightRiseCm * .3) : null;

  const measured = height !== null && settings.standingReachCm != null && settings.standingReachCm > height && settings.standingReachCm < height * 1.6;
  const standingReachCm = measured ? settings.standingReachCm! : height !== null ? height * proportions.standingReach : null;
  return { reason: '', reach: {
    scale, scaleSource: rimScale !== null ? 'rim' : 'height', scalesAgree,
    peakReachCm, peakTime: peak?.time ?? null, clipped, hipTravelCm, flightRiseCm, agrees,
    standingReachCm, standingReachMeasured: measured,
    touchVerticalCm: peakReachCm === null || standingReachCm === null ? null : peakReachCm - standingReachCm,
    rimCm, toRimCm, toDunkCm: toRimCm === null ? null : proportions.dunkClearanceCm - toRimCm,
    overRimAt: rim ? overRimAt : undefined,
  } };
}

/** Measurements are stored in metric and shown in feet and inches. */
export const imperial = (cm: number) => {
  const inches = Math.round(cm / 2.54);
  return Math.floor(inches / 12) + ' ft ' + inches % 12 + ' in';
};
export const inches = (cm: number) => {
  const value = Math.round(Math.abs(cm) / 2.54 * 2) / 2;
  return (Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)) + ' in';
};
export const feetPerSecond = (metresPerSecond: number) => (metresPerSecond * 3.28084).toFixed(1) + ' ft/s';
