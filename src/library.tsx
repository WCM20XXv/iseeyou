import React, { useEffect, useState } from 'react';
import type { Clip, Frame } from './tracking';

export type LibraryEntry = {
  id: string; name: string; group: string; duration: number; fps: number;
  width: number; height: number; takeoff: number; landing: number | null;
  penultimate?: number | null; plant?: number | null; apex: number | null;
  coverage: number; trackCount: number; trackingVerified?: boolean; eventReview?: 'estimated' | 'reviewed' | 'none'; status: 'reviewed' | 'estimated' | 'limited' | 'failed';
  note: string;
};
export const indexUrl = './dataset/index.json';

export async function loadLibraryClip(entry: LibraryEntry): Promise<Clip> {
  const [response, videoResponse] = await Promise.all([
    fetch('./dataset/poses/' + entry.id + '.json'),
    fetch('./dataset/videos/' + entry.name),
  ]);
  if (!response.ok || !videoResponse.ok) throw new Error('This clip’s saved video or analysis could not load. Try again.');
  const [data, video]: [{frames:Frame[]},Blob] = await Promise.all([response.json(),videoResponse.blob()]);
  let saved: Partial<Clip> = {};
  try {
    const stored = JSON.parse(localStorage.getItem('jump-trace-markers-' + entry.id) ?? 'null');
    if (stored && Number.isFinite(stored.takeoff) && stored.takeoff >= 0 && stored.takeoff < entry.duration) {
      saved = {takeoff: stored.takeoff, landing: stored.landing, penultimate: stored.penultimate,
        plant: stored.plant, alignment: stored.alignment, confirmed: stored.confirmed, reviewedEvents:Array.isArray(stored.reviewedEvents)?stored.reviewedEvents.filter((event:unknown)=>['penultimate','plant','takeoff','landing'].includes(String(event))):undefined};
    }
  } catch { /* The built-in library still works when browser storage is unavailable. */ }
  return {name:entry.name,libraryId:entry.id,url:URL.createObjectURL(video),
    duration:entry.duration, fps:entry.fps, width:entry.width, height:entry.height, frames:data.frames,
    takeoff:entry.takeoff, landing:entry.landing,penultimate:entry.penultimate,plant:entry.plant,
    trackingVerified:entry.trackingVerified,
    alignment:entry.eventReview ?? (entry.status === 'reviewed' ? 'reviewed' : entry.status === 'failed' ? 'none' : 'estimated'),
    confirmed:(entry.eventReview ?? (entry.status === 'failed' ? 'none' : 'estimated')) !== 'none',note:entry.note,...saved};
}

export function DunkLibrary({ onSelect, disabled }: {
  onSelect: (entry: LibraryEntry, slot: number) => void; disabled: boolean;
}) {
  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [group, setGroup] = useState('all');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const abort = new AbortController();
    fetch(indexUrl,{signal:abort.signal}).then(response => {
      if (!response.ok) throw Error('The library could not load. Reload to try again.');
      return response.json();
    }).then(setEntries).catch(error => {if (!abort.signal.aborted) setError(error.message);});
    return () => abort.abort();
  }, []);
  const filtered = entries.filter(entry => (filter === 'all' || entry.eventReview === filter) &&
    (group === 'all' || entry.group === group) && entry.id.toLowerCase().includes(search.toLowerCase())).sort((a,b) => Number(!!b.trackingVerified)-Number(!!a.trackingVerified) || Number(b.eventReview === 'reviewed')-Number(a.eventReview === 'reviewed') || a.id.localeCompare(b.id));
  const groups = [...new Set(entries.map(entry => entry.group))].sort();
  return <section className="library" aria-labelledby="library-title">
    <div className="library-intro"><h2 id="library-title">Dunk video library</h2>
      <p>All {entries.length || '131'} clips from UCF101 BasketballDunk. Videos and tracking results are already prepared. Choose two to compare. These examples include different athletes and camera angles.</p>
      <p>The gym clip has a verified athlete track. Other tracks are provisional. Two takeoff alignments have been checked visually; remaining events are estimated or unavailable. Broadcast edits, slow motion, and hidden feet can prevent reliable contact timing.</p>
      <a href="https://www.crcv.ucf.edu/research/data-sets/ucf101/" target="_blank" rel="noreferrer">UCF101 dataset source</a> · <a href="./dataset/alignment-report.csv" download>Save the alignment report</a>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="library-filters">
      <label>Find a clip <input type="search" placeholder="e.g. g21_c01" value={search} onChange={event=>setSearch(event.target.value)} /></label>
      <label>Event alignment <select value={filter} onChange={event=>setFilter(event.target.value)}>
        <option value="all">All clips</option><option value="reviewed">Reviewed alignment</option>
        <option value="estimated">Estimated alignment</option><option value="none">No alignment</option>
      </select></label>
      <label>Source group <select value={group} onChange={event=>setGroup(event.target.value)}>
        <option value="all">All groups</option>{groups.map(name=><option key={name}>{name}</option>)}
      </select></label>
      <span aria-live="polite">{filtered.length} clips</span>
    </div>
    <div className="library-list">
      {filtered.map(entry=><article className="library-row" key={entry.id}>
        <img src={'./dataset/thumbs/'+entry.id+'.jpg'} alt="" loading="lazy" width="160" height="120" />
        <div className="library-description"><h3>{entry.id.replace('v_BasketballDunk_','Dunk ')}</h3>
          <p>{entry.duration.toFixed(1)} s · {entry.fps.toFixed(0)} fps · {entry.width} × {entry.height}</p>
          <span className={'library-status '+entry.status}>{
            ({reviewed:'Reviewed alignment',estimated:'Estimated alignment',limited:'Limited tracking',failed:'Video only'})[entry.status]}</span>
          <span className="library-status">{entry.eventReview === 'reviewed' ? 'Takeoff alignment checked' : entry.eventReview === 'estimated' ? 'Takeoff estimate' : 'Takeoff unavailable'}</span><p>{entry.note}</p><p>{Math.round(entry.coverage*100)}% of frames contain a tracked hip position{entry.trackingVerified ? ' · Athlete track checked' : ' · Athlete identity unverified'}</p>
        </div>
        <div className="library-actions"><button disabled={disabled} onClick={()=>onSelect(entry,0)}>Use as Jump 1</button>
          <button disabled={disabled} onClick={()=>onSelect(entry,1)}>Use as Jump 2</button></div>
      </article>)}
    </div>
  </section>;
}
