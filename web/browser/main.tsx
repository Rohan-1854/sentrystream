import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import gate from '../../demo/detections/demo-gate.json';
import road from '../../demo/detections/demo-road.json';
import gateVideo from '../../demo/videos/demo-gate.mp4?url';
import roadVideo from '../../demo/videos/demo-road.mp4?url';
import { App } from '../src/App';
import { link } from '../src/link';
import '../src/styles.css';
import { CrashTest } from './CrashTest';
import { BrowserServer } from './server';

let storage: Storage | undefined;
try { storage = window.localStorage; } catch { /* blocked by the browser's settings */ }
const server = new BrowserServer({ 'demo-gate': { clip: gate, video: gateVideo }, 'demo-road': { clip: road, video: roadVideo } }, storage);
Object.assign(link, { fetch: server.fetch, live: server.live });
server.tick();
setInterval(() => server.tick(), 40);
setInterval(() => server.persist(), 2000);
addEventListener('pagehide', () => server.persist());

const banner = (
  <p className="hint banner">
    This version runs entirely in your browser, on two drawn clips. The tracker and alert rules are real; the video, boxes and positions are not.
    Your zones and alerts stay on this device. Only the map background is loaded from elsewhere, OpenStreetMap.{' '}
    <a href="https://github.com/Rohan-1854/sentrystream">See the code and the full version</a>{' '}
    <button className="quiet" onClick={() => { server.reset(); location.reload(); }}>Start again</button>
  </p>
);
const askNote = 'This browser version answers by counting. The full version adds a small language model.';

createRoot(document.getElementById('root')!).render(<StrictMode><App standalone={{ banner, panel: <CrashTest server={server} />, askNote }} /></StrictMode>);
