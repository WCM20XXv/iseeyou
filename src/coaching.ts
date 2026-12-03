import { approachDip, armRise, deepestKnee } from './coach';
import { eventIsReviewed } from './events';
import { bodyTrackingUnclearNear } from './quality';
import { visible, type Clip } from './tracking';

export type TakeoffType = 'unknown' | 'standing' | 'one-foot' | 'two-foot';
export type Finding = {
  id: 'arms' | 'bottom' | 'depth' | 'contact' | 'rhythm' | 'landing';
  kind: 'fix' | 'keep';
  title: string;
  /** What was measured in this clip. */
  evidence: string;
  /** What to try on the next attempt. Empty for things that already look good. */
  cue: string;
  drill: string;
  /** Clip time worth replaying, when there is one. */
  at: number | null;
  /** Larger numbers are further from the guide range and are listed first. */
  weight: number;
};
export type Coaching = { findings: Finding[]; locked: string[] };

/**
 * Guide ranges are general coaching rules of thumb for a fixed side view.
 * They have not been validated against measured athletes, so every finding
 * is phrased as something to try and re-test, never as a diagnosis.
 */
export const guide = {
  armEarly: .30, armLate: .03,
  bottomPause: .28,
  shallowKnee: 125, deepKnee: 70,
  contact: { 'one-foot': .22, 'two-foot': .35, unknown: .40 },
  finalStep: .22,
  stiffLanding: 155,
};
const s = (value: number) => value.toFixed(2) + ' s';
const deg = (value: number) => Math.round(value) + '°';

export function coachJump(clip: Clip | null, takeoffType: TakeoffType = 'unknown'): Coaching {
  if (!clip) return { findings: [], locked: [] };
  if (clip.confirmed === false || !eventIsReviewed(clip, 'takeoff'))
    return { findings: [], locked: ['Check the takeoff marker to get technique feedback.'] };
  const findings: Finding[] = [];
  const locked: string[] = [];
  const takeoff = clip.takeoff;
  const bodyClear = clip.trackingVerified !== false && !bodyTrackingUnclearNear(clip, takeoff - .5, takeoff + .15);
  const add = (finding: Omit<Finding, 'kind'> & { kind?: Finding['kind'] }) =>
    findings.push({ kind: finding.cue ? 'fix' : 'keep', ...finding });

  if (!bodyClear) {
    locked.push(clip.trackingVerified === false
      ? 'Body feedback is withheld because the tracked athlete has not been verified for this clip.'
      : 'Body feedback is withheld because the hips were unclear or jumped abruptly just before takeoff. Re-record with the whole body in view.');
  } else {
    const swing = armRise(clip);
    if (swing) {
      const when = s(Math.abs(swing.before)) + (swing.before >= 0 ? ' before' : ' after') + ' takeoff';
      if (swing.before < guide.armLate) add({ id: 'arms', title: 'Arm swing arrives late', at: takeoff - swing.before,
        evidence: 'Your fastest wrist rise was ' + when + '. Arms that are still accelerating as you leave the floor add little lift.',
        cue: 'Start the upswing as you begin to drive up, so your hands pass your hips before your feet leave the ground.',
        drill: 'Standing jumps with a pause at the bottom, counting “arms, then legs” for 2 sets of 5.',
        weight: 2 + (guide.armLate - swing.before) * 10 });
      else if (swing.before > guide.armEarly) add({ id: 'arms', title: 'Arm swing finishes early', at: takeoff - swing.before,
        evidence: 'Your fastest wrist rise was ' + when + ', so the arms had mostly finished before the leg drive.',
        cue: 'Hold the arms back a touch longer and throw them up together with the final push.',
        drill: 'Two-step approach jumps focusing on arms back at the plant, 2 sets of 5.',
        weight: 1.5 + (swing.before - guide.armEarly) * 6 });
      else add({ id: 'arms', title: 'Arm swing is timed into takeoff', at: takeoff - swing.before,
        evidence: 'Your fastest wrist rise was ' + when + '.', cue: '', drill: '', weight: 0 });
    } else {
      const window = clip.frames.filter(frame => frame.time >= takeoff - .45 && frame.time <= takeoff + .12);
      const seen = window.filter(frame => [15, 16].some(index => visible(frame.points[index]))).length;
      if (window.length >= 6 && seen / window.length >= .8) add({ id: 'arms', title: 'Little arm swing was tracked', at: Math.max(0, takeoff - .3),
        evidence: 'Your wrists were visible, but neither rose quickly relative to the shoulders around takeoff.',
        cue: 'Reach both arms back during the dip, then swing them up hard through takeoff.',
        drill: 'Standing jumps with an exaggerated arm swing, 2 sets of 5.', weight: 1.8 });
      else locked.push('Arm-swing feedback needs both wrists visible in the half-second before takeoff.');
    }

    const dip = approachDip(clip);
    if (dip?.bottom != null) {
      if (dip.bottom > guide.bottomPause) add({ id: 'bottom', title: 'Pause at the bottom of the dip', at: takeoff - dip.before,
        evidence: 'Your hips stayed near their lowest point for ' + s(dip.bottom) + '. A long pause lets the stretch you loaded on the way down fade.',
        cue: 'Dip and go. Reverse direction as soon as you reach the bottom.',
        drill: 'Quick countermovement jumps at a comfortable depth, 3 sets of 4 with full rest.',
        weight: 1.5 + (dip.bottom - guide.bottomPause) * 8 });
      else add({ id: 'bottom', title: 'Quick turnaround at the bottom', at: takeoff - dip.before,
        evidence: 'Your hips stayed near their lowest point for ' + s(dip.bottom) + '.', cue: '', drill: '', weight: 0 });
    }

    const knee = deepestKnee(clip, takeoff - .5, takeoff);
    if (!knee) locked.push('Knee-bend feedback needs a hip, knee, and ankle on one leg visible through the final half-second.');
    else if (takeoffType === 'unknown') {
      if (knee.angle < guide.deepKnee) add({ id: 'depth', title: 'Very deep knee bend', at: knee.time,
        evidence: 'Your knee reached about ' + deg(knee.angle) + ' before takeoff. Very deep dips usually take longer to climb out of.',
        cue: 'Try a slightly shallower dip and compare the estimated rise.',
        drill: 'Jumps from three depths (shallow, medium, deep), keeping the one that gives the best rise.', weight: 1.2 });
      else locked.push('Set the takeoff type to get knee-bend guidance for a standing, one-foot, or two-foot jump.');
    } else if (takeoffType === 'one-foot') {
      if (knee.angle < 110) add({ id: 'depth', title: 'Plant leg collapses', at: knee.time,
        evidence: 'Your knee bent to about ' + deg(knee.angle) + ' before takeoff. One-foot jumps work best off a fairly stiff plant leg.',
        cue: 'Plant tall and firm, and think of bouncing off the floor instead of sinking into it.',
        drill: 'Single-leg pogo hops and short-approach one-foot jumps, 3 sets of 5 per leg.',
        weight: 1.4 + (110 - knee.angle) / 25 });
      else add({ id: 'depth', title: 'Firm plant leg', at: knee.time,
        evidence: 'Your knee stayed at about ' + deg(knee.angle) + ' or straighter through the plant.', cue: '', drill: '', weight: 0 });
    } else if (knee.angle > guide.shallowKnee) add({ id: 'depth', title: 'Shallow knee bend', at: knee.time,
      evidence: 'Your deepest knee angle was about ' + deg(knee.angle) + '. A very shallow dip gives the legs little distance to push through.',
      cue: 'Sink a little lower before driving up, without slowing the turnaround.',
      drill: 'Countermovement jumps to a quarter-squat depth, 3 sets of 4.',
      weight: 1.2 + (knee.angle - guide.shallowKnee) / 20 });
    else if (knee.angle < guide.deepKnee) add({ id: 'depth', title: 'Very deep knee bend', at: knee.time,
      evidence: 'Your knee reached about ' + deg(knee.angle) + ' before takeoff. Very deep dips usually take longer to climb out of.',
      cue: 'Try a slightly shallower, faster dip and compare the estimated rise.',
      drill: 'Jumps from three depths (shallow, medium, deep), keeping the one that gives the best rise.',
      weight: 1.2 + (guide.deepKnee - knee.angle) / 20 });
    else add({ id: 'depth', title: 'Useful knee bend', at: knee.time,
      evidence: 'Your deepest knee angle was about ' + deg(knee.angle) + '.', cue: '', drill: '', weight: 0 });
  }

  if (takeoffType !== 'standing') {
    const plantChecked = clip.plant != null && clip.plant < takeoff && eventIsReviewed(clip, 'plant');
    if (!plantChecked) locked.push('Mark and check the final plant to get ground-contact feedback for a running jump.');
    else {
      const contact = takeoff - clip.plant!;
      const limit = guide.contact[takeoffType];
      if (contact > limit) add({ id: 'contact', title: 'Long ground contact at the plant', at: clip.plant!,
        evidence: 'You spent ' + s(contact) + ' on the ground from final plant to takeoff' +
          (takeoffType === 'unknown' ? '.' : ', longer than the ' + s(limit) + ' guide for a ' + takeoffType + ' takeoff.') +
          ' Long contacts tend to turn approach speed into a slow push.',
        cue: 'Arrive with your hips already low and get off the floor fast.',
        drill: 'Pogo hops and low hurdle hops for stiffness, then 3-step approach jumps thinking “quick off the ground”.',
        weight: 1.6 + (contact - limit) * 8 });
      else add({ id: 'contact', title: 'Quick off the ground', at: clip.plant!,
        evidence: 'Final plant to takeoff took ' + s(contact) + '.', cue: '', drill: '', weight: 0 });
      if (takeoffType === 'two-foot') {
        const stepChecked = clip.penultimate != null && clip.penultimate < clip.plant! && eventIsReviewed(clip, 'penultimate');
        if (!stepChecked) locked.push('Mark and check the second-to-last contact to get feedback on your final two steps.');
        else {
          const interval = clip.plant! - clip.penultimate!;
          if (interval > guide.finalStep) add({ id: 'rhythm', title: 'Slow final two steps', at: clip.penultimate!,
            evidence: 'Your last two foot contacts were ' + s(interval) + ' apart. A quick “ba-dum” plant carries more speed into the jump.',
            cue: 'Make the second-to-last step long and low, then snap the last foot down right behind it.',
            drill: 'Penultimate-step drill: walk-in approach, long step then quick plant, 3 sets of 5.',
            weight: 1.3 + (interval - guide.finalStep) * 8 });
          else add({ id: 'rhythm', title: 'Quick final two steps', at: clip.penultimate!,
            evidence: 'Your last two foot contacts were ' + s(interval) + ' apart.', cue: '', drill: '', weight: 0 });
        }
      }
    }
  }

  if (clip.landing != null && clip.landing > takeoff && eventIsReviewed(clip, 'landing')) {
    const end = Math.min(clip.duration, clip.landing + .3);
    if (clip.trackingVerified !== false && end - clip.landing >= .2 && !bodyTrackingUnclearNear(clip, clip.landing, end)) {
      const knee = deepestKnee(clip, clip.landing, end);
      if (knee && knee.angle > guide.stiffLanding) add({ id: 'landing', title: 'Stiff landing', at: clip.landing,
        evidence: 'Your knees stayed at about ' + deg(knee.angle) + ' or straighter in the first ' + s(end - clip.landing) + ' after landing.',
        cue: 'Land on the balls of your feet and let your knees and hips bend to absorb the landing quietly.',
        drill: 'Snap-down landings and low box step-offs, holding a soft landing for 2 seconds, 2 sets of 5.',
        weight: 1 + (knee.angle - guide.stiffLanding) / 25 });
      else if (knee) add({ id: 'landing', title: 'Soft landing', at: clip.landing,
        evidence: 'Your knees bent to about ' + deg(knee.angle) + ' as you landed.', cue: '', drill: '', weight: 0 });
    }
  } else locked.push('Mark and check the landing to get landing feedback and a flight-time estimate.');

  findings.sort((a, b) => Number(b.kind === 'fix') - Number(a.kind === 'fix') || b.weight - a.weight);
  return { findings, locked };
}
