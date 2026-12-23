/* GpuTimer (see perf.js) for WebGPU: every render pass writes the time it began and ended. */

const PASSES = 128, RING = 4;

export class PassTimer {
  constructor(renderer) {
    const { backend } = renderer, { device } = backend;
    this.frame = 0;
    this.done = [];
    if (!device.features.has('timestamp-query')) return;
    this.device = device;
    this.name = null;
    this.names = [];
    const U = GPUBufferUsage, size = PASSES * 16;
    // a few of each, because the answers take some frames to come back
    this.sets = Array.from({ length: RING }, () => ({
      busy: false, query: device.createQuerySet({ type: 'timestamp', count: PASSES * 2 }),
      solve: device.createBuffer({ size, usage: U.QUERY_RESOLVE | U.COPY_SRC }), read: device.createBuffer({ size, usage: U.COPY_DST | U.MAP_READ }),
    }));
    this.set = null;
    backend.initTimestampQuery = (type, uid, descriptor) => {
      const i = this.names.length;
      if (!this.set || this.name === null || i >= PASSES) { descriptor.timestampWrites = undefined; return; }
      this.names.push(this.name);
      descriptor.timestampWrites = { querySet: this.set.query, beginningOfPassWriteIndex: i * 2, endOfPassWriteIndex: i * 2 + 1 };
    };
  }

  /** What the passes from here on belong to. null: the frame is over. */
  mark(name) {
    if (!this.device) return;
    this.name = name;
    if (name !== null) {
      if (!this.set) { this.set = this.sets.find((s) => !s.busy) || null; this.names = []; }
      return;
    }
    const { set, names, frame, device } = this;
    this.set = null;
    if (!set || !names.length) return;
    const bytes = names.length * 16, enc = device.createCommandEncoder();
    enc.resolveQuerySet(set.query, 0, names.length * 2, set.solve, 0);
    enc.copyBufferToBuffer(set.solve, 0, set.read, 0, bytes);
    device.queue.submit([enc.finish()]);
    set.busy = true;
    set.read.mapAsync(GPUMapMode.READ, 0, bytes).then(() => {
      const t = new BigInt64Array(set.read.getMappedRange(0, bytes)), sum = {};
      // passes may overlap: each is charged from where the last one ended
      let end = t[0];
      names.forEach((n, i) => {
        const a = t[i * 2] > end ? t[i * 2] : end, b = t[i * 2 + 1];
        if (b > a) { sum[n] = (sum[n] || 0) + Number(b - a) / 1e6; end = b; }
      });
      for (const n in sum) if (sum[n] < 1000) this.done.push([n, sum[n], frame]);
      set.read.unmap();
      set.busy = false;
    }, () => {});
  }

  poll(take) { for (const m of this.done.splice(0)) take(...m); }
}
