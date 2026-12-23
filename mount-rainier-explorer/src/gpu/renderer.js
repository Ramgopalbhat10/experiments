/* The WebGPU renderer, set up to draw the game (see program.js). Loaded only when it is asked for. */
import * as THREE from 'three';

export async function webgpu(canvas) {
  if (!navigator.gpu || !(await navigator.gpu.requestAdapter())) throw new Error('this browser has no WebGPU. Remove ?webgpu from the address to play the game.');
  const [{ WebGPURenderer }, { adopt }] = await Promise.all([import('three/webgpu'), import('./program.js')]);
  const r = new WebGPURenderer({ canvas, antialias: false, powerPreference: 'high-performance', reversedDepthBuffer: true });
  r.outputColorSpace = THREE.LinearSRGBColorSpace;   // the grade writes finished sRGB values
  await r.init();
  return adopt(r);
}
