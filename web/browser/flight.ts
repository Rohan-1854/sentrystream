/** Simulated drone telemetry over flat ground. A port of inference/sentry/telemetry.py; no real GPS data exists. */
import type { Detections } from '../src/api';
type Telemetry = Detections['telemetry'];

const METRES_PER_DEGREE = 111_320;
const HOME = [31.224, 75.773] as const;
const ALTITUDE = 60, RADIUS = 40, PERIOD = 240, VIEW = 78;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

const offset = (lat: number, lon: number, north: number, east: number): [number, number] =>
  [lat + north / METRES_PER_DEGREE, lon + east / (METRES_PER_DEGREE * Math.cos(radians(lat)))];

/** A slow circle around a home point, fully determined by the video time. */
export function flightAt(seconds: number): Telemetry {
  const angle = (2 * Math.PI * seconds) / PERIOD;
  const [lat, lon] = offset(...HOME, RADIUS * Math.cos(angle), RADIUS * Math.sin(angle));
  return { lat, lon, altitude: ALTITUDE, heading: ((angle * 180) / Math.PI + 90) % 360, simulated: true };
}

/** Ground position of a pixel for a camera pointing straight down. */
export function locate(x: number, y: number, width: number, height: number, t: Telemetry): [number, number] {
  const metres = (2 * t.altitude * Math.tan(radians(VIEW) / 2)) / width;
  const right = (x - width / 2) * metres, forward = (height / 2 - y) * metres, h = radians(t.heading);
  return offset(t.lat, t.lon, forward * Math.cos(h) - right * Math.sin(h), forward * Math.sin(h) + right * Math.cos(h));
}
