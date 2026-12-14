import assert from 'node:assert/strict';
import { assessPosture } from '../src/posture';
import { assessMobility } from '../src/mobility';
import { kneeValgus, jointAngle } from '../src/body';
import { landingBalance, touchdowns } from '../src/symmetry';
import { updateJumpEvent } from '../src/events';
import { historyCsv, poseCsv, toEntry, trend, loadHistory, saveHistory, csv } from '../src/history';
import type { Clip, Frame, Point } from '../src/tracking';

const size = { width: 1000, height: 1000 };
const P = (x: number, y: number, visibility = .99): Point => ({ x, y, visibility });

/** A person facing the camera. Their left side is on the image right. */
function front(): Point[] {
  const p: Point[] = Array.from({ length: 33 }, () => P(.5, .5, .2));
  p[0] = P(.5, .2); p[7] = P(.53, .19); p[8] = P(.47, .19);
  p[11] = P(.58, .3); p[12] = P(.42, .3); p[13] = P(.6, .42); p[14] = P(.4, .42); p[15] = P(.61, .52); p[16] = P(.39, .52);
  p[23] = P(.55, .55); p[24] = P(.45, .55); p[25] = P(.55, .72); p[26] = P(.45, .72); p[27] = P(.55, .88); p[28] = P(.45, .88);
  p[29] = P(.55, .9); p[30] = P(.45, .9); p[31] = P(.56, .91); p[32] = P(.44, .91);
  return p;
}
/** A person side-on, facing image right, left side toward the camera. */
function side(): Point[] {
  const p: Point[] = Array.from({ length: 33 }, () => P(.5, .5, .2));
  p[0] = P(.54, .21); p[7] = P(.505, .2); p[8] = P(.505, .2, .3);
  p[11] = P(.5, .3); p[12] = P(.5, .3, .3); p[13] = P(.5, .42); p[14] = P(.5, .42, .3); p[15] = P(.5, .52); p[16] = P(.5, .52, .3);
  p[23] = P(.5, .55); p[24] = P(.5, .55, .3); p[25] = P(.5, .72); p[26] = P(.5, .72, .3); p[27] = P(.5, .88); p[28] = P(.5, .88, .3);
  p[29] = P(.48, .9); p[30] = P(.48, .9, .3); p[31] = P(.55, .9); p[32] = P(.55, .9, .3);
  return p;
}
const still = (pose: () => Point[], seconds = 3, change?: (p: Point[], t: number) => void): Frame[] =>
  Array.from({ length: Math.round(seconds * 20) }, (_, i) => {
    const points = pose().map(point => ({ ...point }));
    change?.(points, i / 20);
    return { time: i / 20, points };
  });
const fixes = (result: { findings: { kind: string; id: string }[] }) => result.findings.filter(f => f.kind === 'fix').map(f => f.id);

// Standing posture, front view
{
  const level = assessPosture(still(front), 'front', size);
  assert.equal(level.reason, '');
  assert.deepEqual(fixes(level), [], JSON.stringify(level.findings));
  const dropped = assessPosture(still(front, 3, p => { p[11].y += .03; }), 'front', size);
  assert.ok(fixes(dropped).includes('shoulders'));
  const shoulder = dropped.metrics.find(m => m.key === 'shoulderTilt')!;
  assert.ok(Math.abs(shoulder.value! - Math.atan(.03 / .16) * 180 / Math.PI) < .2);
  assert.match(shoulder.note!, /left side lower/);
  const hips = assessPosture(still(front, 3, p => { p[24].y += .02; }), 'front', size);
  assert.ok(fixes(hips).includes('hips'));
  assert.match(hips.metrics.find(m => m.key === 'hipTilt')!.note!, /right side lower/);
  const lean = assessPosture(still(front, 3, p => { for (const i of [0, 7, 8, 11, 12, 13, 14, 15, 16]) p[i].x += .03; }), 'front', size);
  assert.ok(fixes(lean).includes('trunk-shift'));
  assert.match(lean.metrics.find(m => m.key === 'trunkShift')!.note!, /left/, 'Image right is the left side when facing the camera');
  const swaying = assessPosture(still(front, 3, (p, t) => { for (const point of p) point.x += Math.sin(t * 6) * .08; }), 'front', size);
  assert.match(swaying.reason, /moved/);
  const hidden = assessPosture(still(front, 3, p => { p[27].visibility = .1; }), 'front', size);
  assert.match(hidden.reason, /hidden/);
  assert.equal(assessPosture([], 'front', size).findings.length, 0);
}
// Standing posture, side view
{
  const upright = assessPosture(still(side), 'side', size);
  assert.equal(upright.reason, '');
  assert.deepEqual(fixes(upright), [], JSON.stringify(upright.findings));
  const head = assessPosture(still(side, 3, p => { p[7].x = .56; p[0].x = .6; }), 'side', size);
  assert.ok(fixes(head).includes('forward-head'));
  assert.ok(head.metrics.find(m => m.key === 'forwardHead')!.value! > 25);
  // The same posture facing the other way must give the same answer.
  const mirrored = assessPosture(still(side, 3, p => { p[7].x = .56; p[0].x = .6; for (const point of p) point.x = 1 - point.x; }), 'side', size);
  assert.ok(Math.abs(mirrored.metrics[0].value! - head.metrics[0].value!) < .01);
  const slouch = assessPosture(still(side, 3, p => { for (const i of [0, 7, 11, 13, 15]) p[i].x += .05; }), 'side', size);
  assert.ok(fixes(slouch).includes('trunk'));
  const sway = assessPosture(still(side, 3, p => { for (const i of [0, 7, 11, 13, 15, 23]) p[i].x += .06; }), 'side', size);
  assert.ok(fixes(sway).includes('hips-forward'));
}
console.log('Standing posture, front and side, level and tilted, moving and hidden subjects passed');

// Knee geometry
{
  const p = front();
  assert.ok(Math.abs(kneeValgus(p, 'left', size)!) < .01);
  p[25].x = .52;
  assert.ok(kneeValgus(p, 'left', size)! > 10, 'Left knee toward the midline is valgus');
  p[25].x = .58;
  assert.ok(kneeValgus(p, 'left', size)! < -10, 'Left knee away from the midline is varus');
  const q = front(); q[26].x = .48;
  assert.ok(kneeValgus(q, 'right', size)! > 10, 'Right knee toward the midline is valgus');
}

// Overhead arm raise
const armAt = (p: Point[], shoulder: number, elbow: number, wrist: number, out: number, angle: number) => {
  const r = angle * Math.PI / 180;
  p[elbow] = P(p[shoulder].x + out * .12 * Math.sin(r), p[shoulder].y + .12 * Math.cos(r));
  p[wrist] = P(p[shoulder].x + out * .22 * Math.sin(r), p[shoulder].y + .22 * Math.cos(r));
};
{
  const raise = (left: number, right: number) => still(front, 8, (p, t) => {
    const k = Math.min(1, Math.sin(Math.PI * t / 4) ** 2 * 1.2);
    armAt(p, 11, 13, 15, 1, 10 + (left - 10) * k);
    armAt(p, 12, 14, 16, -1, 10 + (right - 10) * k);
  });
  const full = assessMobility('arms', raise(176, 174), 'front', size);
  assert.equal(full.reason, '');
  assert.deepEqual(fixes(full), []);
  assert.ok(Math.abs(full.metrics[0].left! - 176) < 1.5, JSON.stringify(full.metrics));
  const tight = assessMobility('arms', raise(175, 140), 'front', size);
  assert.ok(fixes(tight).includes('arm-right'));
  assert.ok(fixes(tight).includes('arm-difference'));
  assert.equal(tight.findings[0].kind, 'fix');
  assert.match(assessMobility('arms', still(front, 8), 'front', size).reason, /No arm raise/);
  assert.match(assessMobility('bend', still(front, 8), 'front', size).reason, /side view/);
}
console.log('Overhead arm raise, full and limited range, and side differences passed');

// Bodyweight squat
const squatFrames = (view: () => Point[], knock = 0, heel = 0, depth = .14) => still(view, 10, (p, t) => {
  const k = Math.max(0, Math.sin(Math.PI * t / 3.2)) ** 2;
  for (const i of [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24]) p[i].y += depth * k;
  if (view === side) { p[25].x += depth * .6 * k; p[23].x -= depth * .5 * k; p[11].x += .02 * k; p[25].y += depth * .35 * k; p[29].y -= heel * k; }
  else { p[25].x -= knock * k; p[25].y += depth * .35 * k; p[26].y += depth * .35 * k; }
});
{
  const good = assessMobility('squat', squatFrames(front), 'front', size);
  assert.equal(good.reason, '', good.reason);
  assert.deepEqual(fixes(good), [], JSON.stringify(good.findings));
  const caving = assessMobility('squat', squatFrames(front, .05), 'front', size);
  assert.ok(fixes(caving).includes('valgus-left'), JSON.stringify(caving.findings));
  assert.ok(!fixes(caving).includes('valgus-right'));
  assert.ok(fixes(caving).includes('valgus-difference'));
  const deep = assessMobility('squat', squatFrames(side, 0, 0, .2), 'side', size);
  assert.equal(deep.reason, '', deep.reason);
  assert.ok(deep.metrics.find(m => m.key === 'squatKnee')!.value! < 110, JSON.stringify(deep.metrics));
  assert.ok(!fixes(deep).includes('depth'));
  const shallow = assessMobility('squat', squatFrames(side, 0, 0, .06), 'side', size);
  assert.ok(fixes(shallow).includes('depth'), JSON.stringify(shallow.metrics));
  const heels = assessMobility('squat', squatFrames(side, 0, .03, .2), 'side', size);
  assert.ok(fixes(heels).includes('heels'), JSON.stringify(heels.metrics));
  assert.match(assessMobility('squat', still(front, 10), 'front', size).reason, /No squat/);
}
console.log('Bodyweight squat depth, knee caving, heel lift, and missing movement passed');

// Single-leg squat
{
  const frames = still(front, 14, (p, t) => {
    const leftStance = t < 7;
    const free = leftStance ? 28 : 27;
    for (const i of [free, free + 2, free + 4]) p[i].y -= .12;
    const k = Math.max(0, Math.sin(Math.PI * ((t % 7) - .5) / 2)) ** 2;
    for (const i of [0, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24]) p[i].y += .06 * k;
    if (leftStance) { p[25].y += .02 * k; p[25].x -= .04 * k; p[24].y += .03 * k; }
    else p[26].y += .02 * k;
  });
  const result = assessMobility('single-leg', frames, 'front', size);
  assert.equal(result.reason, '', result.reason);
  const ids = fixes(result);
  assert.ok(ids.includes('single-valgus-left'), JSON.stringify(result.findings));
  assert.ok(ids.includes('drop-left'), JSON.stringify(result.metrics));
  assert.ok(!ids.includes('drop-right'));
  const drop = result.metrics.find(m => m.key === 'pelvicDrop')!;
  assert.ok(drop.left! > drop.right!);
  assert.match(assessMobility('single-leg', still(front, 8), 'front', size).reason, /single-leg squat/);
}
console.log('Single-leg squat knee control, pelvic drop, and stance detection passed');

// Forward bend
{
  const bendFrames = (reach: number, kneeBend = 0) => still(side, 8, (p, t) => {
    const k = Math.max(0, Math.sin(Math.PI * t / 4)) ** 2;
    // Rotate the trunk forward about the hip.
    const hip = p[23];
    for (const i of [0, 7, 8, 11, 12]) {
      const dx = p[i].x - hip.x, dy = p[i].y - hip.y, a = 1.4 * k;
      p[i] = P(hip.x + dx * Math.cos(a) - dy * Math.sin(a), hip.y + dx * Math.sin(a) + dy * Math.cos(a), p[i].visibility);
    }
    for (const i of [15, 16]) p[i] = P(p[11].x + .02, p[11].y + (.18 + reach) * k + .2 * (1 - k), p[i].visibility);
    p[25].x += kneeBend * k;
  });
  const limited = assessMobility('bend', bendFrames(.06), 'side', size);
  assert.equal(limited.reason, '', limited.reason);
  assert.ok(fixes(limited).includes('bend-reach'), JSON.stringify(limited.metrics));
  const loose = assessMobility('bend', bendFrames(.3), 'side', size);
  assert.ok(!fixes(loose).includes('bend-reach'), JSON.stringify(loose.metrics));
  const bentKnees = assessMobility('bend', bendFrames(.06, .1), 'side', size);
  assert.ok(bentKnees.findings.some(f => f.id === 'bend-knees'));
  assert.ok(!fixes(bentKnees).includes('bend-reach'), 'Bent knees withhold the flexibility judgment');
}
console.log('Forward bend reach, hip bend, and bent-knee gate passed');

// Landing balance on a jump
function jump(view: 'side' | 'front', options: { leftKnee?: number; rightKnee?: number; leftLand?: number; knock?: number } = {}): Clip {
  const frames: Frame[] = Array.from({ length: 150 }, (_, i) => {
    const time = i / 60, takeoff = 1, flight = .6;
    const air = Math.max(0, Math.min(flight, time - takeoff));
    const rise = 1.5 * air * (flight - air);
    const p = (view === 'side' ? side() : front()).map(point => ({ ...point, visibility: .99 }));
    for (const point of p) point.y -= rise;
    const after = time - (takeoff + flight);
    const absorb = after > 0 ? Math.min(1, after / .15) * Math.max(0, 1 - (after - .2) / .3) : 0;
    for (const [leg, bend] of [[0, options.leftKnee ?? .05], [1, options.rightKnee ?? .05]] as const) {
      if (view === 'side') p[25 + leg].x += bend * absorb;
      p[23 + leg].y += .04 * absorb;
    }
    if (view === 'front' && options.knock) p[25].x -= options.knock * absorb;
    if (options.leftLand && after > -options.leftLand && after <= 0) {
      // The left foot reaches the floor slightly early.
      for (const i of [27, 29, 31]) p[i].y += rise;
    }
    return { time, points: p };
  });
  let clip: Clip = { name: view, url: view, duration: 2.5, frames, width: 1000, height: 1000, takeoff: 0, landing: null, confirmed: false };
  clip = updateJumpEvent(clip, 'takeoff', 1);
  return updateJumpEvent(clip, 'landing', 1.6);
}
{
  const even = landingBalance(jump('side'), null, 'standing');
  assert.deepEqual(fixes(even), [], JSON.stringify(even));
  assert.ok(even.locked.some(reason => /front-view clip/.test(reason)));
  const uneven = landingBalance(jump('side', { leftKnee: .12, rightKnee: .01 }), null, 'standing');
  assert.ok(fixes(uneven).includes('landing-knees'), JSON.stringify(uneven.metrics));
  const angles = uneven.metrics.find(m => m.key === 'landingKnees')!;
  assert.ok(angles.left! < angles.right!, 'The left knee bent more');
  const early = jump('side', { leftLand: .1 });
  const contact = touchdowns(early)!;
  assert.ok(contact && contact.right - contact.left > .05, JSON.stringify(contact));
  assert.ok(fixes(landingBalance(early, null, 'standing')).includes('touchdown'));
  assert.ok(!fixes(landingBalance(early, null, 'one-foot')).includes('touchdown'), 'A staggered landing is only flagged for two-foot jumps');
  const unchecked = { ...jump('side', { leftKnee: .12, rightKnee: .01 }), reviewedEvents: [] };
  const gated = landingBalance(unchecked, null, 'standing');
  assert.equal(gated.findings.length, 0, 'Suggested markers cannot produce balance findings');
  assert.ok(gated.locked.some(reason => /check the side-view landing/.test(reason)));
  assert.equal(landingBalance({ ...jump('side'), trackingVerified: false }, null).findings.length, 0);
  const knocked = landingBalance(jump('side'), jump('front', { knock: .05 }), 'standing');
  assert.ok(fixes(knocked).includes('landing-valgus-left'), JSON.stringify(knocked.metrics));
  assert.ok(fixes(knocked).includes('landing-valgus-difference'));
  assert.ok(!knocked.locked.some(reason => /front-view clip/.test(reason)));
}
console.log('Landing balance: knee bend, touchdown timing, front-view knee caving, and review gates passed');

// History and research export
{
  const result = assessPosture(still(front, 3, p => { p[11].y += .03; }), 'front', size);
  const a = toEntry(result, 'posture', 'front', ' Warren ', 'camera', new Date('2026-12-01T10:00:00Z'));
  assert.equal(a.athlete, 'Warren');
  assert.deepEqual(a.fixes, ['Uneven shoulders']);
  const later = assessPosture(still(front, 3, p => { p[11].y += .01; }), 'front', size);
  const b = toEntry(later, 'posture', 'front', 'warren', 'video', new Date('2026-12-14T10:00:00Z'));
  const change = trend([b, a], 'Warren', 'posture', 'front').find(item => item.key === 'shoulderTilt')!;
  assert.ok(change.from > change.to && change.sessions === 2);
  assert.equal(trend([a], 'Warren', 'posture', 'front').length, 0);
  const table = historyCsv([a, b]);
  assert.match(table.split('\n')[0], /^date,athlete,check,view,source,metric,unit,value,left,right$/);
  assert.ok(table.includes('Shoulder height difference'));
  assert.equal(csv([['=SUM(A1)', 'a,b', 'say "hi"']]).trim(), "'=SUM(A1),\"a,b\",\"say \"\"hi\"\"\"");
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  saveHistory([a, b], storage);
  assert.equal(loadHistory(storage).length, 2);
  store.set('jump-trace-body-history', 'not json');
  assert.deepEqual(loadHistory(storage), []);
  const pose = poseCsv({ name: 'x', width: 1280, height: 720, frames: still(front, 1) }).trim().split('\n');
  assert.equal(pose.length, 21);
  assert.equal(pose[0].split(',').length, 3 + 33 * 3);
  assert.ok(pose[0].startsWith('time_s,frame_width,frame_height,nose_x,nose_y,nose_visibility'));
  assert.equal(pose[1].split(',')[1], '1280');
  assert.equal(jointAngle(P(0, 0), P(0, 0), P(1, 1), size), null);
}
console.log('Body check history, trends, CSV export, and pose data export passed');
