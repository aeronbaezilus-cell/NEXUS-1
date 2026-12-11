import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

async function resolvePackager() {
  const pkgDir = path.join(rootDir, 'pc-packager-tmp', 'node_modules', '@electron', 'packager');
  if (!fs.existsSync(pkgDir)) {
    throw new Error(`Missing @electron/packager in ${pkgDir}`);
  }
  const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  let entryRel = pkgJson.main || 'dist/packager.js';
  if (pkgJson.exports && pkgJson.exports['.']) {
    const dot = pkgJson.exports['.'];
    if (typeof dot === 'string') entryRel = dot;
    else if (dot.import) entryRel = typeof dot.import === 'string' ? dot.import : dot.import.default || entryRel;
    else if (dot.default) entryRel = dot.default;
  }
  const mod = await import(pathToFileURL(path.join(pkgDir, entryRel)).href);
  const fn = mod?.packager || mod?.default?.packager || mod?.default || mod;
  if (typeof fn !== 'function') {
    throw new Error('Could not resolve @electron/packager export function');
  }
  return fn;
}

async function main() {
  const electronPkgPath = path.join(rootDir, 'pc-packager-tmp', 'node_modules', 'electron', 'package.json');
  if (!fs.existsSync(electronPkgPath)) {
    throw new Error(`Missing electron package.json at ${electronPkgPath}`);
  }
  const electronVersion = JSON.parse(fs.readFileSync(electronPkgPath, 'utf8')).version;
  if (!electronVersion) {
    throw new Error('Could not determine installed Electron version');
  }

  const appDir = path.join(rootDir, 'pc-dist', 'app');
  if (!fs.existsSync(path.join(appDir, 'index.html'))) {
    throw new Error(`Missing staged desktop app in ${appDir}`);
  }

  const outDir = path.join(rootDir, 'pc-out');
  fs.rmSync(outDir, { recursive: true, force: true });

  const packager = await resolvePackager();
  const baseOptions = {
    dir: appDir,
    name: 'NEXUS-1',
    executableName: 'NEXUS-1',
    platform: 'win32',
    arch: 'x64',
    electronVersion,
    out: outDir,
    overwrite: true,
    asar: false,
    win32metadata: {
      ProductName: 'NEXUS #1',
      FileDescription: 'NEXUS #1 Media Player & File Manager',
      CompanyName: 'NEXUS #1',
      InternalName: 'NEXUS-1',
      OriginalFilename: 'NEXUS-1.exe',
    },
  };

  const icoPath = path.join(rootDir, 'pc-dist', 'nexus-icon.ico');
  let appPaths;
  try {
    appPaths = await packager({
      ...baseOptions,
      ...(fs.existsSync(icoPath) ? { icon: icoPath } : {}),
    });
  } catch (err) {
    console.warn('Retrying Windows packaging without custom .exe icon resource:', err?.message || err);
    fs.rmSync(outDir, { recursive: true, force: true });
    appPaths = await packager(baseOptions);
  }

  const builtDir = Array.isArray(appPaths) && appPaths[0] ? appPaths[0] : path.join(outDir, 'NEXUS-1-win32-x64');
  const exePath = path.join(builtDir, 'NEXUS-1.exe');
  if (!fs.existsSync(exePath)) {
    throw new Error(`Packaged executable not found at ${exePath}`);
  }
  console.log(`Packaged Windows app successfully: ${exePath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
