import type { Clip } from './tracking';
import { jumpMeasurements } from './report';
import { measureReach, defaultRimCm } from './reach';

export type SessionMeta = {
  athlete:string; title:string; date:string; notes:string;
  takeoffType:'unknown'|'standing'|'one-foot'|'two-foot';
  realSpeed:boolean; testData:boolean;
  /** Added after the first release, so older saved sessions do not have them. */
  heightCm?:number|null; rimCm?:number; standingReachCm?:number|null;
};
export type StoredClip = Omit<Clip,'url'> & {video:Blob};
export type SavedSession = {
  id:string; revision:number; createdAt:string; updatedAt:string;
  meta:SessionMeta; mode:number; clips:(StoredClip|null)[];
};
export type SessionSummary = Omit<SavedSession,'clips'> & {
  clipCount:number; attempts:{rise:number|null;bottom:number|null;plant:number|null;step:number|null;reach?:number|null;dunk?:'made'|'missed'|null}[];
};
let database:Promise<IDBDatabase>|undefined;
function openDatabase() {
  database??=new Promise<IDBDatabase>((resolve,reject)=>{
    if(!globalThis.indexedDB){reject(Error('Saved sessions are unavailable in this browser. Download your clips to keep a copy.'));return;}
    const request=indexedDB.open('jump-trace-sessions',1);
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('sessions',{keyPath:'id'});
      request.result.createObjectStore('summaries',{keyPath:'id'});
    };
    request.onsuccess=()=>{
      const db=request.result;
      db.onversionchange=()=>{db.close();database=undefined;};
      resolve(db);
    };
    request.onerror=()=>reject(Error('This browser could not open saved sessions. Download your clips before closing the tab.'));
    request.onblocked=()=>reject(Error('Another Jump Trace tab is blocking saved sessions. Close that tab and try again.'));
  }).catch(error=>{database=undefined;throw error;});
  return database;
}
function failure(error:unknown) {
  if(error instanceof DOMException && error.name==='QuotaExceededError')
    return Error('Device storage is full. Download your clips, then remove a saved session you no longer need.');
  return error instanceof Error?error:Error('The session could not be saved. Your current clips are still open.');
}
function summary(session:SavedSession):SessionSummary {
  const {clips,...rest}=session;
  return {...rest,clipCount:clips.filter(Boolean).length,attempts:clips.slice(0,2).map(stored=>{
    if(!stored || session.meta.testData || !session.meta.realSpeed)
      return {rise:null,bottom:null,plant:null,step:null};
    const metrics=jumpMeasurements({...stored,url:'saved-session'});
    const get=(key:string)=>{
      const item=metrics.find(item=>item.key===key);
      return item?.reviewed?item.value:null;
    };
    const reach=measureReach({...stored,url:'saved-session'},{heightCm:session.meta.heightCm??null,rimCm:session.meta.rimCm??defaultRimCm,standingReachCm:session.meta.standingReachCm??null}).reach;
    return {rise:get('rise'),bottom:get('bottom'),plant:get('plant'),step:get('step'),reach:reach?.peakReachCm??null,dunk:stored.dunk?.reviewed?stored.dunk.result:null};
  })};
}
export async function listSessions():Promise<SessionSummary[]> {
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('summaries','readonly');
    const req=tx.objectStore('summaries').getAll();
    req.onsuccess=()=>resolve(req.result.sort((a,b)=>b.meta.date.localeCompare(a.meta.date)||b.updatedAt.localeCompare(a.updatedAt)));
    req.onerror=()=>reject(failure(req.error));
  });
}
export async function saveSession(input:{
  id?:string;revision:number;meta:SessionMeta;mode:number;clips:(Clip|null)[];
}):Promise<SessionSummary> {
  if(!input.meta.athlete.trim())throw Error('Enter an athlete name or a test label.');
  if(!input.clips.some(clip=>clip?.url))throw Error('Record or import a clip before saving.');
  const clips=await Promise.all(input.clips.map(async clip=>{
    if(!clip?.url)return null;
    const response=await fetch(clip.url);
    if(!response.ok)throw Error('A video could not be read. Reimport it before saving this session.');
    const {url,...data}=clip;
    return {...data,video:await response.blob()};
  }));
  const db=await openDatabase();
  const now=new Date().toISOString();
  const id=input.id??crypto.randomUUID();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(['sessions','summaries'],'readwrite');
    let result:SessionSummary;
    let error:Error|undefined;
    const store=tx.objectStore('sessions');
    const request=store.get(id);
    request.onsuccess=()=>{
      try {
      const previous=request.result as SavedSession|undefined;
      if((input.id && !previous) || (previous && previous.revision!==input.revision)) {
        error=Error('This session changed in another tab. Reopen the saved session before saving again. Your current clips are still open.');
        tx.abort();return;
      }
      const session:SavedSession={
        id,revision:(previous?.revision??0)+1,createdAt:previous?.createdAt??now,updatedAt:now,
        meta:{...input.meta,athlete:input.meta.athlete.trim(),title:input.meta.title.trim()||'Jump session'},
        mode:input.mode,clips,
      };
      result=summary(session);
      const videoWrite=store.put(session);
      const summaryWrite=tx.objectStore('summaries').put(result);
      videoWrite.onerror=()=>{error=failure(videoWrite.error);};
      summaryWrite.onerror=()=>{error=failure(summaryWrite.error);};
      } catch(cause) {error=failure(cause);tx.abort();}
    };
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(error??failure(tx.error));
    tx.onerror=()=>{error??=failure(tx.error);};
  });
}
export async function restoreSession(id:string):Promise<{session:SavedSession;clips:(Clip|null)[]}> {
  const db=await openDatabase();
  const session=await new Promise<SavedSession>((resolve,reject)=>{
    const req=db.transaction('sessions','readonly').objectStore('sessions').get(id);
    req.onsuccess=()=>req.result?resolve(req.result):reject(Error('That saved session is no longer available.'));
    req.onerror=()=>reject(failure(req.error));
  });
  const urls:string[]=[];
  try {
    const clips=session.clips.map(stored=>{
      if(!stored)return null;
      const {video,...clip}=stored;
      const url=URL.createObjectURL(video);urls.push(url);
      return {...clip,url};
    });
    return {session,clips};
  } catch(error) {
    urls.forEach(url=>URL.revokeObjectURL(url));throw failure(error);
  }
}
export async function deleteSession(id:string,revision:number) {
  const db=await openDatabase();
  return new Promise<void>((resolve,reject)=>{
    const tx=db.transaction(['sessions','summaries'],'readwrite');
    let error:Error|undefined;
    const store=tx.objectStore('sessions');
    const req=store.get(id);
    req.onsuccess=()=>{
      const current=req.result as SavedSession|undefined;
      if(current && current.revision!==revision) {
        error=Error('This session changed in another tab. Reopen the session list before deleting it.');tx.abort();return;
      }
      store.delete(id);tx.objectStore('summaries').delete(id);
    };
    tx.oncomplete=()=>resolve();
    tx.onabort=()=>reject(error??failure(tx.error));
    tx.onerror=()=>{error??=failure(tx.error);};
  });
}
