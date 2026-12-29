// Plays what synth.blood renders. One graph: beds (city, wind, cable, slide) + one-shots + two music stems.
const SR = 44100, LOOP = 16 * 7 * .196;
const ONE = { step0: [0, .22, 4], step1: [1, .32, 4], step2: [2, .25, 4], land: [3, .7, 3], cloth: [5, .9, 2], wings: [7, 2.6, 1], spring: [12, .8, 1], climb: [13, .6, 2], win: [14, 2.8, 1], horn: [15, .6, 4], knock: [18, .2, 1], plastic: [19, .3, 4], tin: [20, .7, 4], clay: [21, .25, 3], thud: [22, .25, 3], thunder: [24, 6, 3], air: [25, .85, 3] }, LOOPS = { slide: [4, 1.5], wind: [6, 7], cable: [8, 2], crowd: [16, 11], engine: [17, 2], rain: [23, 9], city: [9, 14], strings: [10, LOOP], drums: [11, LOOP] };

export function renderSounds(b) {
  const out = {}, make = (kind, sec, seed) => { const n = Math.round(sec * SR), p = b.alloc(n * 4); b.guard(() => b.x.kaapi_synth(kind, seed, p, n)); return b.f32(p, n).slice(); };
  return { out, jobs: [...Object.entries(ONE).flatMap(([k, [kind, sec, n]]) => Array.from({ length: n }, (_, i) => () => { (out[k] ||= []).push(make(kind, sec, i)); })), ...Object.entries(LOOPS).map(([k, [kind, sec]]) => () => { out[k] = [make(kind, sec, 0)]; })] };
}
export function createAudio(sounds) {
  let cx, master, buf = {}, beds = {}, last = null, vol = .8, scene = 'menu', lastStep = -1, drive = 0, honk = 3; const far = [];
  const g = (v, to) => { const n = cx.createGain(); n.gain.value = v; n.connect(to); return n; };
  const to = (param, v, t = .12) => param.setTargetAtTime(v, cx.currentTime, t);
  function build() {
    cx = new (globalThis.AudioContext || globalThis.webkitAudioContext)({ latencyHint: 'interactive' });
    const lim = cx.createDynamicsCompressor(); lim.threshold.value = -9; lim.ratio.value = 6; lim.attack.value = .003; lim.release.value = .18; lim.connect(g(.7, cx.destination)); master = g(vol, lim); // browsers add make-up gain after the compressor: take it back, or loud moments clip
    for (const [k, list] of Object.entries(sounds)) buf[k] = list.map((d) => { let pk = 0; for (const x of d) pk = Math.max(pk, Math.abs(x)); const q = cx.createBuffer(1, d.length, SR), c = q.getChannelData(0), s = pk > 0 ? .9 / pk : 1; for (let i = 0; i < d.length; i++) c[i] = d[i] * s; return q; });
    const t0 = cx.currentTime + .08;
    for (const [k, v] of [['city', .30], ['wind', 0], ['slide', 0], ['cable', 0], ['crowd', 0], ['engine', 0], ['rain', 0], ['strings', 0], ['drums', 0]]) {
      const n = cx.createBufferSource(); n.buffer = buf[k][0]; n.loop = true; const f = cx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 18000; const a = g(v, master); n.connect(f); f.connect(a); n.start(t0); beds[k] = { n, a, f };
    }
  }
  function hit(k, v = 1, rate = 1, pan = 0) {
    if (!cx || !buf[k]) return; const n = cx.createBufferSource(), l = buf[k]; let i = Math.floor(Math.random() * l.length); if (l.length > 1 && k.startsWith('step') && i === lastStep) i = (i + 1) % l.length; lastStep = i;
    n.buffer = l[i]; n.playbackRate.value = rate * (.95 + Math.random() * .1); const p = cx.createStereoPanner(); p.pan.value = pan; n.connect(p); p.connect(g(v, master)); n.start();
  }
  /** Rain on the ear and the thunder that follows each flash, which also belong to the title picture. */
  function weather(p, dt) {
    const wet = p[38], under = 1 - p[39]; to(beds.rain.a.gain, .34 * wet * (1 - .45 * under), .4); to(beds.rain.f.frequency, 14000 - 9500 * under, .3);
    if (seen >= 0 && p[41] > seen) far.push({ t: 1.1 + Math.random() * 1.6, v: .35 + .4 * Math.random() }); seen = p[41];
    for (const q of far) { q.t -= dt; if (q.t < 0) hit('thunder', q.v, .9 + Math.random() * .2, Math.random() * .8 - .1); } for (let i = far.length; i--;) if (far[i].t < 0) far.splice(i, 1);
  }
  let seen = -1;
  return {
    weather(p, dt) { if (cx?.state === 'running') weather(p, dt); }, start() { if (!cx) build(); cx.resume(); }, volume(v) { vol = v; if (master) to(master.gain, v, .05); },
    scene(m) { scene = m; if (!cx) return; if (m === 'pause') to(master.gain, vol * .25, .1); else to(master.gain, vol, .1); if (m === 'menu' || m === 'pause') for (const k of ['slide', 'cable', 'wind', 'crowd', 'engine', 'rain']) to(beds[k].a.gain, 0); if (m === 'menu') { to(beds.drums.a.gain, 0, .5); to(beds.strings.a.gain, .16, .8); to(beds.strings.f.frequency, 900, .5); } last = null; },
    update(p, dt) {
      if (!cx || cx.state !== 'running') { last = p; return; }
      weather(p, dt);
      const st = p[6], sp = Math.hypot(p[3], p[4], p[5]), run = p[10]; if (!last) last = p; const up = (i) => p[i] > last[i];
      const surf = p[22] === 1 ? 'step1' : p[22] === 2 ? 'step2' : 'step0', hard = Math.min(1, Math.max(0, (p[24] - 3) / 9));
      if (up(20) && (st === 0 || st === 4)) hit(surf, .16 + .24 * Math.min(1, run / 7.5), 1, p[20] % 2 ? .14 : -.14);
      if (up(21)) { hit('land', .25 + .75 * hard, 1.1 - .25 * hard); hit(surf, .5); } if (up(18)) { hit('cloth', .34); hit(surf, .4, .9); } if (up(15)) hit('climb', .6); if (up(12)) { hit('cloth', .6, .8); hit('climb', .45, .8); } if (up(16)) hit('spring', .8); if (up(23)) hit('wings', .85);
      if (up(14)) hit('cloth', .3); if (up(9)) hit('cloth', .5, .7); if (p[26] > 0 && !(last[26] > 0)) hit('win', .9);
      to(beds.wind.a.gain, Math.min(.85, Math.max(0, (sp - 3) / 13) ** 1.4 * (st === 1 || st === 5 ? 1.25 : .8)), .15); to(beds.wind.f.frequency, 700 + sp * 420, .15);
      to(beds.slide.a.gain, st === 2 ? .5 : 0, .04); to(beds.cable.a.gain, st === 5 ? .55 : 0, .05); to(beds.cable.n.playbackRate, .7 + Math.max(0, p[27]) * .055, .1);
      // the street: voices rise as you come down to it, engines round the monument, somebody always on the horn
      const down = Math.min(1, Math.max(0, (-p[2] - 150) / 90)) * (p[1] < 4 ? 1 : .5); to(beds.crowd.a.gain, .42 * down, .5); to(beds.crowd.f.frequency, p[1] < 4 ? 9000 : 2400, .3); to(beds.engine.a.gain, .20 * down * (p[1] < 4 ? 1.3 : .8), .6);
      if (up(28)) hit('cloth', .5, .8); if (up(29)) hit('horn', .55, 1, Math.random() * .8 - .4); if (up(30) && down > 0) { const d = Math.hypot(p[0] - 23.8, p[2] + 321.3); hit('knock', .7 / (1 + d * .12), 1, Math.max(-.7, Math.min(.7, (23.8 - p[0]) * .1))); }
      ['plastic', 'tin', 'clay', 'thud'].forEach((k, i) => { if (up(31 + i)) hit(k, Math.min(.8, .12 + p[35] * .9), .92 + Math.random() * .2, Math.random() * .6 - .3); });
      if (down > 0) { honk -= dt; if (honk < 0) { honk = .7 + Math.random() * 3.2; if (Math.random() < .3) hit('air', .05 + .13 * Math.random() * down, .92 + Math.random() * .2, Math.random() * 1.6 - .8); else hit('horn', .06 + .12 * Math.random() * down, .9 + Math.random() * .25, Math.random() * 1.6 - .8); } }
      // music thickens with momentum and thins when it is lost
      const want = st === 6 ? 0 : Math.min(1, run / 6.5); drive += (want - drive) * Math.min(1, dt * (want > drive ? .55 : .8)); const won = scene === 'end' || st === 7;
      to(beds.strings.a.gain, won ? .30 : .16 + .20 * drive, .3); to(beds.strings.f.frequency, won ? 6000 : 700 + 9000 * drive * drive, .3); to(beds.drums.a.gain, won ? 0 : .46 * Math.max(0, drive - .25) / .75, .3); last = p;
    },
  };
}
