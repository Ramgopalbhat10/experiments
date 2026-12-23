/* The WebGPU renderer, set up to draw the game (see program.js). Loaded only when it is asked for. */
import * as THREE from 'three';

/** null when this browser or graphics card has no WebGPU: the game then runs on WebGL. */
export async function webgpu(canvas) {
  if (!(await navigator.gpu?.requestAdapter().catch(() => null))) { console.info('No WebGPU here: running on WebGL.'); return null; }
  const [{ WebGPURenderer }, { adopt }] = await Promise.all([import('three/webgpu'), import('./program.js')]);
  const r = new WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: true });
  r.outputColorSpace = THREE.LinearSRGBColorSpace;   // the grade writes finished sRGB values
  await r.init();
  return adopt(r);
}
