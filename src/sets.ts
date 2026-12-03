import { eventIsReviewed, findJumps } from './events';
import type { Clip, SetJump } from './tracking';

const riseCm = (flight: number) => 9.80665 * flight ** 2 / 8 * 100;

/** The active jump's markers as they stand in the clip now. */
function snapshot(clip: Clip): SetJump {
  const saved = clip.jumps![clip.activeJump ?? 0];
  return { suggestions: saved.suggestions, takeoff: clip.takeoff, landing: clip.landing, plant: clip.plant ?? null,
    penultimate: clip.penultimate ?? null, reviewedEvents: (['penultimate', 'plant', 'takeoff', 'landing'] as const).filter(event => eventIsReviewed(clip, event)),
    alignment: clip.alignment ?? 'estimated', confirmed: clip.confirmed !== false, dunk: clip.dunk ?? null };
}
function load(clip: Clip, jumps: SetJump[], index: number): Clip {
  const jump = jumps[index];
  return { ...clip, jumps, activeJump: index, suggestions: jump.suggestions, takeoff: jump.takeoff, landing: jump.landing,
    plant: jump.plant, penultimate: jump.penultimate, reviewedEvents: [...jump.reviewedEvents],
    alignment: jump.alignment, confirmed: jump.confirmed, dunk: jump.dunk ?? null };
}

/** Splits a clip that holds several jumps into a set, keeping the clip's current jump active. Clips with one jump are returned unchanged. */
export function withJumps(clip: Clip): Clip {
  const found = findJumps(clip);
  if (found.length < 2) return { ...clip, jumps: undefined, activeJump: undefined };
  const jumps: SetJump[] = found.map(jump => ({ suggestions: jump, takeoff: jump.takeoff, landing: jump.landing, plant: jump.plant,
    penultimate: jump.penultimate, reviewedEvents: [], alignment: 'estimated', confirmed: true, dunk: null }));
  const current = clip.confirmed === false ? -1 : found.findIndex(jump => Math.abs(jump.takeoff - clip.takeoff) < .02);
  return load(clip, jumps, current >= 0 ? current : 0);
}

/** Saves the active jump's markers and makes another jump in the set active. */
export function selectJump(clip: Clip, index: number): Clip {
  if (!clip.jumps || index < 0 || index >= clip.jumps.length) return clip;
  const jumps = [...clip.jumps];
  jumps[clip.activeJump ?? 0] = snapshot(clip);
  return load(clip, jumps, index);
}

export type SetRow = { index: number; takeoff: number | null; flight: number | null; riseCm: number | null; checked: boolean; active: boolean; dunk: 'made' | 'missed' | null };
export type SetSummary = {
  rows: SetRow[]; count: number; measured: number; best: SetRow | null; averageRiseCm: number | null;
  /** Compares the first half of the measured jumps with the second half. Needs four or more. */
  trend: { firstCm: number; lastCm: number; changeCm: number; kind: 'drop' | 'gain' | 'steady'; size: number } | null;
  spreadCm: number | null;
};

export function summarizeSet(clip: Clip | null): SetSummary | null {
  if (!clip?.jumps || clip.jumps.length < 2) return null;
  const jumps = clip.jumps.map((jump, index) => index === (clip.activeJump ?? 0) ? snapshot(clip) : jump);
  const rows: SetRow[] = jumps.map((jump, index) => {
    const flight = jump.confirmed && jump.landing != null && jump.landing > jump.takeoff ? jump.landing - jump.takeoff : null;
    return { index, takeoff: jump.confirmed ? jump.takeoff : null, flight, riseCm: flight === null ? null : riseCm(flight),
      checked: jump.reviewedEvents.includes('takeoff') && jump.reviewedEvents.includes('landing'),
      active: index === (clip.activeJump ?? 0), dunk: jump.dunk?.reviewed ? jump.dunk.result : null };
  });
  const measured = rows.filter(row => row.riseCm !== null);
  const rises = measured.map(row => row.riseCm!);
  const best = measured.length ? measured.reduce((a, b) => b.riseCm! > a.riseCm! ? b : a) : null;
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  let trend: SetSummary['trend'] = null;
  if (measured.length >= 4) {
    const half = Math.floor(measured.length / 2);
    const firstCm = mean(rises.slice(0, half)), lastCm = mean(rises.slice(-half));
    const changeCm = lastCm - firstCm;
    const threshold = Math.max(2.5, firstCm * .06);
    trend = { firstCm, lastCm, changeCm, size: half, kind: changeCm <= -threshold ? 'drop' : changeCm >= threshold ? 'gain' : 'steady' };
  }
  return { rows, count: rows.length, measured: measured.length, best, averageRiseCm: rises.length ? mean(rises) : null, trend,
    spreadCm: rises.length >= 2 ? Math.max(...rises) - Math.min(...rises) : null };
}
