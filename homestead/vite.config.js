import { defineConfig } from 'vite';
import { threeRTBundlePlugin } from './scripts/threert-bundle.mjs';
export default defineConfig({
  plugins:[threeRTBundlePlugin()],
  // The export is lazy, but a first click in dev must not trigger a Vite reload.
  optimizeDeps:{include:[
    'three/addons/exporters/GLTFExporter.js',
    'three/addons/utils/WebGLTextureUtils.js',
    'three/addons/libs/fflate.module.js',
  ]},
  build:{rollupOptions:{output:{manualChunks:{three:['three']}}}},
});
