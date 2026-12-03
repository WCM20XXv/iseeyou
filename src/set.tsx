import React, { useMemo } from 'react';
import { inches } from './reach';
import { summarizeSet } from './sets';
import type { Clip } from './tracking';

export function SetPanel({ clip, onSelect, onSeek }: { clip: Clip; onSelect: (index: number) => void; onSeek: (absolute: number) => void }) {
  const set = useMemo(() => summarizeSet(clip), [clip]);
  if (!set) return null;
  const trend = set.trend;
  return <section className="jump-set" aria-labelledby="set-title">
    <h3 id="set-title">{set.count} jumps in this clip</h3>
    <p>Each jump is a rep. The report below is for the highlighted rep. Choose another to analyze it, check its markers, or replay it.</p>
    <div className="report-table-wrap"><table><thead><tr><th>Rep</th><th>Takeoff</th><th>Airtime</th><th>Estimated rise</th><th>Markers</th><th></th></tr></thead>
      <tbody>{set.rows.map(row => <tr key={row.index} className={row.active ? 'set-active' : ''} aria-current={row.active ? 'true' : undefined}>
        <th scope="row">{row.index + 1}{set.best?.index === row.index && <span className="set-best">best</span>}</th>
        <td>{row.takeoff === null ? '—' : <button className="plain" onClick={() => { onSelect(row.index); onSeek(row.takeoff!); }}>{row.takeoff.toFixed(2)} s</button>}</td>
        <td>{row.flight === null ? '—' : row.flight.toFixed(2) + ' s'}</td>
        <td>{row.riseCm === null ? '—' : inches(row.riseCm)}</td>
        <td>{row.checked ? 'checked' : 'suggested'}{row.dunk ? ' · ' + row.dunk : ''}</td>
        <td>{row.active ? <strong>Showing</strong> : <button onClick={() => onSelect(row.index)}>Analyze</button>}</td>
      </tr>)}</tbody></table></div>
    {set.measured > 0 && <dl className="report-measurements">
      <div><dt>Best rise</dt><dd>{inches(set.best!.riseCm!)}<small>rep {set.best!.index + 1}</small></dd></div>
      <div><dt>Average rise</dt><dd>{inches(set.averageRiseCm!)}<small>{set.measured} of {set.count} jumps measured</small></dd></div>
      <div><dt>Spread</dt><dd>{set.spreadCm === null ? '—' : inches(set.spreadCm)}<small>highest minus lowest</small></dd></div>
    </dl>}
    {trend ? <p className={trend.kind === 'drop' ? 'report-notice' : ''}>
      {trend.kind === 'drop'
        ? 'Your last ' + trend.size + ' jumps averaged ' + inches(-trend.changeCm) + ' lower than your first ' + trend.size + '. That usually means fatigue. For max-effort jumps, rest 60 to 90 seconds between attempts, and end the set once your height drops this much.'
        : trend.kind === 'gain'
          ? 'Your last ' + trend.size + ' jumps averaged ' + inches(trend.changeCm) + ' higher than your first ' + trend.size + '. Your first jumps may need a longer warm-up.'
          : 'Your height held steady through the set (within ' + inches(Math.abs(trend.changeCm)) + ' from the first half to the second), so the rest between jumps looks long enough.'}
    </p> : set.measured < 4 && <p>Mark landings on at least four jumps to see whether your height drops through the set.</p>}
    <p className="report-method">Numbers in this table come from suggested markers until you check them. Rise uses airtime, so it needs footage playing at real speed.</p>
  </section>;
}
