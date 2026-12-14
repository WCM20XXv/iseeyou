import { L, asymmetry, jointAngle, kneeValgus, of, sides, solid, type Side } from './body';
import { eventIsReviewed } from './events';
import { sorted, type BodyFinding, type BodyMetric } from './posture';
import { bodyTrackingUnclearNear } from './quality';
import type { Clip, Point } from './tracking';
import type { TakeoffType } from './coaching';

/**
 * Left and right balance on landing, a common screen for muscle imbalance and
 * knee injury risk. Side view: how deep each knee bends to absorb the landing
 * and which foot touches down first. Front view: whether either knee caves
 * inward. These are rules of thumb for 2D video, not validated thresholds.
 */
export const landingGuide = { kneeDifference: 15, touchdown: .05, valgus: 10, valgusDifference: 8, window: .3 };
export type LandingBalance = { metrics: BodyMetric[]; findings: BodyFinding[]; locked: string[] };
const deg = (value: number) => Math.round(Math.abs(value)) + '°';
const name = (side: Side) => side[0].toUpperCase() + side.slice(1);

function landingReady(clip: Clip | null, label: string, locked: string[]) {
  if (!clip) return null;
  if (clip.confirmed === false || clip.landing == null || clip.landing <= clip.takeoff || !eventIsReviewed(clip, 'landing')) {
    locked.push('Mark and check the ' + label + ' landing to compare your left and right legs on landing.');
    return null;
  }
  const end = Math.min(clip.duration, clip.landing + landingGuide.window);
  if (end - clip.landing < .15) { locked.push('The ' + label + ' clip ends too soon after landing. Keep recording for half a second after you land.'); return null; }
  if (clip.trackingVerified === false) { locked.push('Landing balance is withheld for the ' + label + ' because the tracked athlete has not been verified.'); return null; }
  if (bodyTrackingUnclearNear(clip, clip.landing, end)) { locked.push('Landing balance is withheld for the ' + label + ' because the hips were unclear just after landing.'); return null; }
  return { landing: clip.landing, end };
}

/** Smallest knee angle of one leg in a time window, with a 3-sample median; null if that leg was not seen steadily. */
export function legLowest(clip: Clip, side: Side, from: number, to: number, measure: (points: Point[]) => number | null, pick: 'min' | 'max') {
  const frames = clip.frames.filter(frame => frame.time >= from && frame.time <= to);
  if (frames.length < 5) return null;
  const values = frames.map(frame => measure(frame.points));
  if (values.filter(value => value !== null).length / values.length < .8) return null;
  let best: { value: number; time: number } | null = null;
  for (let i = 1; i < values.length - 1; i++) {
    const trio = [values[i - 1], values[i], values[i + 1]];
    if (trio.some(value => value === null)) continue;
    const value = (trio as number[]).sort((a, b) => a - b)[1];
    if (!best || (pick === 'min' ? value < best.value : value > best.value)) best = { value, time: frames[i].time };
  }
  return best;
}

/** Time each foot first returns to the floor after takeoff, for a side view. */
export function touchdowns(clip: Clip) {
  if (clip.landing == null) return null;
  const low = (p: Point[], side: Side) => {
    const points = [p[of(L.leftAnkle, side)], p[of(L.leftHeel, side)], p[of(L.leftToe, side)]].filter(point => solid(point, .65));
    return points.length ? Math.max(...points.map(point => point.y)) : null;
  };
  const before = clip.frames.filter(frame => frame.time >= clip.takeoff - .3 && frame.time <= clip.takeoff);
  const floors = before.flatMap(frame => sides.map(side => low(frame.points, side))).filter((value): value is number => value !== null);
  const sizes = before.flatMap(frame => solid(frame.points[L.leftHip]) && solid(frame.points[L.leftShoulder]) ? [frame.points[L.leftHip].y - frame.points[L.leftShoulder].y] : []);
  if (floors.length < 4 || !sizes.length) return null;
  const floor = Math.max(...floors);
  const margin = Math.max(.008, sizes.sort((a, b) => a - b)[sizes.length >> 1] * .08);
  const search = clip.takeoff + .5 * (clip.landing - clip.takeoff);
  const result = {} as Record<Side, number | null>;
  for (const side of sides) {
    const frames = clip.frames.filter(frame => frame.time >= search && frame.time <= clip.landing! + .4);
    let previous: number | null = null;
    result[side] = null;
    for (const frame of frames) {
      const y = low(frame.points, side);
      if (y === null) { previous = null; continue; }
      if (y >= floor - margin) { result[side] = previous === null ? null : frame.time; break; }
      previous = y;
    }
  }
  return result.left !== null && result.right !== null ? result as Record<Side, number> : null;
}

export function landingBalance(side: Clip | null, front: Clip | null, takeoffType: TakeoffType = 'unknown'): LandingBalance {
  const metrics: BodyMetric[] = [], findings: BodyFinding[] = [], locked: string[] = [];
  const sideWindow = landingReady(side, 'side-view', locked);
  if (side && sideWindow) {
    const knee = (leg: Side) => (p: Point[]) => {
      const hip = p[of(L.leftHip, leg)], k = p[of(L.leftKnee, leg)], ankle = p[of(L.leftAnkle, leg)];
      return [hip, k, ankle].every(point => solid(point, .65)) ? jointAngle(hip, k, ankle, side) : null;
    };
    const bend = Object.fromEntries(sides.map(leg => [leg, legLowest(side, leg, sideWindow.landing, sideWindow.end, knee(leg), 'min')])) as Record<Side, { value: number; time: number } | null>;
    const gap = asymmetry(bend.left?.value ?? null, bend.right?.value ?? null);
    metrics.push({ key: 'landingKnees', label: 'Landing knee bend difference', unit: '°', value: gap?.difference ?? null,
      left: bend.left?.value ?? null, right: bend.right?.value ?? null, note: 'smallest knee angle in the first ' + landingGuide.window.toFixed(1) + ' s; smaller bends more' });
    if (!gap) locked.push('Both knees need to stay visible after landing in the side view to compare them. The far leg is often hidden; a front view helps.');
    else if (gap.difference >= landingGuide.kneeDifference) {
      const stiff: Side = bend.left!.value > bend.right!.value ? 'left' : 'right';
      const soft: Side = stiff === 'left' ? 'right' : 'left';
      findings.push({ id: 'landing-knees', kind: 'fix', title: 'One leg takes more of the landing', at: bend[soft]!.time,
        evidence: 'Your ' + soft + ' knee bent to about ' + deg(bend[soft]!.value) + ' and your ' + stiff + ' knee only to about ' + deg(bend[stiff]!.value) + ', a ' + deg(gap.difference) + ' difference.',
        cue: 'Land with both knees bending together and your weight even across both feet.',
        exercise: 'Snap-down landings holding the bottom for 2 seconds, then single-leg landings off a low step, with an extra set on the ' + stiff + ' leg.', weight: gap.difference / landingGuide.kneeDifference + 1 });
    } else findings.push({ id: 'landing-knees', kind: 'keep', title: 'Both knees share the landing', at: sideWindow.landing,
      evidence: 'Your knees bent within ' + deg(gap.difference) + ' of each other after landing.', cue: '', exercise: '', weight: 0 });
    const contact = touchdowns(side);
    if (contact) {
      const lead: Side | null = Math.abs(contact.left - contact.right) < 1e-6 ? null : contact.left < contact.right ? 'left' : 'right';
      const gapTime = Math.abs(contact.left - contact.right);
      metrics.push({ key: 'touchdown', label: 'Gap between feet touching down', unit: 's', value: gapTime, note: lead ? lead + ' foot first' : 'together' });
      const twoFooted = takeoffType === 'standing' || takeoffType === 'two-foot';
      if (gapTime >= landingGuide.touchdown && lead && twoFooted) findings.push({ id: 'touchdown', kind: 'fix', title: name(lead) + ' foot lands first', at: Math.min(contact.left, contact.right),
        evidence: 'Your ' + lead + ' foot touched down ' + gapTime.toFixed(2) + ' s before the other, so it takes the first hit alone.',
        cue: 'Aim to land with both feet at the same moment, hip width apart.', exercise: 'Two-foot hops in place and stick landings, 2 sets of 8.', weight: gapTime / landingGuide.touchdown });
      else if (gapTime < landingGuide.touchdown) findings.push({ id: 'touchdown', kind: 'keep', title: 'Both feet land together', at: Math.min(contact.left, contact.right),
        evidence: 'Your feet touched down within ' + gapTime.toFixed(2) + ' s of each other.', cue: '', exercise: '', weight: 0 });
    }
  }
  const frontWindow = landingReady(front, 'front-view', locked);
  if (front && frontWindow) {
    const valgus = Object.fromEntries(sides.map(leg => [leg, legLowest(front, leg, frontWindow.landing, frontWindow.end, p => kneeValgus(p, leg, front), 'max')])) as Record<Side, { value: number; time: number } | null>;
    metrics.push({ key: 'landingValgus', label: 'Knee caving on landing', unit: '°', value: Math.max(valgus.left?.value ?? -99, valgus.right?.value ?? -99) > -99 ? Math.max(valgus.left?.value ?? -99, valgus.right?.value ?? -99) : null,
      left: valgus.left?.value ?? null, right: valgus.right?.value ?? null, note: 'front view; positive is inward' });
    for (const leg of sides) {
      const item = valgus[leg];
      if (!item) continue;
      if (item.value >= landingGuide.valgus) findings.push({ id: 'landing-valgus-' + leg, kind: 'fix', title: name(leg) + ' knee caves in on landing', at: item.time,
        evidence: 'In the front view your ' + leg + ' knee moved about ' + deg(item.value) + ' inside the hip to ankle line as you landed. Knees caving in on landing is a known knee injury risk.',
        cue: 'Land with your knees over your toes and your hips pushed back.',
        exercise: 'Lateral band walks and clamshells, 2 sets of 12, then drop landings from a low box watching the ' + leg + ' knee.', weight: item.value / landingGuide.valgus + 1.5 });
      else findings.push({ id: 'landing-valgus-' + leg, kind: 'keep', title: name(leg) + ' knee stays aligned on landing', at: item.time,
        evidence: 'Your ' + leg + ' knee stayed within ' + deg(Math.max(0, item.value)) + ' of the hip to ankle line.', cue: '', exercise: '', weight: 0 });
    }
    const gap = asymmetry(valgus.left?.value ?? null, valgus.right?.value ?? null);
    if (gap && gap.difference >= landingGuide.valgusDifference) {
      const worse: Side = valgus.left!.value > valgus.right!.value ? 'left' : 'right';
      findings.push({ id: 'landing-valgus-difference', kind: 'fix', title: 'Knees land differently', at: valgus[worse]!.time,
        evidence: 'Your ' + worse + ' knee caved in ' + deg(gap.difference) + ' more than the other on landing.', cue: 'Slow down and practise landings watching the ' + worse + ' knee.',
        exercise: 'Single-leg glute bridges and step-downs with an extra set on the ' + worse + ' side.', weight: gap.difference / landingGuide.valgusDifference + 1 });
    }
    if (!valgus.left && !valgus.right) locked.push('Both hips, knees, and ankles need to stay visible in the front view after landing.');
  } else if (!front) locked.push('Add a front-view clip of the same jump (two-camera mode) to check whether either knee caves in on landing.');
  return { metrics, findings: sorted(findings), locked };
}
