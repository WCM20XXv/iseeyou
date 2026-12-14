import { visible, type Frame, type Point } from './tracking';

/**
 * Shared body geometry for posture, mobility, and symmetry checks.
 * Landmarks are MediaPipe pose indices in image fractions. Every angle is
 * computed in pixel space (x scaled by width, y by height) so that a wide
 * frame does not stretch the result. Left and right are the person's own
 * left and right, as MediaPipe labels them.
 */
export const L = {
  nose: 0, leftEar: 7, rightEar: 8,
  leftShoulder: 11, rightShoulder: 12, leftElbow: 13, rightElbow: 14, leftWrist: 15, rightWrist: 16,
  leftHip: 23, rightHip: 24, leftKnee: 25, rightKnee: 26, leftAnkle: 27, rightAnkle: 28,
  leftHeel: 29, rightHeel: 30, leftToe: 31, rightToe: 32,
} as const;
export type Side = 'left' | 'right';
export const sides: Side[] = ['left', 'right'];
/** Landmark index for one side, given the left index (right is always left + 1). */
export const of = (leftIndex: number, side: Side) => side === 'left' ? leftIndex : leftIndex + 1;
export type Size = { width: number; height: number };

export const solid = (point?: Point, min = .5): point is Point =>
  visible(point) && (point.visibility ?? 1) >= min && point.x > -.05 && point.x < 1.05 && point.y > -.05 && point.y < 1.05;
export const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Angle at `b` between b→a and b→c, in degrees (0 to 180). */
export function jointAngle(a: Point, b: Point, c: Point, size: Size) {
  const ax = (a.x - b.x) * size.width, ay = (a.y - b.y) * size.height;
  const cx = (c.x - b.x) * size.width, cy = (c.y - b.y) * size.height;
  const length = Math.hypot(ax, ay) * Math.hypot(cx, cy);
  if (!length) return null;
  return Math.acos(Math.max(-1, Math.min(1, (ax * cx + ay * cy) / length))) * 180 / Math.PI;
}
/** Angle of the line from `a` to `b` against the horizontal, in degrees. Positive when `b` is lower in the image. */
export function tilt(a: Point, b: Point, size: Size) {
  return Math.atan2((b.y - a.y) * size.height, (b.x - a.x) * size.width) * 180 / Math.PI;
}
/** Angle of the line from `from` up to `to` against the vertical. Positive when `to` is to the image right of `from`. */
export function lean(from: Point, to: Point, size: Size) {
  return Math.atan2((to.x - from.x) * size.width, (from.y - to.y) * size.height) * 180 / Math.PI;
}
export const distance = (a: Point, b: Point, size: Size) => Math.hypot((a.x - b.x) * size.width, (a.y - b.y) * size.height);

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * One steady pose from a run of frames: the per-landmark median of frames
 * where it was visible. Also reports how much the trunk moved, so a check
 * can refuse to measure someone who was not standing still.
 */
export function steadyPose(frames: Frame[], required: number[]) {
  if (frames.length < 5) return { pose: null, reason: 'Hold the position a little longer so the camera can take a steady reading.' };
  const coverage = required.map(index => frames.filter(frame => solid(frame.points[index])).length / frames.length);
  if (coverage.some(share => share < .8))
    return { pose: null, reason: 'Some body points needed for this check were hidden. Keep your whole body in frame, facing the camera as the check asks.' };
  const pose: Point[] = [];
  for (let index = 0; index < 33; index++) {
    const seen = frames.map(frame => frame.points[index]).filter(point => solid(point));
    if (seen.length < frames.length * .5) continue;
    pose[index] = { x: median(seen.map(p => p.x)), y: median(seen.map(p => p.y)),
      visibility: median(seen.map(p => p.visibility ?? 1)) };
  }
  const trunk = frames.flatMap(frame => {
    const p = frame.points;
    return solid(p[11]) && solid(p[12]) && solid(p[23]) && solid(p[24]) ? [mid(mid(p[11], p[12]), mid(p[23], p[24]))] : [];
  });
  const center = trunk.length ? { x: median(trunk.map(p => p.x)), y: median(trunk.map(p => p.y)) } : null;
  const sway = center ? Math.max(...trunk.map(p => Math.hypot(p.x - center.x, p.y - center.y))) : 0;
  const scale = solid(pose[11]) && solid(pose[23]) ? Math.abs(pose[23].y - pose[11].y) || 1 : 1;
  if (sway / scale > .2) return { pose: null, reason: 'You moved during the reading. Stand still for the whole countdown and try again.' };
  return { pose, reason: '' };
}

/**
 * Which way a side-view subject faces: +1 when facing image right, -1 when facing image left.
 * The nose sits ahead of the ears, so the sign of nose minus ear midpoint gives it.
 */
export function facing(pose: Point[]): 1 | -1 | 0 {
  const ears = [pose[7], pose[8]].filter(point => solid(point)) as Point[];
  if (!solid(pose[0]) || !ears.length) return 0;
  const ear = ears.reduce((sum, p) => sum + p.x, 0) / ears.length;
  return Math.abs(pose[0].x - ear) < .004 ? 0 : pose[0].x > ear ? 1 : -1;
}

/** The side whose landmarks the camera sees best, for a side view where the far limbs are partly hidden. */
export function nearSide(pose: Point[], indices: number[]): Side {
  const score = (side: Side) => indices.reduce((sum, index) => sum + (pose[of(index, side)]?.visibility ?? 0), 0);
  return score('left') >= score('right') ? 'left' : 'right';
}

/**
 * Knee position in the frontal plane (front view), as the frontal plane projection angle:
 * 0 when hip, knee, and ankle line up; positive when the knee falls inward (valgus),
 * negative when it bows outward. Needs the person facing the camera.
 */
export function kneeValgus(pose: Point[], side: Side, size: Size) {
  const hip = pose[of(L.leftHip, side)], knee = pose[of(L.leftKnee, side)], ankle = pose[of(L.leftAnkle, side)];
  if (![hip, knee, ankle].every(point => solid(point))) return null;
  const angle = jointAngle(hip, knee, ankle, size);
  if (angle === null) return null;
  // Where the knee sits relative to the straight hip to ankle line, in pixels.
  const t = (knee.y - hip.y) / ((ankle.y - hip.y) || 1e-6);
  const lineX = hip.x + (ankle.x - hip.x) * t;
  const offset = (knee.x - lineX) * size.width;
  // Facing the camera, the person's left side is on the image right, so inward means toward image left for the left knee.
  const midline = (pose[L.leftHip].x + pose[L.rightHip].x) / 2;
  const toward = Math.sign((midline - lineX) * size.width);
  return (180 - angle) * (Math.sign(offset) === toward ? 1 : -1);
}

/** Absolute difference between two sides and the share of the larger value, for imbalance checks. */
export function asymmetry(left: number | null, right: number | null) {
  if (left === null || right === null) return null;
  const difference = Math.abs(left - right);
  const larger = Math.max(Math.abs(left), Math.abs(right));
  return { difference, share: larger ? difference / larger : 0, lower: left < right ? 'left' as Side : left > right ? 'right' as Side : null };
}
