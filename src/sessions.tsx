import React, { useEffect, useMemo, useState } from 'react';
import { imperial, inches } from './reach';
import { deleteSession, listSessions, type SessionMeta, type SessionSummary } from './storage';

export function defaultSessionMeta(testData=false):SessionMeta {
  const today=new Date();
  const date=[today.getFullYear(),String(today.getMonth()+1).padStart(2,'0'),String(today.getDate()).padStart(2,'0')].join('-');
  // Height and rim settings describe the athlete, so they carry over to each new session on this device.
  let athlete:Pick<SessionMeta,'heightCm'|'rimCm'|'standingReachCm'>={};
  try {
    const saved=JSON.parse(globalThis.localStorage?.getItem('jump-trace-athlete')??'null');
    if(saved && !testData) athlete={heightCm:typeof saved.heightCm==='number'?saved.heightCm:null,
      rimCm:typeof saved.rimCm==='number'?saved.rimCm:undefined,standingReachCm:typeof saved.standingReachCm==='number'?saved.standingReachCm:null};
  } catch { /* Settings simply start empty when browser storage is unavailable. */ }
  return {athlete:testData?'Dataset test':'',title:'Jump session',date,notes:'',takeoffType:'unknown',realSpeed:false,testData,...athlete};
}
const takeoffNames={unknown:'Not specified',standing:'Standing','one-foot':'Running · one foot','two-foot':'Running · two feet'};
const cm=(value:number|null)=>value===null?'—':inches(value);
const tall=(value:number|null)=>value===null?'—':imperial(value);
const seconds=(value:number|null)=>value===null?'—':value.toFixed(2)+' s';
export function Sessions({meta,onMeta,onSave,onOpen,onNew,onDeleted,hasClips,saving,currentId,dirty,version}:{
  meta:SessionMeta;onMeta:(meta:SessionMeta)=>void;onSave:()=>void;
  onOpen:(id:string)=>void;onNew:()=>void;onDeleted:(id:string)=>void;hasClips:boolean;saving:boolean;currentId:string|null;dirty:boolean;version:number;
}) {
  const [sessions,setSessions]=useState<SessionSummary[]>([]);
  const [error,setError]=useState('');
  const [athlete,setAthlete]=useState('all');
  const [type,setType]=useState('all');
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    let active=true;
    listSessions().then(value=>{if(active){setSessions(value);setError('');}}).catch(error=>{if(active)setError(error.message);});
    return()=>{active=false;};
  },[version,refresh]);
  const athletes=[...new Map(sessions.map(s=>[s.meta.athlete.trim().toLowerCase(),s.meta.athlete.trim()])).values()].sort();
  const selected=sessions.filter(s=>(athlete==='all'||s.meta.athlete.toLowerCase()===athlete.toLowerCase()) &&
    (type==='all'||s.meta.takeoffType===type));
  const history=useMemo(()=>selected.filter(s=>!s.meta.testData&&s.meta.realSpeed).map(session=>{
    const rises=session.attempts.map(a=>a.rise).filter((v):v is number=>v!==null);
    const plant=session.attempts.map(a=>a.plant).find(v=>v!==null)??null;
    const reaches=session.attempts.map(a=>a.reach).filter((v):v is number=>v!=null);
    const dunks=session.attempts.map(a=>a.dunk).filter(Boolean);
    return {session,rise:rises.length?Math.max(...rises):null,plant,reach:reaches.length?Math.max(...reaches):null,dunks:dunks.length?dunks.filter(d=>d==='made').length+' of '+dunks.length+' made':'—'};
  }),[sessions,athlete,type]);
  async function remove(session:SessionSummary) {
    if(!window.confirm('Delete "'+session.meta.title+'" and its saved videos from this browser? This cannot be undone.'))return;
    try {
      await deleteSession(session.id,session.revision);
      onDeleted(session.id);
      setRefresh(value=>value+1);setError('');
    } catch(error) {setError(error instanceof Error?error.message:'This session could not be deleted.');}
  }
  function change<K extends keyof SessionMeta>(key:K,value:SessionMeta[K]) {onMeta({...meta,[key]:value});}
  return <section className="sessions" aria-labelledby="sessions-title">
    <div className="session-editor">
      <div className="report-heading"><h2 id="sessions-title">{currentId?'Session details':'Save your current clips'}</h2>
        {currentId && <button onClick={onNew} disabled={saving}>Save as new session</button>}</div>
      <p>Videos, markers, and reports are saved in this browser on this device. Keep downloaded clips as a backup before clearing browser data.</p>
      {!hasClips?<p>Record a jump or choose a library clip, then return here to save it.</p>:
      <form onSubmit={event=>{event.preventDefault();onSave();}}>
        <fieldset disabled={saving}><div className="session-fields">
          <label>Athlete or test label<input required maxLength={80} value={meta.athlete} onChange={event=>change('athlete',event.target.value)} placeholder="Athlete name" /></label>
          <label>Session name<input required maxLength={120} value={meta.title} onChange={event=>change('title',event.target.value)} /></label>
          <label>Session date<input type="date" required value={meta.date} onChange={event=>change('date',event.target.value)} /></label>
          <label>Takeoff type<select value={meta.takeoffType} onChange={event=>change('takeoffType',event.target.value as SessionMeta['takeoffType'])}>
            {Object.entries(takeoffNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select></label>
        </div>
        <label className="session-notes">What you tried<textarea maxLength={2000} rows={3} value={meta.notes} onChange={event=>change('notes',event.target.value)} placeholder="For example, changed the timing of my arm swing." /></label>
        <div className="comparison-checks">
          <label><input type="checkbox" checked={meta.realSpeed} onChange={event=>change('realSpeed',event.target.checked)} /> Videos play at real speed</label>
          <label><input type="checkbox" checked={meta.testData} onChange={event=>change('testData',event.target.checked)} /> Test footage · exclude from athlete progress</label>
        </div>
        <div className="session-save"><button className="done" disabled={saving||!!currentId&&!dirty}>{saving?'Saving videos…':currentId?'Save changes':'Save session'}</button>
          <span role="status">{currentId?(dirty?'Unsaved changes':'Saved in this browser'):'Your current clips are not saved as a session yet.'}</span></div>
      </fieldset></form>}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="session-history">
      <div className="report-heading"><h2>Saved sessions</h2><button onClick={()=>setRefresh(value=>value+1)}>Refresh list</button></div>
      <div className="library-filters">
        <label>Athlete<select value={athlete} onChange={event=>setAthlete(event.target.value)}><option value="all">All athletes</option>{athletes.map(a=><option key={a}>{a}</option>)}</select></label>
        <label>Takeoff style<select value={type} onChange={event=>setType(event.target.value)}><option value="all">All styles</option>{Object.entries(takeoffNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        <span>{selected.length} {selected.length===1?'session':'sessions'}</span>
      </div>
      {!selected.length?<p>No saved sessions yet. Save a recording above to keep its videos and markers.</p>:
        <div className="saved-session-list">{selected.map(s=><article className="saved-session" key={s.id}>
          <div><h3>{s.meta.title}</h3><p>{s.meta.athlete} · {s.meta.date} · {s.clipCount} {s.clipCount===1?'clip':'clips'} · {takeoffNames[s.meta.takeoffType]}</p>
            {s.meta.testData && <span className="badge">Test footage</span>}
            {!s.meta.realSpeed && <span className="library-status">Playback speed unconfirmed</span>}
            {s.meta.notes && <p>{s.meta.notes}</p>}</div>
          <div className="library-actions"><button disabled={saving} onClick={()=>onOpen(s.id)}>Open session</button><button disabled={saving} onClick={()=>void remove(s)}>Delete session</button></div>
        </article>)}</div>}
      <h2 className="progress-title">Athlete progress</h2>
      <p>Only checked measurements from real-speed training footage appear here. Test footage stays out of progress history. Filter to one athlete and takeoff style when comparing sessions.</p>
      {!history.length?<p>Save a training session with checked jump markers and real-speed footage to start the history.</p>:
        <div className="report-table-wrap"><table className="progress-table"><thead><tr><th>Date</th><th>Athlete</th><th>Best estimated rise</th><th>Best peak reach</th><th>Dunks</th><th>Plant to takeoff</th><th>Replay</th></tr></thead>
          <tbody>{history.map(({session:s,rise,plant,reach,dunks})=><tr key={s.id}><td data-label="Date">{s.meta.date}</td><td data-label="Athlete">{s.meta.athlete}</td><td data-label="Best estimated rise">{cm(rise)}</td><td data-label="Best peak reach">{tall(reach)}</td><td data-label="Dunks">{dunks}</td><td data-label="Plant to takeoff">{seconds(plant)}</td><td data-label="Replay"><button onClick={()=>onOpen(s.id)}>Open</button></td></tr>)}</tbody>
        </table></div>}
    </div>
  </section>;
}
