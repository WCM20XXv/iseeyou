import React, { useEffect, useRef, useState } from 'react';
import type { TrackingArea } from './tracking';

export function FocusClip({ file, close, track }: {
  file: File; close: () => void; track: (area?: TrackingArea) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const origin = useRef<{x: number; y: number} | null>(null);
  const [area, setArea] = useState<TrackingArea>();
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    video.current!.src = url;
    dialog.current?.showModal();
    return () => URL.revokeObjectURL(url);
  }, [file]);

  function position(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.min(1, Math.max(0, n));
    return { x: clamp((event.clientX - rect.left) / rect.width), y: clamp((event.clientY - rect.top) / rect.height) };
  }

  return <dialog ref={dialog} aria-labelledby="focus-title" onCancel={event => {event.preventDefault();close();}}>
    <h2 id="focus-title">Choose where to track</h2>
    <p>For a wide or crowded clip, scrub to the approach and drag a box around the jumper’s path. Keep their head and shoes inside the box through takeoff and landing.</p>
    <div className="focus-preview" onPointerDown={event => {
      if (event.button !== 0 || !duration) return;
      origin.current = position(event);
      setArea(undefined);
      event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={event => {
      const start = origin.current;
      if (!start) return;
      const end = position(event);
      setArea({x: Math.min(start.x,end.x),y: Math.min(start.y,end.y),
        width: Math.abs(end.x-start.x),height: Math.abs(end.y-start.y)});
    }} onPointerUp={() => {origin.current = null;}} onPointerCancel={() => {origin.current = null;setArea(undefined);}}>
      <video ref={video} muted playsInline preload="auto" onLoadedData={event => setDuration(event.currentTarget.duration)} />
      {area && <span className="focus-area" style={{left: area.x*100+'%',top: area.y*100+'%',width: area.width*100+'%',height: area.height*100+'%'}} />}
    </div>
    <label className="time-head" htmlFor="focus-time">Clip position <span>{time.toFixed(2)} s</span></label>
    <input id="focus-time" type="range" min="0" max={Math.max(0,duration-.01)} step=".01" value={time} disabled={!duration} onChange={event => {
      const next = Number(event.target.value);setTime(next);video.current!.currentTime = next;
    }} />
    <div className="marker-controls">
      <button onClick={close}>Cancel</button>
      <button onClick={() => track()}>Track whole frame</button>
      <button className="done" disabled={!area || area.width < .12 || area.height < .12} onClick={() => track(area)}>Track selected area</button>
    </div>
  </dialog>;
}
