import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {buildSync} from 'esbuild';

const entry = fileURLToPath(new URL('../src/threert/native-entry.js', import.meta.url));
const creditsFile = fileURLToPath(new URL('../public/ASSET-CREDITS.md', import.meta.url));
const licenseFile = fileURLToPath(new URL('../LICENSE', import.meta.resolve('@threert/scene')));
export function bundleNativeEntry() {
  return buildSync({
    entryPoints: [entry], bundle: true, format: 'iife', platform: 'neutral',
    target: 'es2022', legalComments: 'inline', minify: true, write: false,
  }).outputFiles[0].text;
}

export function threeRTBundlePlugin() {
  const id = 'virtual:homestead-threert';
  return {
    name: 'homestead-threert',
    resolveId(source) { if (source === id) return '\0' + id; },
    load(source) {
      if (source !== '\0' + id) return;
      this.addWatchFile(entry);
      this.addWatchFile(creditsFile);
      const raw = path => JSON.stringify(readFileSync(path, 'utf8'));
      return `export const credits = ${raw(creditsFile)}, license = ${raw(licenseFile)};\nexport default ${JSON.stringify(bundleNativeEntry())};`;
    },
  };
}
