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
  start() { this.end = performance.now() + this.ms; },
  more() { return this.all || performance.now() < this.end; },
};
