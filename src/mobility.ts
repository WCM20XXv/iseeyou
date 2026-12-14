import { L, asymmetry, facing, jointAngle, kneeValgus, lean, mid, nearSide, of, sides, solid, type Side, type Size } from './body';
import { sorted, type BodyFinding, type BodyMetric, type BodyResult, type View } from './posture';
import type { Frame, Point } from './tracking';

export type MobilityTest = 'arms' | 'squat' | 'single-leg' | 'bend';
export const mobilityTests: Record<MobilityTest, { name: string; views: View[]; seconds: number; how: string }> = {
  arms: { name: 'Overhead arm raise', views: ['front', 'side'], seconds: 8,
    how: 'Stand tall with your arms by your sides. Raise both arms straight up overhead as far as they go without arching your back, hold for a second, and lower. Do it twice. Facing the camera compares both shoulders; a side view measures the arm nearer the camera.' },
  squat: { name: 'Bodyweight squat', views: ['front', 'side'], seconds: 10,
    how: 'Stand with feet about shoulder width apart. Squat down as low as is comfortable with your heels down, and stand back up. Do three slow squats. Facing the camera checks knee alignment and weight shift; a side view checks depth and heel lift.' },
  'single-leg': { name: 'Single-leg squat', views: ['front'], seconds: 14,
    how: 'Face the camera. Stand on your left leg and do three slow, shallow single-leg squats, then switch and do three on your right leg. Hold something steady for balance if you need to.' },
  bend: { name: 'Forward bend (toe touch)', views: ['side'], seconds: 8,
    how: 'Stand side-on to the camera with your knees straight. Slowly reach down toward your toes as far as is comfortable, hold for two seconds, and roll back up. Do it twice.' },
};

/**
 * Guide values for the range-of-motion tests. They are rules of thumb for one
 * 2D camera, not validated norms; tune them against the team's own recordings.
 */
export const mobilityGuide = {
  armFull: 170, armLimited: 150, armDifference: 10,
  squatShallow: 110, heelLift: .06, squatValgus: 10, weightShift: .25,
  singleValgus: 12, singleDepthDifference: 15, pelvicDrop: 5, valgusDifference: 8,
  bendReach: .6, kneesBent: 160,
};

const deg = (value: number) => Math.round(Math.abs(value)) + '°';
/** Median of three neighbours, so one bad frame cannot set a peak. */
function steadySeries(series: (number | null)[]) {
  return series.map((value, i) => {
    const trio = [series[i - 1], value, series[i + 1]];
    if (trio.some(item => item === null || item === undefined)) return null;
    return (trio as number[]).sort((a, b) => a - b)[1];
  });
}
function peak(frames: Frame[], measure: (points: Point[]) => number | null, pick: 'max' | 'min') {
  const values = steadySeries(frames.map(frame => measure(frame.points)));
  let best: { value: number; time: number; index: number } | null = null;
  values.forEach((value, index) => {
    if (value === null) return;
    if (!best || (pick === 'max' ? value > best.value : value < best.value)) best = { value, time: frames[index].time, index };
  });
  return best as { value: number; time: number; index: number } | null;
}
const result = (metrics: BodyMetric[], findings: BodyFinding[], pose: Point[] | null, at: number | null, reason = ''): BodyResult =>
  ({ metrics, findings: sorted(findings), reason, pose, at });
const fail = (reason: string): BodyResult => ({ metrics: [], findings: [], reason, pose: null, at: null });

export function assessMobility(test: MobilityTest, frames: Frame[], view: View, size: Size): BodyResult {
  if (!mobilityTests[test].views.includes(view))
    return fail('Use a ' + mobilityTests[test].views.join(' or ') + ' view for the ' + mobilityTests[test].name.toLowerCase() + '.');
  if (frames.filter(frame => frame.points.length).length < 10) return fail('Not enough of the movement was tracked. Keep your whole body in frame and try again.');
  if (test === 'arms') return arms(frames, view, size);
  if (test === 'squat') return squat(frames, view, size);
  if (test === 'single-leg') return singleLeg(frames, size);
  return bend(frames, size);
}

function arms(frames: Frame[], view: View, size: Size): BodyResult {
  const angle = (side: Side) => (p: Point[]) => {
    const hip = p[of(L.leftHip, side)], shoulder = p[of(L.leftShoulder, side)], elbow = p[of(L.leftElbow, side)];
    return [hip, shoulder, elbow].every(point => solid(point, .6)) ? jointAngle(hip, shoulder, elbow, size) : null;
  };
  const near = view === 'side' ? nearSide(frames[frames.length >> 1].points, [L.leftShoulder, L.leftElbow, L.leftHip]) : null;
  const best = Object.fromEntries(sides.map(side => [side, view === 'side' && side !== near ? null : peak(frames, angle(side), 'max')])) as Record<Side, ReturnType<typeof peak>>;
  const measured = sides.filter(side => best[side]);
  if (!measured.length) return fail('Your arms could not be tracked overhead. Leave room above your head in the frame and try again.');
  if (Math.max(...measured.map(side => best[side]!.value)) < 60) return fail('No arm raise was seen. Raise your arms all the way overhead during the recording.');
  const findings: BodyFinding[] = [];
  for (const side of measured) {
    const value = best[side]!.value;
    if (value < mobilityGuide.armLimited) findings.push({ id: 'arm-' + side, kind: 'fix', title: 'Limited overhead reach, ' + side + ' arm', at: best[side]!.time,
      evidence: 'Your ' + side + ' arm rose to about ' + deg(value) + ' from your side. Reaching straight overhead is about 180°.',
      cue: 'Keep your ribs down so the back does not arch to make up the difference.',
      exercise: 'Wall slides, 2 sets of 10, and a doorway or lat stretch, 3 holds of 30 seconds.', weight: (mobilityGuide.armFull - value) / 10 });
    else if (value < mobilityGuide.armFull) findings.push({ id: 'arm-' + side, kind: 'fix', title: 'Slightly limited overhead reach, ' + side + ' arm', at: best[side]!.time,
      evidence: 'Your ' + side + ' arm rose to about ' + deg(value) + '.', cue: 'Reach long through the fingertips with your ribs down.',
      exercise: 'Wall slides, 2 sets of 10.', weight: (mobilityGuide.armFull - value) / 15 });
    else findings.push({ id: 'arm-' + side, kind: 'keep', title: 'Full overhead reach, ' + side + ' arm', at: best[side]!.time,
      evidence: 'Your ' + side + ' arm reached about ' + deg(value) + '.', cue: '', exercise: '', weight: 0 });
  }
  const gap = asymmetry(best.left?.value ?? null, best.right?.value ?? null);
  if (gap && gap.difference >= mobilityGuide.armDifference && gap.lower) findings.push({ id: 'arm-difference', kind: 'fix', title: 'Shoulders differ in range',
    evidence: 'Your ' + gap.lower + ' arm reached ' + deg(gap.difference) + ' less than the other.', cue: 'Work the tighter side first and finish with both together.',
    exercise: 'One-arm wall slides on the ' + gap.lower + ' side, an extra set of 10.', weight: gap.difference / mobilityGuide.armDifference + 1 });
  const metrics: BodyMetric[] = [{ key: 'armRaise', label: 'Arm raise from the side', unit: '°',
    value: measured.length === 2 ? Math.min(best.left!.value, best.right!.value) : best[measured[0]]!.value,
    left: best.left?.value ?? null, right: best.right?.value ?? null, note: view === 'side' ? near + ' arm, nearer the camera' : 'lower of the two arms' }];
  if (gap) metrics.push({ key: 'armDifference', label: 'Left and right difference', unit: '°', value: gap.difference, note: gap.lower ? gap.lower + ' arm lower' : 'even' });
  const top = measured.map(side => best[side]!).sort((a, b) => b.value - a.value)[0];
  return result(metrics, findings, frames[top.index].points, top.time);
}

function squatBottom(frames: Frame[]) {
  const hipY = frames.map(frame => solid(frame.points[L.leftHip]) && solid(frame.points[L.rightHip]) ? mid(frame.points[L.leftHip], frame.points[L.rightHip]).y
    : solid(frame.points[L.leftHip]) ? frame.points[L.leftHip].y : solid(frame.points[L.rightHip]) ? frame.points[L.rightHip].y : null);
  const smooth = steadySeries(hipY);
  const valid = smooth.map((y, index) => ({ y, index })).filter((item): item is { y: number; index: number } => item.y !== null);
  if (valid.length < 8) return null;
  const top = Math.min(...valid.map(item => item.y));
  const low = valid.reduce((a, b) => a.y > b.y ? a : b);
  const p = frames[low.index].points;
  const shoulder = solid(p[L.leftShoulder]) ? p[L.leftShoulder] : p[L.rightShoulder];
  const trunk = solid(shoulder) ? Math.abs(low.y - shoulder.y) : .2;
  return { index: low.index, drop: (low.y - top) / (trunk || .2), standing: valid.filter(item => item.y - top < (low.y - top) * .2).map(item => item.index) };
}

function squat(frames: Frame[], view: View, size: Size): BodyResult {
  const bottom = squatBottom(frames);
  if (!bottom || bottom.drop < .15) return fail('No squat was seen. Squat down far enough for your hips to drop clearly, with your hips and knees in frame.');
  const at = frames[bottom.index].time, pose = frames[bottom.index].points;
  const around = () => [-4, -2, 0, 2, 4].map(offset => frames[bottom.index + offset]?.points).filter(Boolean) as Point[][];
  const findings: BodyFinding[] = [];
  const metrics: BodyMetric[] = [];
  const knee = (side: Side) => (p: Point[]) => {
    const hip = p[of(L.leftHip, side)], k = p[of(L.leftKnee, side)], ankle = p[of(L.leftAnkle, side)];
    return [hip, k, ankle].every(point => solid(point, .6)) ? jointAngle(hip, k, ankle, size) : null;
  };
  const average = (values: (number | null)[]) => {
    const seen = values.filter((value): value is number => value !== null);
    return seen.length >= 2 ? seen.reduce((a, b) => a + b, 0) / seen.length : null;
  };
  if (view === 'front') {
    const near = around();
    const valgus = Object.fromEntries(sides.map(side => [side, average(near.map(points => kneeValgus(points, side, size)))])) as Record<Side, number | null>;
    for (const side of sides) {
      const value = valgus[side];
      if (value === null) continue;
      if (value >= mobilityGuide.squatValgus) findings.push({ id: 'valgus-' + side, kind: 'fix', title: side[0].toUpperCase() + side.slice(1) + ' knee caves inward', at,
        evidence: 'At the bottom of the squat your ' + side + ' knee moved about ' + deg(value) + ' inside the line from hip to ankle.',
        cue: 'Push your knees out over your middle toes as you go down.',
        exercise: 'Banded squats with a loop above the knees and side-lying clamshells, 2 sets of 12 each side.', weight: value / mobilityGuide.squatValgus });
      else findings.push({ id: 'valgus-' + side, kind: 'keep', title: side[0].toUpperCase() + side.slice(1) + ' knee tracks over the foot', at,
        evidence: 'Your ' + side + ' knee stayed within ' + deg(Math.max(0, value)) + ' of the hip to ankle line.', cue: '', exercise: '', weight: 0 });
    }
    const gap = asymmetry(valgus.left, valgus.right);
    if (gap && gap.difference >= mobilityGuide.valgusDifference) {
      const worse: Side = valgus.left! > valgus.right! ? 'left' : 'right';
      findings.push({ id: 'valgus-difference', kind: 'fix', title: 'Knees move differently', at,
        evidence: 'Your ' + worse + ' knee caved in ' + deg(gap.difference) + ' more than the other, a sign that one hip works harder than the other.',
        cue: 'Slow the squat down and watch the ' + worse + ' knee.', exercise: 'Single-leg glute bridges and clamshells, an extra set on the ' + worse + ' side.', weight: gap.difference / mobilityGuide.valgusDifference + 1 });
    }
    metrics.push({ key: 'kneeValgus', label: 'Knee caving at the bottom', unit: '°', value: Math.max(valgus.left ?? -99, valgus.right ?? -99) > -99 ? Math.max(valgus.left ?? -99, valgus.right ?? -99) : null,
      left: valgus.left, right: valgus.right, note: 'positive is inward' });
    // Weight shift: where the hips sit over the feet at the bottom, against where they sat standing.
    const shiftAt = (p: Point[]) => {
      if (![L.leftHip, L.rightHip, L.leftAnkle, L.rightAnkle].every(index => solid(p[index]))) return null;
      const width = Math.abs(p[L.leftAnkle].x - p[L.rightAnkle].x) || 1e-6;
      return (mid(p[L.leftHip], p[L.rightHip]).x - mid(p[L.leftAnkle], p[L.rightAnkle]).x) / width;
    };
    const standing = average(bottom.standing.map(index => shiftAt(frames[index].points)));
    const low = average(near.map(shiftAt));
    if (standing !== null && low !== null) {
      const shift = low - standing;
      const toward: Side = (shift > 0) === (pose[L.leftHip].x > pose[L.rightHip].x) ? 'left' : 'right';
      metrics.push({ key: 'weightShift', label: 'Hip shift at the bottom', unit: '%', value: Math.abs(shift) * 100, note: 'of foot width, toward the ' + toward });
      if (Math.abs(shift) >= mobilityGuide.weightShift) findings.push({ id: 'weight-shift', kind: 'fix', title: 'Hips shift toward the ' + toward, at,
        evidence: 'At the bottom your hips moved ' + Math.round(Math.abs(shift) * 100) + '% of your stance width toward your ' + toward + ' foot, so that leg takes more of the load.',
        cue: 'Keep even pressure through both feet and sit straight down between them.',
        exercise: 'Slow squats facing a mirror, then split squats with an extra set on the ' + (toward === 'left' ? 'right' : 'left') + ' leg.', weight: Math.abs(shift) / mobilityGuide.weightShift + .5 });
    }
  } else {
    const side = nearSide(pose, [L.leftHip, L.leftKnee, L.leftAnkle, L.leftHeel]);
    const deepest = peak(frames, knee(side), 'min');
    if (!deepest) return fail('Your near leg could not be tracked through the squat. Turn fully side-on with the leg nearer the camera in view.');
    metrics.push({ key: 'squatKnee', label: 'Deepest knee angle', unit: '°', value: deepest.value, note: side + ' leg, nearer the camera; smaller is deeper' });
    const p = frames[deepest.index].points;
    const hipBelow = solid(p[of(L.leftHip, side)]) && solid(p[of(L.leftKnee, side)]) && p[of(L.leftHip, side)].y >= p[of(L.leftKnee, side)].y;
    if (deepest.value >= mobilityGuide.squatShallow) findings.push({ id: 'depth', kind: 'fix', title: 'Shallow squat', at: deepest.time,
      evidence: 'Your knee bent only to about ' + deg(deepest.value) + ', with your hips well above your knees.',
      cue: 'Sit back and down between your heels, keeping your chest up.',
      exercise: 'Goblet squats to a box, lowering the box as it gets easier, 3 sets of 8, and a deep squat hold for 30 seconds.', weight: (deepest.value - mobilityGuide.squatShallow) / 15 + 1 });
    else findings.push({ id: 'depth', kind: 'keep', title: hipBelow ? 'Full depth' : 'Good squat depth', at: deepest.time,
      evidence: 'Your knee bent to about ' + deg(deepest.value) + (hipBelow ? ', with your hips at or below your knees.' : '.'), cue: '', exercise: '', weight: 0 });
    // Heel lift points to tight calves or ankles.
    const heelHeight = (points: Point[]) => {
      const heel = points[of(L.leftHeel, side)], toe = points[of(L.leftToe, side)], k = points[of(L.leftKnee, side)], ankle = points[of(L.leftAnkle, side)];
      if (![heel, toe, k, ankle].every(point => solid(point))) return null;
      const shin = Math.hypot((k.x - ankle.x) * size.width, (k.y - ankle.y) * size.height) || 1;
      return (toe.y - heel.y) * size.height / shin;
    };
    const base = average(bottom.standing.map(index => heelHeight(frames[index].points)));
    const low = average(around().map(heelHeight));
    if (base !== null && low !== null) {
      const lift = low - base;
      metrics.push({ key: 'heelLift', label: 'Heel lift at the bottom', unit: '%', value: Math.max(0, lift) * 100, note: 'of shin length' });
      if (lift >= mobilityGuide.heelLift) findings.push({ id: 'heels', kind: 'fix', title: 'Heels lift off the floor', at,
        evidence: 'Your heel rose about ' + Math.round(lift * 100) + '% of your shin length at the bottom, which usually means tight calves or stiff ankles.',
        cue: 'Keep your weight through the whole foot and let your knees travel forward over your toes.',
        exercise: 'Knee-to-wall ankle stretches and calf stretches, 3 holds of 30 seconds each side.', weight: lift / mobilityGuide.heelLift + .5 });
    }
    const forward = facing(pose);
    const shoulder = p[of(L.leftShoulder, side)], hip = p[of(L.leftHip, side)];
    if (forward && solid(shoulder) && solid(hip))
      metrics.push({ key: 'squatLean', label: 'Trunk lean at the bottom', unit: '°', value: lean(hip, shoulder, size) * forward, note: 'forward from vertical' });
  }
  return result(metrics, findings, pose, at);
}

/** Which leg is standing in a single-leg squat: the one whose ankle is clearly lower. */
function standingLeg(p: Point[]): Side | null {
  const left = p[L.leftAnkle], right = p[L.rightAnkle], hip = p[L.leftHip], shoulder = p[L.leftShoulder];
  if (![left, right, hip, shoulder].every(point => solid(point))) return null;
  const trunk = Math.abs(hip.y - shoulder.y) || .2;
  const gap = left.y - right.y;
  return Math.abs(gap) < trunk * .15 ? null : gap > 0 ? 'left' : 'right';
}

function singleLeg(frames: Frame[], size: Size): BodyResult {
  const findings: BodyFinding[] = [];
  const per = {} as Record<Side, { depth: number; valgus: number | null; drop: number | null; at: number; index: number } | null>;
  for (const side of sides) {
    const run = frames.map(frame => standingLeg(frame.points) === side ? frame : { time: frame.time, points: [] as Point[] });
    if (run.filter(frame => frame.points.length).length < 8) { per[side] = null; continue; }
    const deepest = peak(run, p => {
      const hip = p[of(L.leftHip, side)], knee = p[of(L.leftKnee, side)], ankle = p[of(L.leftAnkle, side)];
      return [hip, knee, ankle].every(point => solid(point, .6)) ? jointAngle(hip, knee, ankle, size) : null;
    }, 'min');
    if (!deepest) { per[side] = null; continue; }
    const around = [-3, -1, 0, 1, 3].map(offset => run[deepest.index + offset]?.points).filter(points => points?.length) as Point[][];
    const mean = (values: (number | null)[]) => {
      const seen = values.filter((value): value is number => value !== null);
      return seen.length ? seen.reduce((a, b) => a + b, 0) / seen.length : null;
    };
    const valgus = mean(around.map(points => kneeValgus(points, side, size)));
    // Pelvic drop: the hip of the lifted leg sits lower than the standing hip.
    const drop = mean(around.map(points => {
      const stance = points[of(L.leftHip, side)], free = points[of(L.leftHip, side === 'left' ? 'right' : 'left')];
      if (!solid(stance) || !solid(free)) return null;
      const dy = (free.y - stance.y) * size.height, dx = Math.abs(free.x - stance.x) * size.width;
      return Math.atan2(Math.abs(dy), dx || 1e-6) * 180 / Math.PI * Math.sign(dy);
    }));
    per[side] = { depth: deepest.value, valgus, drop, at: deepest.time, index: deepest.index };
  }
  const measured = sides.filter(side => per[side]);
  if (!measured.length) return fail('No single-leg squat was seen. Lift one foot clearly off the floor, facing the camera, and keep both feet in frame.');
  for (const side of measured) {
    const item = per[side]!;
    const name = side[0].toUpperCase() + side.slice(1);
    if (item.valgus !== null && item.valgus >= mobilityGuide.singleValgus) findings.push({ id: 'single-valgus-' + side, kind: 'fix', title: name + ' knee caves inward on one leg', at: item.at,
      evidence: 'Standing on your ' + side + ' leg, the knee moved about ' + deg(item.valgus) + ' inside the hip to ankle line.',
      cue: 'Keep the knee pointing over your second toe and squeeze the glute of the standing leg.',
      exercise: 'Side-lying clamshells and lateral band walks, 2 sets of 12, then shallow single-leg squats to a box on the ' + side + ' leg.', weight: item.valgus / mobilityGuide.singleValgus + .5 });
    else if (item.valgus !== null) findings.push({ id: 'single-valgus-' + side, kind: 'keep', title: name + ' knee stays aligned on one leg', at: item.at,
      evidence: 'Standing on your ' + side + ' leg, the knee stayed within ' + deg(Math.max(0, item.valgus)) + ' of the hip to ankle line.', cue: '', exercise: '', weight: 0 });
    if (item.drop !== null && item.drop >= mobilityGuide.pelvicDrop) findings.push({ id: 'drop-' + side, kind: 'fix', title: 'Hip drops when standing on the ' + side + ' leg', at: item.at,
      evidence: 'Your opposite hip dropped about ' + deg(item.drop) + ' while you stood on the ' + side + ' leg, which often points to a weaker ' + side + ' hip (glute medius).',
      cue: 'Keep your belt line level as you lower.',
      exercise: 'Side planks and standing hip hikes on the ' + side + ' leg, 2 sets of 10.', weight: item.drop / mobilityGuide.pelvicDrop + .5 });
  }
  if (measured.length < 2) findings.push({ id: 'single-missing', kind: 'keep', title: 'Only one leg was measured', evidence: 'Do the squats on both legs to compare sides.', cue: '', exercise: '', weight: 0 });
  const depthGap = asymmetry(per.left?.depth ?? null, per.right?.depth ?? null);
  if (depthGap && depthGap.difference >= mobilityGuide.singleDepthDifference) {
    const shallow: Side = per.left!.depth > per.right!.depth ? 'left' : 'right';
    findings.push({ id: 'single-depth', kind: 'fix', title: 'One leg squats less deep', at: per[shallow]!.at,
      evidence: 'Your ' + shallow + ' leg bent ' + deg(depthGap.difference) + ' less than the other, which suggests a strength or control difference.',
      cue: 'Match the depth of the weaker side on both legs, then build it up together.', exercise: 'Split squats and step-downs with an extra set on the ' + shallow + ' leg.', weight: depthGap.difference / mobilityGuide.singleDepthDifference + 1 });
  }
  const valgusGap = asymmetry(per.left?.valgus ?? null, per.right?.valgus ?? null);
  if (valgusGap && valgusGap.difference >= mobilityGuide.valgusDifference) {
    const worse: Side = per.left!.valgus! > per.right!.valgus! ? 'left' : 'right';
    findings.push({ id: 'single-valgus-difference', kind: 'fix', title: 'Knee control differs between legs', at: per[worse]!.at,
      evidence: 'Your ' + worse + ' knee caved in ' + deg(valgusGap.difference) + ' more than the other.', cue: 'Train the ' + worse + ' side first while you are fresh.',
      exercise: 'Clamshells and lateral band walks with an extra set on the ' + worse + ' side.', weight: valgusGap.difference / mobilityGuide.valgusDifference + 1 });
  }
  const metrics: BodyMetric[] = [
    { key: 'singleDepth', label: 'Deepest knee angle', unit: '°', value: depthGap?.difference ?? null, left: per.left?.depth ?? null, right: per.right?.depth ?? null, note: 'value is the difference between legs' },
    { key: 'singleValgus', label: 'Knee caving', unit: '°', value: valgusGap?.difference ?? null, left: per.left?.valgus ?? null, right: per.right?.valgus ?? null, note: 'positive is inward; value is the difference' },
    { key: 'pelvicDrop', label: 'Opposite hip drop', unit: '°', value: Math.max(per.left?.drop ?? -99, per.right?.drop ?? -99) > -99 ? Math.max(per.left?.drop ?? -99, per.right?.drop ?? -99) : null,
      left: per.left?.drop ?? null, right: per.right?.drop ?? null, note: 'per standing leg' },
  ];
  const first = per[measured[0]]!;
  return result(metrics, findings, frames[first.index].points, first.at);
}

function bend(frames: Frame[], size: Size): BodyResult {
  const side = nearSide(frames[frames.length >> 1].points, [L.leftShoulder, L.leftHip, L.leftKnee, L.leftAnkle]);
  const index = (i: number) => of(i, side);
  const hipAngle = peak(frames, p => [p[index(L.leftShoulder)], p[index(L.leftHip)], p[index(L.leftKnee)]].every(point => solid(point, .6))
    ? jointAngle(p[index(L.leftShoulder)], p[index(L.leftHip)], p[index(L.leftKnee)], size) : null, 'min');
  if (!hipAngle || hipAngle.value > 150) return fail('No forward bend was seen. Stand side-on and reach down toward your toes during the recording.');
  // How far the wrist travelled from the knee toward the floor at its lowest.
  const reach = peak(frames, p => {
    const wrist = [p[L.leftWrist], p[L.rightWrist]].filter(point => solid(point)).sort((a, b) => b.y - a.y)[0];
    const knee = p[index(L.leftKnee)], floor = [p[index(L.leftToe)], p[index(L.leftHeel)], p[index(L.leftAnkle)]].filter(point => solid(point));
    if (!wrist || !solid(knee) || !floor.length) return null;
    const ground = Math.max(...floor.map(point => point.y));
    return ground - knee.y > .01 ? (wrist.y - knee.y) / (ground - knee.y) : null;
  }, 'max');
  const knee = peak(frames.slice(Math.max(0, hipAngle.index - 4), hipAngle.index + 5), p => [p[index(L.leftHip)], p[index(L.leftKnee)], p[index(L.leftAnkle)]].every(point => solid(point, .6))
    ? jointAngle(p[index(L.leftHip)], p[index(L.leftKnee)], p[index(L.leftAnkle)], size) : null, 'min');
  const flexion = 180 - hipAngle.value;
  const metrics: BodyMetric[] = [
    { key: 'hipFlexion', label: 'Hip bend', unit: '°', value: flexion, note: 'trunk to thigh, from standing straight' },
    { key: 'bendReach', label: 'Hand reach toward the floor', unit: '%', value: reach ? reach.value * 100 : null, note: '0 is knee height, 100 is the floor' },
  ];
  if (knee) metrics.push({ key: 'bendKnee', label: 'Knee angle at the bottom', unit: '°', value: knee.value, note: '180 is straight' });
  const findings: BodyFinding[] = [];
  const bentKnees = !!knee && knee.value < mobilityGuide.kneesBent;
  if (bentKnees) findings.push({ id: 'bend-knees', kind: 'keep', title: 'Knees were bent', at: knee!.time,
    evidence: 'Your knees bent to about ' + deg(knee!.value) + ', which makes the bend look better than your hamstrings allow. Repeat with straight knees for a fair reading.', cue: '', exercise: '', weight: 0 });
  if (reach && reach.value < mobilityGuide.bendReach && !bentKnees) findings.push({ id: 'bend-reach', kind: 'fix', title: 'Limited forward bend', at: reach.time,
    evidence: 'Your hands reached ' + Math.round(reach.value * 100) + '% of the way from your knees to the floor, with a hip bend of about ' + deg(flexion) + '. That usually points to tight hamstrings or a stiff lower back.',
    cue: 'Hinge from the hips with a long back instead of rounding to reach.',
    exercise: 'Hamstring stretches with a strap and Romanian deadlifts with a light weight, 3 sets of 8, then retest in two weeks.', weight: (mobilityGuide.bendReach - reach.value) * 5 + 1 });
  else if (reach && !bentKnees) findings.push({ id: 'bend-reach', kind: 'keep', title: 'Good forward bend', at: reach.time,
    evidence: 'Your hands reached ' + Math.min(100, Math.round(reach.value * 100)) + '% of the way from your knees to the floor.', cue: '', exercise: '', weight: 0 });
  return result(metrics, findings, frames[hipAngle.index].points, hipAngle.time);
}
