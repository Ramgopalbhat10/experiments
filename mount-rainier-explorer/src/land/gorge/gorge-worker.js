// Makes a gorge off the main thread, while the hiker is still on the way there.
import { load, make } from './gorge.js';
const up = load();
onmessage = async ({ data: { id, job } }) => {
  try { const made = make(await up, job); postMessage({ id, made }, Object.values(made).map((a) => a.buffer)); } catch (e) { postMessage({ id, error: String(e?.message || e) }); }
};
