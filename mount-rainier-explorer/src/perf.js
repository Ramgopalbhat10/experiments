/*
 * Keeping the frame rate, and measuring it.
 *
 * GpuTimer   how long the GPU spends, in all or pass by pass (Chromium's timer queries)
 * Governor   steers the internal resolution, then a few costly extras, so a frame fits in 1/60 s
 * runBench   ?bench: a fixed tour of the park, with a table of results at the end
 */

export class GpuTimer {
  constructor(gl) {
    this.gl = gl;
    this.ext = gl?.getExtension('EXT_disjoint_timer_query_webgl2');
    this.free = [];
    this.live = [];
    this.open = null;
    this.frame = 0;
  }

  /** Close the running query and start one for `name` (null: just close). */
  mark(name) {
    const { gl, ext } = this;
    if (!ext) return;
    if (this.open) { gl.endQuery(ext.TIME_ELAPSED_EXT); this.live.push(this.open); this.open = null; }
    if (name === null || this.live.length > 200) return;
    const q = this.free.pop() || gl.createQuery();
    gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    this.open = { q, name, frame: this.frame };
  }

  /** Hand finished measurements to `take(name, ms, frame)`. */
  poll(take) {
    const { gl, ext } = this;
    if (!ext || !this.live.length) return;
    const bad = gl.getParameter(ext.GPU_DISJOINT_EXT);
    while (this.live.length) {
      const m = this.live[0];
      if (!gl.getQueryParameter(m.q, gl.QUERY_RESULT_AVAILABLE)) break;
      this.live.shift();
      if (!bad) take(m.name, gl.getQueryParameter(m.q, gl.QUERY_RESULT) / 1e6, m.frame);
      this.free.push(m.q);
    }
  }
}

const pct = (a, p) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.min(b.length - 1, Math.floor(b.length * p))] : 0; };

/**
 * Resolution first: it is the one setting nobody notices changing a little. Only
 * when the picture is already as soft as it should get do the extras go, one
 * `thrift` level at a time, and they come back when there is room.
 */
export class Governor {
  constructor({ set, thrift, lo = 0.6, hi = 1, start = 1, levels = 3, target = 1000 / 60 }) {
    Object.assign(this, { set, applyThrift: thrift, lo, hi, levels, target });
    this.scale = start;
    this.level = 0;
    this.gpu = [];
    this.dts = [];
    this.cpu = [];
    this.calm = 0;          // seconds with room to spare
    this.wait = 1.5;        // let things settle before judging
    this.ceiling = null;    // a size that turned out to be too much, and when to try it again
    this.hold = 0;          // extras given up stay off this long
    this.from = null;       // how slow it was when the cutting began
    this.on = true;
  }

  gpuFrame(ms) { this.gpu.push(ms); if (this.gpu.length > 40) this.gpu.shift(); }

  /** After a jump or a change of scene: what was measured before says nothing about now. */
  reset(wait = 0.6) { this.gpu.length = this.dts.length = this.cpu.length = 0; this.wait = wait; this.calm = 0; }

  frame(dt, cpuMs) {
    if (!this.on || dt > 0.25) return;       // a hidden tab, or a load
    this.wait -= dt;
    if (this.wait > 0) return;
    this.dts.push(dt * 1000); this.cpu.push(cpuMs);
    if (this.dts.length > 60) { this.dts.shift(); this.cpu.shift(); }
    if (this.dts.length < 30) return;
    const T = this.target, late = this.dts.filter((d) => d > T * 1.25).length / this.dts.length, timed = this.gpu.length >= 12;
    const gpu = timed ? pct(this.gpu, 0.7) : null;
    // without a timer all there is to go on is whether frames arrive late, and that the CPU isn't why
    const heavy = timed ? gpu > T * 0.84 : late > 0.2 && pct(this.cpu, 0.7) < T * 0.6;
    const easy = timed ? gpu < T * 0.62 : late < 0.02;
    if (heavy) {
      this.calm = 0;
      const now = pct(this.dts, 0.5);
      // frames come in whole refreshes, so a saving may not show until it is big enough: without a timer
      // go all the way down before judging whether any of it helped
      if (!timed && !this.from) this.from = now;
      if (this.scale > this.lo + 0.01) {
        this.ceiling = { at: this.scale, until: performance.now() + 45000 };
        this._to(this.scale * (timed ? Math.max(0.75, Math.sqrt(T * 0.72 / gpu)) : 0.84));
      } else if (this.level < this.levels) { this.hold = performance.now() + 60000; this._thrift(this.level + 1); }
      else if (!timed && now > this.from * 0.9) {
        // nothing did: something else holds the frame rate (a 30 Hz limit, say), so give the picture back
        this.on = false;
        this._thrift(0);
        this._to(this.hi);
      }
    } else if (easy) {
      this.calm += dt;
      this.from = null;
      if (this.calm < (timed ? 2 : 5)) return;
      this.calm = 0;
      if (this.level) { if ((!timed || gpu < T * 0.5) && performance.now() > this.hold) this._thrift(this.level - 1); return; }
      if (this.scale >= this.hi - 0.01) return;
      let to = this.scale * (timed ? Math.min(1.15, Math.sqrt(T * 0.74 / Math.max(gpu, 1))) : 1.1);
      if (this.ceiling && performance.now() < this.ceiling.until) to = Math.min(to, this.ceiling.at * 0.95);
      if (to > this.scale * 1.03) this._to(to);
    } else this.calm = 0;
  }

  _to(s) {
    const v = Math.max(this.lo, Math.min(this.hi, Math.round(s * 40) / 40));
    if (v !== this.scale) { this.scale = v; this.set(v); }
    this.reset(0.35);
  }

  _thrift(l) { this.level = l; this.applyThrift(l); this.reset(0.5); }
}

/** Stops on the benchmark's tour: a place, an hour, and which way to look from the arrival view. */
const TOUR = [
  ['myrtle', 16, 'Myrtle Falls'], ['paradise', 15, 'Paradise meadows'], ['reflection', 9, 'Reflection Lakes'],
  ['carter', 16, 'Carter Falls forest'], ['patriarchs', 13, 'Grove of the Patriarchs'], ['longmire', 14, 'Longmire'], ['narada', 14, 'Narada Falls'], ['tipsoo', 18.5, 'Tipsoo, low sun'],
];

/**
 * The tour: at each stop stand for a moment, turn right round, then walk on for a
 * while, so that a still view, everything there is to see and the streaming of new
 * ground are all in the numbers.
 */
export async function runBench({ places, travel, atmo, controller, hf, renderer, post, timer, governor, info, onFrame, secs = 1 }) {
  const el = document.createElement('div');
  el.id = 'bench';
  el.style.cssText = 'position:fixed;left:16px;top:16px;z-index:99;max-width:min(920px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;padding:14px 18px;border-radius:10px;background:rgba(14,18,20,.88);color:#f2efe6;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre';
  document.body.append(el);
  const rows = [], wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const name = (() => { if (renderer.isWebGPURenderer) { const i = renderer.backend.device.adapterInfo; return `WebGPU, ${i?.description || [i?.vendor, i?.architecture].join(' ')}`; } const e = renderer.getContext().getExtension('WEBGL_debug_renderer_info'); return e ? renderer.getContext().getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown GPU'; })();
  for (const [id, hour, label] of TOUR) {
    const p = places.find((q) => q.id === id);
    if (!p) continue;
    el.textContent = `Benchmark: ${label} (${rows.length + 1} of ${TOUR.length})\nHands off the mouse and keyboard, and keep this tab in front.`;
    atmo.hours = hour;
    await travel(p, true);
    governor?.reset(0.3);
    await wait(2500 * secs);                       // shaders, streaming and the governor settle
    const dts = [], cpu = [], gpu = [], pass = {}, calls = [], tris = [], byFrame = new Map(), scales = [];
    let t = 0;
    const len = 10 * secs, yaw0 = controller.yaw;
    await new Promise((done) => {
      onFrame((f) => {
        t += f.dt;
        dts.push(f.dt * 1000); cpu.push(f.cpu); calls.push((renderer.info.render.drawCalls ?? renderer.info.render.calls)); tris.push(renderer.info.render.triangles); scales.push(post.scale);
        // 3 s still, 4 s turning right round, 3 s walking
        if (t > 3 * secs && t < 7 * secs) controller.yaw = yaw0 + (t / secs - 3) / 4 * Math.PI * 2;
        else if (t >= 7 * secs) {
          controller.yaw = yaw0;
          const s = 5 * f.dt, q = controller.pos;
          q.x += Math.sin(controller.heading) * s; q.z += Math.cos(controller.heading) * s; q.y = hf.heightAt(q.x, q.z);
        }
        if (t > len) { onFrame(null); done(); }
      }, (n, ms, fr) => { (pass[n] ||= []).push(ms); byFrame.set(fr, (byFrame.get(fr) || 0) + ms); });
    });
    gpu.push(...byFrame.values());
    const avg = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length), slow = [...dts].sort((x, y) => y - x).slice(0, Math.max(1, Math.round(dts.length / 100)));
    rows.push({
      place: label, frames: dts.length, fps: 1000 / avg(dts), low1: 1000 / avg(slow), p95: pct(dts, 0.95), max: Math.max(...dts), late: dts.filter((d) => d > 20).length / dts.length,
      cpu: pct(cpu, 0.5), cpu95: pct(cpu, 0.95), gpu: gpu.length ? pct(gpu, 0.5) : null, gpu95: gpu.length ? pct(gpu, 0.95) : null,
      calls: pct(calls, 0.5), mtris: pct(tris, 0.5) / 1e6, scale: avg(scales), thrift: governor?.level || 0,
      pass: Object.fromEntries(Object.entries(pass).map(([k, v]) => [k, +(v.reduce((x, y) => x + y, 0) / Math.max(1, byFrame.size)).toFixed(2)])),
    });
  }
  const f = (v, n, w) => (v === null ? '-' : v.toFixed(n)).padStart(w);
  const lines = [
    `Mount Rainier benchmark: ${info()}`, name, `${post.outW} x ${post.outH} canvas, pixel ratio ${devicePixelRatio}`, '',
    'place                     fps  1% low  p95 ms  max ms  late   CPU  GPU  GPU95  calls  Mtris  scale',
    ...rows.map((r) => `${r.place.padEnd(24)}${f(r.fps, 0, 5)}${f(r.low1, 0, 8)}${f(r.p95, 1, 8)}${f(r.max, 0, 8)}${f(r.late * 100, 0, 5)}%${f(r.cpu, 1, 6)}${f(r.gpu, 1, 5)}${f(r.gpu95, 1, 7)}${f(r.calls, 0, 7)}${f(r.mtris, 1, 7)}${f(r.scale, 2, 7)}${r.thrift ? ` thrift ${r.thrift}` : ''}`),
  ];
  if (rows.some((r) => Object.keys(r.pass).length)) lines.push('', 'GPU ms by pass', ...rows.map((r) => `${r.place.padEnd(24)} ${Object.entries(r.pass).map(([k, v]) => `${k} ${v}`).join('  ')}`));
  else lines.push('', 'This browser has no GPU timer: open it in Chrome or Edge for GPU times.');
  const text = lines.join('\n');
  el.textContent = `${text}\n\n`;
  const b = document.createElement('button');
  b.textContent = 'Copy results';
  b.style.cssText = 'font:inherit;padding:6px 12px;border-radius:6px;border:0;background:#e9b44c;color:#1a1a1a;cursor:pointer';
  b.onclick = async () => { try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { b.textContent = 'Select the text above to copy it'; } };
  el.append(b);
  window.__bench = { rows, text, gpu: name };
  return rows;
}
