import type { Finding, TakeoffType } from './coaching';
import { inches } from './reach';

export type PlanDay = { title: string; focus: string; items: string[] };
export type Plan = { summary: string; days: PlanDay[]; retest: string; caution: string };

/**
 * Builds one training week from the coaching findings. Technique work comes
 * from the athlete's own top findings; the strength and jump days are a
 * general template, scaled by how far the reach is from a dunk.
 */
export function buildPlan(findings: Finding[], takeoffType: TakeoffType, toDunkCm: number | null): Plan {
  const fixes = findings.filter(finding => finding.kind === 'fix').slice(0, 2);
  const running = takeoffType === 'one-foot' || takeoffType === 'two-foot';
  const far = toDunkCm !== null && toDunkCm > 25, close = toDunkCm !== null && toDunkCm > 0 && toDunkCm <= 10;
  const summary = toDunkCm === null
    ? 'One week built around your top coaching findings.'
    : toDunkCm <= 0 ? 'Your tracked reach already clears the height a dunk usually needs. This week keeps technique sharp and practises the finish.'
    : close ? 'You are about ' + inches(toDunkCm) + ' short of a dunk, which technique and fresh legs can often close. This week favours quality jumps over volume.'
    : far ? 'You are about ' + inches(toDunkCm) + ' short of a dunk. A gap that size mostly needs months of strength and power work, so this week puts strength first.'
    : 'You are about ' + inches(toDunkCm) + ' short of a dunk. This week mixes technique, strength, and jump practice.';
  const technique: PlanDay = { title: 'Day 1 · Technique', focus: fixes.length ? fixes.map(fix => fix.title).join(' and ') : 'Repeat what is working',
    items: [
      'Warm up 8 to 10 minutes: easy jog or skip, leg swings, 2 × 10 bodyweight squats, 2 × 10 pogo hops.',
      ...(fixes.length ? fixes.map(fix => fix.cue + ' ' + fix.drill) : ['6 to 8 jumps at full effort with full rest, keeping the same approach each time.']),
      'Record 3 jumps from the same side-view camera position and check their markers.',
    ] };
  const strength: PlanDay = { title: 'Day 2 · Strength', focus: far ? 'Main priority this week' : 'Build force',
    items: [
      'Squat or goblet squat, ' + (far ? '4' : '3') + ' × 5 at a weight that leaves 2 good reps in reserve.',
      'Romanian deadlift or hip hinge, 3 × 6.',
      'Split squat or step-up, 3 × 6 per leg.',
      'Calf raise with a pause at the top, 3 × 10.',
    ] };
  const jumps: PlanDay = { title: 'Day 3 · Jump practice', focus: running ? 'Approach jumps at full effort' : 'Maximal jumps at full effort',
    items: [
      'Same warm-up as Day 1.',
      running ? (takeoffType === 'one-foot' ? '3-step, then full-approach one-foot jumps' : '3-step, then full-approach two-foot jumps') +
        ', ' + (close ? '8' : '10') + ' total with 60 to 90 seconds between jumps.' : 'Standing maximal jumps, 3 × 4 with 60 to 90 seconds between jumps.',
      far ? 'Box jumps to a comfortable height, 3 × 4, stepping down each time.' : 'Reach for a target (net, backboard, or rim) on every jump so each attempt is measured.',
      'Finish with 2 × 5 soft landings from a low step.',
    ] };
  return { summary, days: far ? [strength, technique, jumps] .map((day, index) => ({ ...day, title: 'Day ' + (index + 1) + day.title.slice(5) })) : [technique, strength, jumps],
    retest: 'Leave at least one rest day between sessions. After the week, record the same jump from the same camera position and compare it with this attempt.',
    caution: 'This is a general template, not individual medical or training advice. Stop if anything hurts, and build up gradually if you are new to jumping or lifting.' };
}

export function planText(plan: Plan) {
  return ['Jump Trace training week', '', plan.summary, '',
    ...plan.days.flatMap(day => [day.title + ' · ' + day.focus, ...day.items.map(item => '  - ' + item), '']),
    plan.retest, '', plan.caution, ''].join('\n');
}
