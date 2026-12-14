import type { BodyResult, View } from './posture';
import type { MobilityTest } from './mobility';
import type { Clip } from './tracking';

export type CheckKind = 'posture' | MobilityTest;
export type HistoryEntry = {
  id: string; date: string; athlete: string; check: CheckKind; view: View; source: 'camera' | 'video';
  metrics: { key: string; label: string; unit: string; value: number | null; left?: number | null; right?: number | null }[];
  /** Titles of the things to work on, in order. */
  fixes: string[];
};
const key = 'jump-trace-body-history';

export function loadHistory(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): HistoryEntry[] {
  try {
    const saved = JSON.parse(storage?.getItem(key) ?? '[]');
    return Array.isArray(saved) ? saved.filter(entry => entry && typeof entry.id === 'string' && Array.isArray(entry.metrics)) : [];
  } catch { return []; }
}
export function saveHistory(entries: HistoryEntry[], storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage) {
  storage?.setItem(key, JSON.stringify(entries.slice(-500)));
}
export function toEntry(result: BodyResult, check: CheckKind, view: View, athlete: string, source: HistoryEntry['source'], now = new Date()): HistoryEntry {
  return {
    id: (globalThis.crypto?.randomUUID?.() ?? String(now.getTime()) + Math.random().toString(16).slice(2)),
    date: now.toISOString(), athlete: athlete.trim() || 'Unnamed', check, view, source,
    metrics: result.metrics.map(({ key, label, unit, value, left, right }) => ({ key, label, unit, value, left, right })),
    fixes: result.findings.filter(finding => finding.kind === 'fix').map(finding => finding.title),
  };
}

/** Change in each metric from the first to the latest entry of the same check, view, and athlete. */
export function trend(entries: HistoryEntry[], athlete: string, check: CheckKind, view: View) {
  const same = entries.filter(entry => entry.athlete.toLowerCase() === athlete.trim().toLowerCase() && entry.check === check && entry.view === view)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (same.length < 2) return [];
  const first = same[0], last = same[same.length - 1];
  return last.metrics.flatMap(metric => {
    const before = first.metrics.find(item => item.key === metric.key);
    return before?.value != null && metric.value != null ? [{ key: metric.key, label: metric.label, unit: metric.unit, from: before.value, to: metric.value, sessions: same.length }] : [];
  });
}

const cell = (value: unknown) => {
  const text = value === null || value === undefined ? '' : typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : String(value);
  // Quote fields and defuse spreadsheet formulas.
  const safe = /^[=+\-@]/.test(text) && typeof value !== 'number' ? "'" + text : text;
  return /[",\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
};
export const csv = (rows: unknown[][]) => rows.map(row => row.map(cell).join(',')).join('\n') + '\n';

const round = (value?: number | null) => value == null ? null : Math.round(value * 100) / 100;
/** One row per metric per entry, ready for a spreadsheet or statistics package. */
export function historyCsv(entries: HistoryEntry[]) {
  const rows: unknown[][] = [['date', 'athlete', 'check', 'view', 'source', 'metric', 'unit', 'value', 'left', 'right']];
  for (const entry of entries) for (const metric of entry.metrics)
    rows.push([entry.date, entry.athlete, entry.check, entry.view, entry.source, metric.label, metric.unit, round(metric.value), round(metric.left), round(metric.right)]);
  return csv(rows);
}

const names = ['nose', 'left_eye_inner', 'left_eye', 'left_eye_outer', 'right_eye_inner', 'right_eye', 'right_eye_outer', 'left_ear', 'right_ear',
  'mouth_left', 'mouth_right', 'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist', 'left_pinky', 'right_pinky',
  'left_index', 'right_index', 'left_thumb', 'right_thumb', 'left_hip', 'right_hip', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle',
  'left_heel', 'right_heel', 'left_foot_index', 'right_foot_index'];
/**
 * Every tracked frame as one row: time, then x, y, and visibility for all 33
 * MediaPipe landmarks in image fractions (0 to 1, y downward). Includes the
 * frame size so analysts can convert to pixels.
 */
export function poseCsv(clip: Pick<Clip, 'frames' | 'width' | 'height' | 'name'>) {
  const header = ['time_s', 'frame_width', 'frame_height', ...names.flatMap(name => [name + '_x', name + '_y', name + '_visibility'])];
  return csv([header, ...clip.frames.map(frame => [frame.time, clip.width, clip.height,
    ...names.flatMap((_, index) => {
      const point = frame.points[index];
      return point ? [Math.round(point.x * 1e5) / 1e5, Math.round(point.y * 1e5) / 1e5, point.visibility ?? null] : [null, null, null];
    })])]);
}
