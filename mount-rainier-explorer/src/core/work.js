/*
 * One small allowance of time per frame for building whatever comes into reach
 * (plants, forest, trails, gorges). Everything that streams draws on the same
 * allowance, so a busy stretch of trail takes a few frames longer to fill in at
 * the edge of sight instead of dropping one.
 */
export const work = {
  ms: 3,
  all: true,      // finish everything now (arriving somewhere, offline rendering)
  end: 0,
  rush: 0,        // a larger allowance (ms) until a frame leaves nothing undone: just after the game has started
  short: true,
  start() { if (this.rush && !this.short) this.rush = 0; this.short = false; this.end = performance.now() + (this.rush || this.ms); },
  more() { if (this.all || performance.now() < this.end) return true; this.short = true; return false; },
};
