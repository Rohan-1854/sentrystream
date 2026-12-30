import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { memo, useEffect, useRef } from 'react';
import type { FrameBuffer } from './frames';

/** Positions come from a simulated flight path, and the map says so. */
export const MapView = memo(function MapView({ buffer, flagged }: { buffer: FrameBuffer; flagged: Set<number> }) {
  const element = useRef<HTMLDivElement>(null);
  const alerts = useRef(flagged);
  alerts.current = flagged;

  useEffect(() => {
    const map = L.map(element.current!, { preferCanvas: true }).setView([31.224, 75.773], 17);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
    const layer = L.layerGroup().addTo(map);
    let centred = '';
    const timer = setInterval(() => {
      const frame = buffer.latest;
      layer.clearLayers();
      if (!frame || Date.now() - frame.sentAt > 3000) return;
      const drone: L.LatLngExpression = [frame.telemetry.lat, frame.telemetry.lon];
      if (centred !== frame.stream) { map.setView(drone, 17); centred = frame.stream; }
      L.circleMarker(drone, { radius: 7, color: '#1b2a30', weight: 2, fillColor: '#fff', fillOpacity: 1 }).bindTooltip('Drone').addTo(layer);
      for (const t of frame.tracks) {
        const alert = alerts.current.has(t.id);
        L.circleMarker([t.lat, t.lon], { radius: alert ? 6 : 3, color: alert ? '#d92d2d' : '#0f7f74', weight: 1, fillOpacity: 0.8 })
          .bindTooltip(`${t.class} ${t.id}`).addTo(layer);
      }
    }, 500);
    return () => { clearInterval(timer); map.remove(); };
  }, [buffer]);

  return (
    <section className="map">
      <div ref={element} className="map-canvas" />
      <p className="hint">Positions are simulated. The videos have no GPS data.</p>
    </section>
  );
});
