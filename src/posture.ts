import { L, facing, lean, mid, nearSide, of, solid, steadyPose, tilt, type Side, type Size } from './body';
import type { Frame, Point } from './tracking';

export type View = 'front' | 'side';
export type BodyMetric = {
  key: string; label: string; value: number | null; unit: '°' | '%' | 's' | '';
  /** Per-side values when the metric has two sides. */
  left?: number | null; right?: number | null;
  /** Plain words for the value, such as "left shoulder lower". */
  note?: string;
};
export type BodyFinding = {
  id: string; kind: 'fix' | 'keep'; title: string;
  /** What was measured. */
  evidence: string;
  /** Something to try. Empty for findings that look fine. */
  cue: string;
  /** A general exercise idea. Empty for findings that look fine. */
  exercise: string;
  /** Larger is further from the guide range; fixes are listed by weight. */
  weight: number;
  /** Clip or capture time worth looking at, when there is one. */
  at?: number | null;
};
export type BodyResult = { metrics: BodyMetric[]; findings: BodyFinding[]; reason: string; pose: Point[] | null; at: number | null };

/**
 * Guide values are general rules of thumb for a single 2D camera. They are
 * starting points to tune against the research team's own recordings, not
 * clinical thresholds, so findings are phrased as things to check, never as
 * a diagnosis.
 */
export const postureGuide = {
  shoulderTilt: 3, hipTilt: 3, headTilt: 4, trunkShift: 3, headShift: .12,
  forwardHead: 15, trunkForward: 8, trunkBack: -8, hipsForward: 8,
};
const deg = (value: number) => Math.abs(value).toFixed(1) + '°';
export const safety = 'These are screening estimates from one camera, not a diagnosis. Stop any exercise that causes pain and see a physical therapist or doctor for pain, numbness, or an injury.';
export const sorted = (findings: BodyFinding[]) =>
  findings.sort((a, b) => Number(b.kind === 'fix') - Number(a.kind === 'fix') || b.weight - a.weight);

const frontRequired = [L.nose, L.leftShoulder, L.rightShoulder, L.leftHip, L.rightHip, L.leftAnkle, L.rightAnkle];

/** The side of the person that sits on the image right, for a front view. Facing the camera, that is their left. */
function imageRightSide(pose: Point[]): Side {
  return pose[L.leftShoulder].x >= pose[L.rightShoulder].x ? 'left' : 'right';
}

/** Standing posture from a few seconds of standing still. */
export function assessPosture(frames: Frame[], view: View, size: Size): BodyResult {
  // A side view hides the far limbs, so ask only for the near side to be visible.
  const steady = view === 'front' ? steadyPose(frames, frontRequired) : (() => {
    const probe = steadyPose(frames, [L.nose]);
    if (!probe.pose) return probe;
    const side = nearSide(probe.pose, [L.leftEar, L.leftShoulder, L.leftHip, L.leftAnkle]);
    return steadyPose(frames, [L.nose, ...[L.leftEar, L.leftShoulder, L.leftHip, L.leftKnee, L.leftAnkle].map(index => of(index, side))]);
  })();
  const at = frames.length ? frames[frames.length >> 1].time : null;
  if (!steady.pose) return { metrics: [], findings: [], reason: steady.reason, pose: null, at };
  const pose = steady.pose;
  return view === 'front' ? frontPosture(pose, size, at) : sidePosture(pose, size, at);
}

function frontPosture(pose: Point[], size: Size, at: number | null): BodyResult {
  const findings: BodyFinding[] = [];
  const right = imageRightSide(pose), leftOfImage: Side = right === 'left' ? 'right' : 'left';
  const level = (a: number, key: string, label: string) => {
    const first = pose[of(a, leftOfImage)], second = pose[of(a, right)];
    if (!solid(first) || !solid(second)) return { key, label, value: null, unit: '°' as const };
    const angle = tilt(first, second, size);
    const lower: Side = second.y > first.y ? right : leftOfImage;
    return { key, label, value: Math.abs(angle), unit: '°' as const, note: Math.abs(angle) < .5 ? 'level' : lower + ' side lower' };
  };
  const shoulders = level(L.leftShoulder, 'shoulderTilt', 'Shoulder height difference');
  const hips = level(L.leftHip, 'hipTilt', 'Hip height difference');
  const ears = solid(pose[L.leftEar]) && solid(pose[L.rightEar]) ? level(L.leftEar, 'headTilt', 'Head tilt')
    : { key: 'headTilt', label: 'Head tilt', value: null, unit: '°' as const };
  const shoulderMid = mid(pose[L.leftShoulder], pose[L.rightShoulder]), hipMid = mid(pose[L.leftHip], pose[L.rightHip]);
  const shift = lean(hipMid, shoulderMid, size);
  const shiftSide: Side = shift > 0 ? right : leftOfImage;
  const width = Math.abs(pose[L.leftShoulder].x - pose[L.rightShoulder].x) || 1e-6;
  const head = (pose[L.nose].x - shoulderMid.x) / width;
  const headSide: Side = head > 0 ? right : leftOfImage;
  const metrics: BodyMetric[] = [shoulders, hips, ears,
    { key: 'trunkShift', label: 'Trunk lean to one side', value: Math.abs(shift), unit: '°', note: Math.abs(shift) < .5 ? 'upright' : 'toward the ' + shiftSide },
    { key: 'headShift', label: 'Head off center', value: Math.abs(head) * 100, unit: '%', note: 'of shoulder width, toward the ' + headSide },
  ];
  const check = (value: number | null | undefined, limit: number) => value != null && value >= limit;
  if (check(shoulders.value, postureGuide.shoulderTilt)) findings.push({ id: 'shoulders', kind: 'fix', title: 'Uneven shoulders',
    evidence: 'Your shoulders differ in height by about ' + deg(shoulders.value!) + ', with the ' + shoulders.note + '.',
    cue: 'Notice whether you carry bags or lean on one side. Relax both shoulders down before you start.',
    exercise: 'Wall slides and band pull-aparts, 2 sets of 10, plus one-arm farmer carries on the lower side.', weight: shoulders.value! / postureGuide.shoulderTilt });
  else if (shoulders.value != null) findings.push({ id: 'shoulders', kind: 'keep', title: 'Level shoulders', evidence: 'Shoulder heights differ by about ' + deg(shoulders.value) + '.', cue: '', exercise: '', weight: 0 });
  if (check(hips.value, postureGuide.hipTilt)) findings.push({ id: 'hips', kind: 'fix', title: 'Uneven hips',
    evidence: 'Your hips differ in height by about ' + deg(hips.value!) + ', with the ' + hips.note + '. Hip points are harder for the tracker to place, so recheck with tight clothing.',
    cue: 'Stand with weight even on both feet. Check whether you usually rest on one leg.',
    exercise: 'Side planks and single-leg glute bridges on both sides, 2 sets each, with an extra set on the weaker side.', weight: hips.value! / postureGuide.hipTilt });
  else if (hips.value != null) findings.push({ id: 'hips', kind: 'keep', title: 'Level hips', evidence: 'Hip heights differ by about ' + deg(hips.value) + '.', cue: '', exercise: '', weight: 0 });
  if (check(ears.value, postureGuide.headTilt)) findings.push({ id: 'head-tilt', kind: 'fix', title: 'Head tilted to one side',
    evidence: 'Your head tilts about ' + deg(ears.value!) + ', with the ' + ears.note + '.', cue: 'Level your eyes with the horizon and lengthen through the top of your head.',
    exercise: 'Gentle neck side stretches, 3 holds of 20 seconds each side, and chin tucks.', weight: ears.value! / postureGuide.headTilt });
  if (Math.abs(shift) >= postureGuide.trunkShift) findings.push({ id: 'trunk-shift', kind: 'fix', title: 'Trunk leans to one side',
    evidence: 'Your shoulders sit about ' + deg(shift) + ' toward the ' + shiftSide + ' of your hips.', cue: 'Stack your ribs over your pelvis and spread weight evenly through both feet.',
    exercise: 'Suitcase carries and side planks, both sides, 2 sets each.', weight: Math.abs(shift) / postureGuide.trunkShift });
  else findings.push({ id: 'trunk-shift', kind: 'keep', title: 'Trunk centered', evidence: 'Shoulders sit within ' + deg(shift) + ' of straight above the hips.', cue: '', exercise: '', weight: 0 });
  if (Math.abs(head) >= postureGuide.headShift) findings.push({ id: 'head-shift', kind: 'fix', title: 'Head shifted to one side',
    evidence: 'Your nose sits ' + Math.round(Math.abs(head) * 100) + '% of your shoulder width toward the ' + headSide + ' of center.', cue: 'Center your head between your shoulders.',
    exercise: 'Chin tucks against a wall, 2 sets of 10 with a 5 second hold.', weight: Math.abs(head) / postureGuide.headShift });
  return { metrics, findings: sorted(findings), reason: '', pose, at };
}

function sidePosture(pose: Point[], size: Size, at: number | null): BodyResult {
  const forward = facing(pose);
  if (!forward) return { metrics: [], findings: [], reason: 'Turn so the camera sees you from the side, with your face in profile.', pose, at };
  const side = nearSide(pose, [L.leftEar, L.leftShoulder, L.leftHip, L.leftAnkle]);
  const ear = pose[of(L.leftEar, side)], shoulder = pose[of(L.leftShoulder, side)], hip = pose[of(L.leftHip, side)], ankle = pose[of(L.leftAnkle, side)];
  // Positive means toward the way the person faces.
  const ahead = (from: Point | undefined, to: Point | undefined) => solid(from) && solid(to) ? lean(from, to, size) * forward : null;
  const head = ahead(shoulder, ear), trunk = ahead(hip, shoulder), hips = ahead(ankle, hip);
  const metrics: BodyMetric[] = [
    { key: 'forwardHead', label: 'Head ahead of shoulders', value: head, unit: '°', note: 'ear in front of the shoulder, measured from vertical' },
    { key: 'trunkLean', label: 'Trunk lean', value: trunk, unit: '°', note: 'positive is forward, negative is backward' },
    { key: 'hipsForward', label: 'Hips ahead of ankles', value: hips, unit: '°', note: 'positive is forward' },
  ];
  const findings: BodyFinding[] = [];
  if (head !== null && head >= postureGuide.forwardHead) findings.push({ id: 'forward-head', kind: 'fix', title: 'Head forward of the shoulders',
    evidence: 'Your ear sits about ' + deg(head) + ' ahead of a line straight up from your shoulder.', cue: 'Draw your chin straight back, as if making a double chin, and raise your screen to eye level.',
    exercise: 'Chin tucks, 2 sets of 10 with a 5 second hold, and doorway chest stretches, 3 holds of 30 seconds.', weight: head / postureGuide.forwardHead });
  else if (head !== null) findings.push({ id: 'forward-head', kind: 'keep', title: 'Head over the shoulders', evidence: 'Your ear sits within ' + deg(head) + ' of straight above your shoulder.', cue: '', exercise: '', weight: 0 });
  if (trunk !== null && trunk >= postureGuide.trunkForward) findings.push({ id: 'trunk', kind: 'fix', title: 'Upper body leans forward',
    evidence: 'Your shoulders sit about ' + deg(trunk) + ' ahead of your hips, which often goes with rounded shoulders.', cue: 'Lift your chest and stack your shoulders over your hips.',
    exercise: 'Thoracic extensions over a foam roller and band pull-aparts, 2 sets of 10.', weight: trunk / postureGuide.trunkForward });
  else if (trunk !== null && trunk <= postureGuide.trunkBack) findings.push({ id: 'trunk', kind: 'fix', title: 'Upper body leans back',
    evidence: 'Your shoulders sit about ' + deg(trunk) + ' behind your hips.', cue: 'Bring your ribs down and stack your shoulders over your hips.',
    exercise: 'Dead bugs and front planks, 2 sets each.', weight: -trunk / -postureGuide.trunkBack });
  else if (trunk !== null) findings.push({ id: 'trunk', kind: 'keep', title: 'Upright trunk', evidence: 'Your shoulders sit within ' + deg(trunk) + ' of straight above your hips.', cue: '', exercise: '', weight: 0 });
  if (hips !== null && hips >= postureGuide.hipsForward) findings.push({ id: 'hips-forward', kind: 'fix', title: 'Hips pushed forward',
    evidence: 'Your hips sit about ' + deg(hips) + ' ahead of your ankles, a sway-back stance.', cue: 'Shift your weight back over the middle of your feet and lightly brace your stomach.',
    exercise: 'Glute bridges and dead bugs, 2 sets of 10.', weight: hips / postureGuide.hipsForward });
  return { metrics, findings: sorted(findings), reason: '', pose, at };
}
