import { memo, type MouseEvent, useCallback, useEffect, useRef, useState } from 'react';
import { client, type Point, type Zone } from './api';
import type { FrameBuffer } from './frames';

interface Props {
  stream: string;
  buffer: FrameBuffer;
  flagged: Set<number>;
  zones: Zone[];
  canEdit: boolean;
  onZonesChanged: () => void;
}
const DELAY = 0.5; // seconds behind the newest detections, so boxes are ready before the picture

/** Draws on a canvas outside React: 24 updates a second would otherwise re-render the page. */
export const LiveView = memo(function LiveView({ stream, buffer, flagged, zones, canEdit, onZonesChanged }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [source, setSource] = useState<string>();
  const [live, setLive] = useState(false);
  const [draft, setDraft] = useState<Point[] | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let url: string | undefined;
    let current = true;
    setSource(undefined);
    client.request(`/streams/${encodeURIComponent(stream)}/video`).then((r) => r.blob()).then((blob) => {
      if (!current) return;
      url = URL.createObjectURL(blob);
      setSource(url);
    }).catch((e: Error) => { if (current) setError(e.message); });
    return () => { current = false; if (url) URL.revokeObjectURL(url); };
  }, [stream]);

  useEffect(() => {
    let handle = 0;
    let shown = 0; // time of the frame on screen; currentTime can already be ahead of it
    let callback = 0;
    const watched = video.current;
    const onFrame = (_: number, info: VideoFrameCallbackMetadata) => {
      shown = info.mediaTime;
      callback = watched!.requestVideoFrameCallback(onFrame);
    };
    if (watched) callback = watched.requestVideoFrameCallback(onFrame);

    const draw = () => {
      handle = requestAnimationFrame(draw);
      const player = video.current;
      const surface = canvas.current;
      const context = surface?.getContext('2d');
      if (!player || !surface || !context) return;

      const newest = buffer.latest;
      const fresh = newest !== undefined && Date.now() - newest.sentAt < 3000;
      setLive(fresh); // React skips the update when the value is unchanged
      if (fresh && player.readyState >= 2) {
        const target = Math.max(0, newest.videoTime - DELAY);
        if (Math.abs(player.currentTime - target) > 0.7) player.currentTime = target;
        if (player.paused) player.play().catch(() => {});
      } else if (!player.paused) player.pause();

      const scale = window.devicePixelRatio || 1;
      const width = surface.clientWidth;
      const height = surface.clientHeight;
      if (surface.width !== Math.round(width * scale) || surface.height !== Math.round(height * scale)) {
        surface.width = Math.round(width * scale);
        surface.height = Math.round(height * scale);
      }
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, width, height);

      const outline = (points: Point[], closed: boolean, colour: string) => {
        context.beginPath();
        points.forEach(([x, y], i) => (i ? context.lineTo(x * width, y * height) : context.moveTo(x * width, y * height)));
        if (closed) context.closePath();
        context.strokeStyle = colour;
        context.lineWidth = 2;
        context.setLineDash([8, 5]);
        context.stroke();
        context.setLineDash([]);
        if (closed) { context.globalAlpha = 0.12; context.fillStyle = colour; context.fill(); context.globalAlpha = 1; }
      };
      context.font = '600 12px system-ui';
      for (const zone of zones) {
        outline(zone.polygon, true, '#ff8a5c');
        const [x, y] = zone.polygon[0]!;
        context.fillStyle = '#ff8a5c';
        context.fillText(zone.name, x * width + 6, y * height + 16);
      }
      if (draft) {
        outline(draft, false, '#ffffff');
        context.fillStyle = '#ffffff';
        for (const [x, y] of draft) { context.beginPath(); context.arc(x * width, y * height, 4, 0, 7); context.fill(); }
      }
      const frame = fresh ? buffer.at(shown + 0.005) : undefined;
      for (const track of frame?.tracks ?? []) {
        const [x1, y1, x2, y2] = track.box;
        const alert = flagged.has(track.id);
        context.strokeStyle = context.fillStyle = alert ? '#ff5d5d' : '#6fd3c7';
        context.lineWidth = alert ? 2.5 : 1.25;
        context.strokeRect(x1 * width, y1 * height, (x2 - x1) * width, (y2 - y1) * height);
        if (alert || frame!.tracks.length <= 25) context.fillText(`${track.class} ${track.id}`, x1 * width, y1 * height - 4);
      }
    };
    handle = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(handle); watched?.cancelVideoFrameCallback(callback); };
  }, [buffer, flagged, zones, draft]);

  const addCorner = useCallback((event: MouseEvent<HTMLCanvasElement>) => {
    const area = event.currentTarget.getBoundingClientRect();
    const point: Point = [(event.clientX - area.left) / area.width, (event.clientY - area.top) / area.height];
    setDraft((corners) => corners && [...corners, point]);
  }, []);

  const save = async () => {
    try {
      await client.post('/zones', { stream, name, polygon: draft });
      setDraft(null); setName(''); setError('');
      onZonesChanged();
    } catch (e) { setError((e as Error).message); }
  };

  return (
    <section className="live">
      <div className="screen">
        <video ref={video} src={source} muted playsInline preload="auto" />
        <canvas ref={canvas} onClick={draft ? addCorner : undefined} className={draft ? 'drawing' : ''}
          aria-label={`Replay of ${stream}`} />
        <span className={live ? 'status on' : 'status'}>{live ? 'Playing' : 'Waiting for frames'}</span>
      </div>
      <div className="toolbar">
        {error && <p role="alert" className="error">{error}</p>}
        {!canEdit ? <p className="hint">Only an admin can add zones.</p> : !draft ? (
          <button onClick={() => { setDraft([]); setError(''); }}>Add restricted zone</button>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <p className="hint">Click the corners on the picture ({draft.length} placed, at least 3).</p>
            <input aria-label="Zone name" placeholder="Zone name" value={name} onChange={(e) => setName(e.target.value)} maxLength={64} />
            <button disabled={draft.length < 3 || !name.trim()}>Save zone</button>
            <button type="button" className="quiet" onClick={() => setDraft(null)}>Cancel</button>
          </form>
        )}
      </div>
    </section>
  );
});
