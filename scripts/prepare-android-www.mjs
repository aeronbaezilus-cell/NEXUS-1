import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const wwwDir = path.join(rootDir, 'www');
const iconStageDir = path.join(wwwDir, 'icons');

function main() {
  // 1. Rebuild fresh public/symphony-no-9.html from source bundle
  execFileSync(process.execPath, [path.join(__dirname, 'build-symphony.mjs')], {
    cwd: rootDir,
    stdio: 'inherit',
  });

  const builtHtml = path.join(rootDir, 'public/symphony-no-9.html');
  if (!fs.existsSync(builtHtml)) {
    throw new Error('Missing public/symphony-no-9.html after build-symphony.mjs');
  }

  // 2. Stage clean www/ folder for Capacitor Android
  fs.rmSync(wwwDir, { recursive: true, force: true });
  fs.mkdirSync(iconStageDir, { recursive: true });

  fs.copyFileSync(builtHtml, path.join(wwwDir, 'index.html'));

  // 3. Copy Batman app cover image & manifest into www/ root so offline WebView & notifications can load them directly
  const batmanCover = path.join(rootDir, 'public/batman-cover.jpg');
  if (fs.existsSync(batmanCover)) {
    fs.copyFileSync(batmanCover, path.join(wwwDir, 'batman-cover.jpg'));
  }
  const webManifest = path.join(rootDir, 'public/manifest.webmanifest');
  if (fs.existsSync(webManifest)) {
    fs.copyFileSync(webManifest, path.join(wwwDir, 'manifest.webmanifest'));
  }

  // 4. Copy offline WASM FFmpeg core into www/ffmpeg/ and assemble split .aa/.ab chunks
  const srcFfmpeg = path.join(rootDir, 'public/ffmpeg');
  const destFfmpeg = path.join(wwwDir, 'ffmpeg');
  if (fs.existsSync(srcFfmpeg)) {
    fs.cpSync(srcFfmpeg, destFfmpeg, { recursive: true, force: true });
    const destWasm = path.join(destFfmpeg, 'ffmpeg-core.wasm');
    if (!fs.existsSync(destWasm)) {
      const partNames = fs
        .readdirSync(destFfmpeg)
        .filter((name) => /^ffmpeg-core\.wasm\.[a-z]{2}$/.test(name))
        .sort();
      if (partNames.length > 0) {
        fs.writeFileSync(
          destWasm,
          Buffer.concat(partNames.map((name) => fs.readFileSync(path.join(destFfmpeg, name)))),
        );
        for (const name of partNames) {
          fs.rmSync(path.join(destFfmpeg, name), { force: true });
        }
      }
    }
  }

  // 5. Stage pre-cropped Batman cover PNG launcher icons for Capacitor mipmaps + WebView
  const srcIconsDir = path.join(rootDir, 'public/app-icons');
  if (fs.existsSync(srcIconsDir)) {
    fs.cpSync(srcIconsDir, iconStageDir, { recursive: true, force: true });
  }

  const icon192 = path.join(iconStageDir, 'icon-192.png');
  const icon512 = path.join(iconStageDir, 'icon-512.png');
  if (fs.existsSync(icon192)) {
    fs.copyFileSync(icon192, path.join(wwwDir, 'favicon.png'));
    fs.copyFileSync(icon192, path.join(wwwDir, 'apple-touch-icon.png'));
    fs.copyFileSync(icon192, path.join(wwwDir, 'pwa-192x192.png'));
  }
  if (fs.existsSync(icon512)) {
    fs.copyFileSync(icon512, path.join(wwwDir, 'pwa-512x512.png'));
  }

  console.log(`Staged Capacitor Android web bundle in ${wwwDir}`);
}

main();
