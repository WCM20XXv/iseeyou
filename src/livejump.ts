import { visible, type Point } from './tracking';

export type LiveJump = { takeoff: number; landing: number; flight: number; riseCm: number };
type Sample = { time: number; hip: number; size: number; low: number };

function inView(point?: Point): point is Point {
  return visible(point) && (point.visibility ?? 1) >= .65 &&
    point.x > .015 && point.x < .985 && point.y > .015 && point.y < .985;
}
function sample(time: number, p: Point[]): Sample | null {
  if (![p[11], p[12], p[23], p[24], p[27], p[28], p[31], p[32]].every(inView)) return null;
  const hip = (p[23].y + p[24].y) / 2;
  const size = hip - (p[11].y + p[12].y) / 2;
  if (size < .035) return null;
  // The lower shoe decides whether the athlete is still on the floor.
  return { time, hip, size, low: Math.max(p[27].y, p[31].y, p[28].y, p[32].y) };
}
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/**
 * Streaming jump detector for the live preview. Feed it one pose per video
 * frame; it returns a jump once both feet leave a settled floor level, the
 * hips rise, and both feet come back. The same conservative gates as the clip
 * detector apply: shoes, hips, and shoulders must stay visible throughout.
 * Preview poses arrive at roughly 20 per second, so timing is approximate and
 * the recorded clip remains the place to check markers.
 */
export function createLiveJumpDetector() {
  let ground: Sample[] = [];
  let flight: { floor: number; hip: number; size: number; takeoff: number; clearance: number; rise: number; last: Sample } | null = null;
  let previous: number | null = null;
  let unbracketed = false;
  const clear = () => { ground = []; flight = null; unbracketed = false; };
  return {
    get airborne() { return flight !== null; },
    reset() { clear(); previous = null; },
    push(time: number, points: Point[]): LiveJump | null {
      const current = sample(time, points);
      const before = previous;
      if (current) previous = time;
      if (before !== null && (time < before || time - before > .6)) clear();
      if (!current) {
        // Losing the athlete mid-air means the flight cannot be bracketed.
        if (flight && time - flight.last.time > .2) flight = null;
        return null;
      }
      if (!flight) {
        ground = ground.filter(item => time - item.time <= 1.2);
        if (ground.length < 5 || time - ground[0].time < .35) { ground.push(current); return null; }
        const floor = median(ground.map(item => item.low));
        const size = median(ground.map(item => item.size));
        const raised = floor - current.low > Math.max(.012, size * .12);
        // A takeoff hidden by a tracking gap cannot be timed, so wait for the next floor contact.
        if (raised && (unbracketed || before === null || time - before > .15)) { unbracketed = true; return null; }
        unbracketed = false;
        if (!raised) { ground.push(current); return null; }
        // The shoes left the floor slightly before they cleared the detection margin.
        // Walk back to the last pose that was still at floor level.
        const fine = Math.max(.006, size * .04);
        let lift = ground.length;
        while (lift > 0 && floor - ground[lift - 1].low > fine && time - ground[lift - 1].time < .25) lift--;
        const first = ground[lift]?.time ?? time;
        const settled = lift > 0 ? ground[lift - 1].time : first;
        if (first - settled > .15) { unbracketed = true; return null; }
        flight = { floor, size, hip: median(ground.slice(0, Math.max(1, lift)).map(item => item.hip)),
          takeoff: (settled + first) / 2, clearance: 0, rise: 0, last: current };
      }
      const margin = Math.max(.012, flight.size * .12), fine = Math.max(.006, flight.size * .04);
      const clearance = flight.floor - current.low;
      const settled = clearance <= margin && Math.abs(current.low - flight.last.low) < fine / 2;
      if (clearance > fine && !settled) {
        flight.clearance = Math.max(flight.clearance, clearance);
        flight.rise = Math.max(flight.rise, flight.hip - current.hip);
        flight.last = current;
        if (time - flight.takeoff > 1.4) clear();
        return null;
      }
      const done = flight;
      flight = null;
      ground = [current];
      if (time - done.last.time > .15) return null;
      const landing = settled ? done.last.time : (done.last.time + time) / 2;
      const duration = landing - done.takeoff;
      if (duration < .16 || duration > 1.2) return null;
      if (done.clearance < Math.max(.025, done.size * .22) || done.rise < done.size * .22) return null;
      return { takeoff: done.takeoff, landing, flight: duration, riseCm: 9.80665 * duration ** 2 / 8 * 100 };
    },
  };
}
