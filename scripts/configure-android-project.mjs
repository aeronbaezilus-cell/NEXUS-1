import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const androidDir = path.join(rootDir, 'android');
const appResDir = path.join(androidDir, 'app/src/main/res');
const manifestPath = path.join(androidDir, 'app/src/main/AndroidManifest.xml');
const buildGradlePath = path.join(androidDir, 'app/build.gradle');
const iconStageDir = path.join(rootDir, 'www/icons');

function patchManifest() {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`AndroidManifest.xml not found at ${manifestPath}`);
  }
  let xml = fs.readFileSync(manifestPath, 'utf8');

  const permissions = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.READ_MEDIA_AUDIO',
    'android.permission.READ_MEDIA_VIDEO',
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
    'android.permission.WAKE_LOCK',
  ];

  const missingPerms = permissions
    .filter((perm) => !xml.includes(`android:name="${perm}"`))
    .map((perm) => `    <uses-permission android:name="${perm}" />`);

  if (missingPerms.length > 0) {
    xml = xml.replace('<application', `${missingPerms.join('\n')}\n\n    <application`);
  }

  if (!xml.includes('android:usesCleartextTraffic=')) {
    xml = xml.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
  }
  if (!xml.includes('android:requestLegacyExternalStorage=')) {
    xml = xml.replace('<application', '<application\n        android:requestLegacyExternalStorage="true"');
  }
  if (!xml.includes('android:hardwareAccelerated=')) {
    xml = xml.replace('<application', '<application\n        android:hardwareAccelerated="true"');
  }

  fs.writeFileSync(manifestPath, xml, 'utf8');
  console.log('Patched AndroidManifest.xml with media, storage, wake lock, and hardware acceleration.');
}

function patchIconsAndTheme() {
  const densities = [
    { dir: 'mipmap-mdpi', icon: 'icon-48.png', fg: 'fg-108.png' },
    { dir: 'mipmap-hdpi', icon: 'icon-72.png', fg: 'fg-162.png' },
    { dir: 'mipmap-xhdpi', icon: 'icon-96.png', fg: 'fg-216.png' },
    { dir: 'mipmap-xxhdpi', icon: 'icon-144.png', fg: 'fg-324.png' },
    { dir: 'mipmap-xxxhdpi', icon: 'icon-192.png', fg: 'fg-432.png' },
  ];

  for (const d of densities) {
    const targetDir = path.join(appResDir, d.dir);
    fs.mkdirSync(targetDir, { recursive: true });
    const srcIcon = path.join(iconStageDir, d.icon);
    const srcFg = path.join(iconStageDir, d.fg);
    if (fs.existsSync(srcIcon)) {
      fs.copyFileSync(srcIcon, path.join(targetDir, 'ic_launcher.png'));
      fs.copyFileSync(srcIcon, path.join(targetDir, 'ic_launcher_round.png'));
    }
    if (fs.existsSync(srcFg)) {
      fs.copyFileSync(srcFg, path.join(targetDir, 'ic_launcher_foreground.png'));
    }
  }

  const anydpiDir = path.join(appResDir, 'mipmap-anydpi-v26');
  fs.mkdirSync(anydpiDir, { recursive: true });
  const adaptiveIconXml = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n`;
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher.xml'), adaptiveIconXml, 'utf8');
  fs.writeFileSync(path.join(anydpiDir, 'ic_launcher_round.xml'), adaptiveIconXml, 'utf8');

  const valuesDir = path.join(appResDir, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });

  const bgColorXml = path.join(valuesDir, 'ic_launcher_background.xml');
  fs.writeFileSync(
    bgColorXml,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#09090b</color>\n</resources>\n`,
    'utf8',
  );

  const stringsXmlPath = path.join(valuesDir, 'strings.xml');
  if (fs.existsSync(stringsXmlPath)) {
    let stringsXml = fs.readFileSync(stringsXmlPath, 'utf8');
    stringsXml = stringsXml
      .replace(/<string name="app_name">[^<]*<\/string>/, '<string name="app_name">NEXUS #1</string>')
      .replace(
        /<string name="title_activity_main">[^<]*<\/string>/,
        '<string name="title_activity_main">NEXUS #1</string>',
      );
    fs.writeFileSync(stringsXmlPath, stringsXml, 'utf8');
  }

  const stylesXmlPath = path.join(valuesDir, 'styles.xml');
  if (fs.existsSync(stylesXmlPath)) {
    let stylesXml = fs.readFileSync(stylesXmlPath, 'utf8');
    if (!stylesXml.includes('android:windowBackground')) {
      stylesXml = stylesXml.replace(
        '</style>',
        '        <item name="android:windowBackground">#09090b</item>\n        <item name="android:statusBarColor">#09090b</item>\n        <item name="android:navigationBarColor">#09090b</item>\n    </style>',
      );
    }
    fs.writeFileSync(stylesXmlPath, stylesXml, 'utf8');
  }

  console.log('Configured monochrome OLED NEXUS #1 launcher icons and dark system theme.');
}

function patchGradle() {
  if (!fs.existsSync(buildGradlePath)) return;
  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  gradle = gradle
    .replace(/versionCode\s+\d+/, 'versionCode 1')
    .replace(/versionName\s+"[^"]+"/, 'versionName "1.0.0"');
  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
}

function main() {
  if (!fs.existsSync(androidDir)) {
    throw new Error('android/ directory does not exist yet. Run npx cap add android first.');
  }
  patchManifest();
  patchIconsAndTheme();
  patchGradle();
}

main();
