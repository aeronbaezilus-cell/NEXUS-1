import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const androidDir = path.join(rootDir, 'android');
const appSrcMain = path.join(androidDir, 'app/src/main');
const appResDir = path.join(appSrcMain, 'res');
const appJavaRoot = path.join(appSrcMain, 'java');
const manifestPath = path.join(appSrcMain, 'AndroidManifest.xml');
const buildGradlePath = path.join(androidDir, 'app/build.gradle');
const iconStageDir = path.join(rootDir, 'www/icons');

function findMainActivityPath(dir) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findMainActivityPath(full);
      if (found) return found;
    } else if (entry.name === 'MainActivity.java') {
      return full;
    }
  }
  return null;
}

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
    'android.permission.READ_MEDIA_IMAGES',
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
    'android.permission.MANAGE_EXTERNAL_STORAGE',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    'android.permission.POST_NOTIFICATIONS',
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

  if (!xml.includes('android:name=".MediaNotificationService"')) {
    const serviceDecl = [
      '        <service',
      '            android:name=".MediaNotificationService"',
      '            android:exported="false"',
      '            android:foregroundServiceType="mediaPlayback" />',
    ].join('\n');
    xml = xml.replace('</application>', `${serviceDecl}\n    </application>`);
  }

  if (!xml.includes('android:launchMode=')) {
    xml = xml.replace(
      '<activity',
      '<activity\n            android:launchMode="singleTask"',
    );
  }

  if (!xml.includes('<!-- NEXUS_MAIN_FILE_OPENER -->')) {
    const openerFilters = `        <!-- NEXUS_MAIN_FILE_OPENER -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="content" />
                <data android:scheme="file" />
                <data android:mimeType="application/pdf" />
                <data android:mimeType="audio/*" />
                <data android:mimeType="video/*" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="content" />
                <data android:scheme="file" />
                <data android:host="*" />
                <data android:mimeType="*/*" />
                <data android:pathPattern=".*\\\\.pdf" />
                <data android:pathPattern=".*\\\\.PDF" />
                <data android:pathPattern=".*\\\\.mkv" />
                <data android:pathPattern=".*\\\\.MKV" />
                <data android:pathPattern=".*\\\\.mp4" />
                <data android:pathPattern=".*\\\\.MP4" />
                <data android:pathPattern=".*\\\\.mp3" />
                <data android:pathPattern=".*\\\\.MP3" />
                <data android:pathPattern=".*\\\\.m4a" />
                <data android:pathPattern=".*\\\\.M4A" />
                <data android:pathPattern=".*\\\\.flac" />
                <data android:pathPattern=".*\\\\.FLAC" />
                <data android:pathPattern=".*\\\\.wav" />
                <data android:pathPattern=".*\\\\.ogg" />
                <data android:pathPattern=".*\\\\.opus" />
                <data android:pathPattern=".*\\\\.avi" />
                <data android:pathPattern=".*\\\\.mov" />
                <data android:pathPattern=".*\\\\.webm" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.SEND" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:mimeType="application/pdf" />
                <data android:mimeType="audio/*" />
                <data android:mimeType="video/*" />
            </intent-filter>`;
    xml = xml.replace('</activity>', `${openerFilters}\n        </activity>`);
  }

  fs.writeFileSync(manifestPath, xml, 'utf8');
  console.log('Patched AndroidManifest.xml with media playback service, file opener intents, and storage permissions.');
}

function patchDrawables() {
  const drawableDir = path.join(appResDir, 'drawable');
  fs.mkdirSync(drawableDir, { recursive: true });

  const batmanSrc = path.join(rootDir, 'public/batman-cover.jpg');
  if (fs.existsSync(batmanSrc)) {
    fs.copyFileSync(batmanSrc, path.join(drawableDir, 'batman_cover.jpg'));
  }

  const vectors = {
    'ic_nexus_notif.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M8,5v14l11,-7z"/>
</vector>
`,
    'ic_media_heart_outline.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#00000000"
        android:strokeColor="#FFFFFF"
        android:strokeWidth="1.9"
        android:strokeLineCap="round"
        android:strokeLineJoin="round"
        android:pathData="M19,14c1.49,-1.46 3,-3.21 3,-5.5A5.5,5.5 0 0,0 16.5,3c-1.76,0 -3,0.5 -4.5,2 -1.5,-1.5 -2.74,-2 -4.5,-2A5.5,5.5 0 0,0 2,8.5c0,2.3 1.5,4.05 3,5.5l7,7Z"/>
</vector>
`,
    'ic_media_heart_filled.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M19,14c1.49,-1.46 3,-3.21 3,-5.5A5.5,5.5 0 0,0 16.5,3c-1.76,0 -3,0.5 -4.5,2 -1.5,-1.5 -2.74,-2 -4.5,-2A5.5,5.5 0 0,0 2,8.5c0,2.3 1.5,4.05 3,5.5l7,7Z"/>
</vector>
`,
    'ic_media_prev.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M6,6h2v12H6zm3.5,6l8.5,6V6z"/>
</vector>
`,
    'ic_media_play.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M8,5v14l11,-7z"/>
</vector>
`,
    'ic_media_pause.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M6,19h4V5H6v14zm8,-14v14h4V5h-4z"/>
</vector>
`,
    'ic_media_next.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M6,18l8.5,-6L6,6v12zM16,6v12h2V6h-2z"/>
</vector>
`,
    'ic_media_stop.xml': `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M19,6.41L17.59,5 12,10.59 6.41,5 5,6.41 10.59,12 5,17.59 6.41,19 12,13.41 17.59,19 19,17.59 13.41,12z"/>
</vector>
`,
  };

  for (const [name, content] of Object.entries(vectors)) {
    fs.writeFileSync(path.join(drawableDir, name), content, 'utf8');
  }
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

  console.log('Configured Batman app cover launcher icons and OLED dark system theme.');
}

function patchNativeMediaPlugin() {
  const mainActivityFile = findMainActivityPath(appJavaRoot);
  if (!mainActivityFile) {
    throw new Error(`MainActivity.java not found under ${appJavaRoot}`);
  }
  const javaPkgDir = path.dirname(mainActivityFile);
  const mainSrc = fs.readFileSync(mainActivityFile, 'utf8');
  const pkgMatch = mainSrc.match(/package\s+([a-zA-Z0-9_.]+)\s*;/);
  const pkgName = pkgMatch ? pkgMatch[1] : 'com.nexus1.mediaplayer';

  const serviceJava = `package ${pkgName};

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Base64;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

public class MediaNotificationService extends Service {
    public static final String CHANNEL_ID = "nexus_media_playback";
    public static final int NOTIFICATION_ID = 1091;

    public static final String ACTION_UPDATE_MEDIA = "${pkgName}.ACTION_UPDATE_MEDIA";
    public static final String ACTION_UPDATE_POSITION = "${pkgName}.ACTION_UPDATE_POSITION";
    public static final String ACTION_CLEAR_MEDIA = "${pkgName}.ACTION_CLEAR_MEDIA";

    public static final String ACTION_FAVORITE = "${pkgName}.MEDIA_FAVORITE";
    public static final String ACTION_PREV = "${pkgName}.MEDIA_PREV";
    public static final String ACTION_PLAY_PAUSE = "${pkgName}.MEDIA_PLAY_PAUSE";
    public static final String ACTION_NEXT = "${pkgName}.MEDIA_NEXT";
    public static final String ACTION_STOP = "${pkgName}.MEDIA_STOP";

    public static volatile boolean isServiceForeground = false;
    private static volatile String pendingArtworkBase64 = null;
    private static final AtomicLong artworkSeq = new AtomicLong(0L);
    private static final ConcurrentHashMap<Long, String> artworkQueue = new ConcurrentHashMap<>();

    public static long enqueuePendingArtwork(String artworkBase64) {
        pendingArtworkBase64 = artworkBase64;
        if (artworkBase64 == null || artworkBase64.isEmpty()) {
            return -1L;
        }
        long id = artworkSeq.incrementAndGet();
        if (artworkQueue.size() > 8) {
            artworkQueue.clear();
        }
        artworkQueue.put(id, artworkBase64);
        return id;
    }

    public static void setPendingArtwork(String artworkBase64) {
        pendingArtworkBase64 = artworkBase64;
    }

    private MediaSession mediaSession;
    private NotificationManager notificationManager;
    private PowerManager.WakeLock playbackWakeLock;
    private Bitmap defaultCoverBitmap;
    private Bitmap currentArtBitmap;
    private String lastArtDataUrl = null;

    private String currentTitle = "NEXUS #1";
    private String currentArtist = "<unknown>";
    private String currentAlbum = "NEXUS #1";
    private boolean currentPlaying = false;
    private boolean currentFavorite = false;
    private long currentDurationMs = 0L;
    private long currentPositionMs = 0L;
    private float currentRate = 1.0f;

    @Override
    public void onCreate() {
        super.onCreate();
        notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                playbackWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "NEXUS1:MediaPlaybackWakeLock");
                playbackWakeLock.setReferenceCounted(false);
            }
        } catch (Throwable ignored) {}
        createChannel();
        loadDefaultCover();

        mediaSession = new MediaSession(this, "NEXUS1MediaSession");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                MediaNotificationPlugin.emitMediaAction("play", -1L);
            }

            @Override
            public void onPause() {
                MediaNotificationPlugin.emitMediaAction("pause", -1L);
            }

            @Override
            public void onSkipToPrevious() {
                MediaNotificationPlugin.emitMediaAction("previous", -1L);
            }

            @Override
            public void onSkipToNext() {
                MediaNotificationPlugin.emitMediaAction("next", -1L);
            }

            @Override
            public void onSeekTo(long pos) {
                currentPositionMs = Math.max(0L, pos);
                updatePlaybackStateOnly();
                MediaNotificationPlugin.emitMediaAction("seekto", currentPositionMs);
            }

            @Override
            public void onStop() {
                handleStopCompletely();
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                if ("favorite".equals(action)) {
                    MediaNotificationPlugin.emitMediaAction("favorite", -1L);
                } else if ("stop".equals(action)) {
                    handleStopCompletely();
                }
            }
        });
        mediaSession.setActive(true);
    }

    private void createChannel() {
        if (notificationManager == null) return;
        NotificationChannel ch = new NotificationChannel(
            CHANNEL_ID,
            "Media Playback Controls",
            NotificationManager.IMPORTANCE_LOW
        );
        ch.setDescription("Lockscreen and notification player controls for NEXUS #1");
        ch.setShowBadge(false);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        notificationManager.createNotificationChannel(ch);
    }

    private void loadDefaultCover() {
        try {
            Bitmap raw = BitmapFactory.decodeResource(getResources(), R.drawable.batman_cover);
            if (raw != null) {
                defaultCoverBitmap = cropSquareBitmap(raw, 512);
                if (raw != defaultCoverBitmap && !raw.isRecycled()) {
                    raw.recycle();
                }
            }
        } catch (Throwable ignored) {}
    }

    private Bitmap cropSquareBitmap(Bitmap src, int targetSize) {
        if (src == null) return null;
        int w = src.getWidth();
        int h = src.getHeight();
        int sq = Math.min(w, h);
        int x = Math.max(0, (w - sq) / 2);
        int y = Math.max(0, (h - sq) / 2);
        Bitmap cropped = Bitmap.createBitmap(src, x, y, sq, sq);
        if (sq == targetSize) return cropped;
        Bitmap scaled = Bitmap.createScaledBitmap(cropped, targetSize, targetSize, true);
        if (scaled != cropped && !cropped.isRecycled()) {
            cropped.recycle();
        }
        return scaled;
    }

    private Bitmap decodeArtwork(String base64OrDataUrl) {
        if (base64OrDataUrl == null || base64OrDataUrl.isEmpty()) {
            lastArtDataUrl = null;
            return defaultCoverBitmap;
        }
        if (Objects.equals(lastArtDataUrl, base64OrDataUrl) && currentArtBitmap != null && !currentArtBitmap.isRecycled()) {
            return currentArtBitmap;
        }
        try {
            String clean = base64OrDataUrl;
            int commaIdx = clean.indexOf(',');
            if (clean.startsWith("data:") && commaIdx > 0) {
                clean = clean.substring(commaIdx + 1);
            }
            byte[] bytes = Base64.decode(clean.trim(), Base64.DEFAULT);
            Bitmap decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (decoded != null) {
                Bitmap sq = cropSquareBitmap(decoded, 512);
                if (sq != decoded && !decoded.isRecycled()) decoded.recycle();
                lastArtDataUrl = base64OrDataUrl;
                return sq;
            }
        } catch (Throwable ignored) {}
        return defaultCoverBitmap;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            return START_NOT_STICKY;
        }
        String act = intent.getAction();
        if (ACTION_FAVORITE.equals(act)) {
            MediaNotificationPlugin.emitMediaAction("favorite", -1L);
            return START_NOT_STICKY;
        }
        if (ACTION_PREV.equals(act)) {
            MediaNotificationPlugin.emitMediaAction("previous", -1L);
            return START_NOT_STICKY;
        }
        if (ACTION_PLAY_PAUSE.equals(act)) {
            MediaNotificationPlugin.emitMediaAction(currentPlaying ? "pause" : "play", -1L);
            return START_NOT_STICKY;
        }
        if (ACTION_NEXT.equals(act)) {
            MediaNotificationPlugin.emitMediaAction("next", -1L);
            return START_NOT_STICKY;
        }
        if (ACTION_STOP.equals(act)) {
            handleStopCompletely();
            return START_NOT_STICKY;
        }
        if (ACTION_CLEAR_MEDIA.equals(act)) {
            stopServiceAndNotification();
            return START_NOT_STICKY;
        }
        if (ACTION_UPDATE_POSITION.equals(act)) {
            boolean nextPlaying = intent.getBooleanExtra("isPlaying", currentPlaying);
            currentDurationMs = Math.max(0L, intent.getLongExtra("durationMs", currentDurationMs));
            currentPositionMs = Math.max(0L, intent.getLongExtra("positionMs", currentPositionMs));
            currentRate = intent.getFloatExtra("playbackRate", currentRate);
            boolean stateChanged = nextPlaying != currentPlaying;
            currentPlaying = nextPlaying;
            updateWakeLock(currentPlaying);
            updateMetadataOnly();
            updatePlaybackStateOnly();
            if (stateChanged || (currentPlaying && !isServiceForeground)) {
                postForegroundNotification();
            }
            return START_NOT_STICKY;
        }
        if (ACTION_UPDATE_MEDIA.equals(act)) {
            currentTitle = intent.getStringExtra("title");
            if (currentTitle == null || currentTitle.isEmpty()) currentTitle = "NEXUS #1";
            currentArtist = intent.getStringExtra("artist");
            if (currentArtist == null || currentArtist.isEmpty()) currentArtist = "<unknown>";
            currentAlbum = intent.getStringExtra("album");
            if (currentAlbum == null || currentAlbum.isEmpty()) currentAlbum = "NEXUS #1";
            currentPlaying = intent.getBooleanExtra("isPlaying", false);
            currentFavorite = intent.getBooleanExtra("isFavorite", false);
            currentDurationMs = Math.max(0L, intent.getLongExtra("durationMs", 0L));
            currentPositionMs = Math.max(0L, intent.getLongExtra("positionMs", 0L));
            currentRate = intent.getFloatExtra("playbackRate", 1.0f);

            long artToken = intent.getLongExtra("artToken", -1L);
            String art = artToken > 0L ? artworkQueue.remove(artToken) : null;
            if (art == null && intent.getBooleanExtra("hasPendingArt", false)) {
                art = pendingArtworkBase64;
            }
            if (art == null && intent.hasExtra("artworkBase64")) {
                art = intent.getStringExtra("artworkBase64");
            }
            currentArtBitmap = decodeArtwork(art);
            if (currentArtBitmap == null) currentArtBitmap = defaultCoverBitmap;

            if (mediaSession != null && !mediaSession.isActive()) {
                mediaSession.setActive(true);
            }
            updateWakeLock(currentPlaying);
            updateMetadataOnly();
            updatePlaybackStateOnly();
            postForegroundNotification();
            return START_NOT_STICKY;
        }
        return START_NOT_STICKY;
    }

    private void updateWakeLock(boolean active) {
        try {
            if (playbackWakeLock == null) return;
            if (active) {
                if (!playbackWakeLock.isHeld()) {
                    playbackWakeLock.acquire();
                }
            } else {
                if (playbackWakeLock.isHeld()) {
                    playbackWakeLock.release();
                }
            }
        } catch (Throwable ignored) {}
    }

    private void handleStopCompletely() {
        MediaNotificationPlugin.emitMediaAction("stop", -1L);
        stopServiceAndNotification();
    }

    private void stopServiceAndNotification() {
        currentPlaying = false;
        isServiceForeground = false;
        updateWakeLock(false);
        try {
            if (mediaSession != null) {
                PlaybackState stopped = new PlaybackState.Builder()
                    .setState(PlaybackState.STATE_STOPPED, 0L, 0f, SystemClock.elapsedRealtime())
                    .setActions(0L)
                    .build();
                mediaSession.setPlaybackState(stopped);
                mediaSession.setActive(false);
            }
        } catch (Throwable ignored) {}
        try {
            stopForeground(Service.STOP_FOREGROUND_REMOVE);
        } catch (Throwable ignored) {}
        try {
            if (notificationManager != null) {
                notificationManager.cancel(NOTIFICATION_ID);
            }
        } catch (Throwable ignored) {}
        stopSelf();
    }

    private void updateMetadataOnly() {
        if (mediaSession == null) return;
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, currentAlbum)
            .putLong(MediaMetadata.METADATA_KEY_DURATION, currentDurationMs);
        Bitmap art = currentArtBitmap != null ? currentArtBitmap : defaultCoverBitmap;
        if (art != null && !art.isRecycled()) {
            meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, art);
        }
        mediaSession.setMetadata(meta.build());
    }

    private void updatePlaybackStateOnly() {
        if (mediaSession == null) return;
        long actions = PlaybackState.ACTION_PLAY
            | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SKIP_TO_PREVIOUS
            | PlaybackState.ACTION_SKIP_TO_NEXT
            | PlaybackState.ACTION_SEEK_TO
            | PlaybackState.ACTION_STOP;
        int state = currentPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        float speed = currentPlaying ? Math.max(0.25f, currentRate) : 0f;

        PlaybackState.Builder pb = new PlaybackState.Builder()
            .setActions(actions)
            .setState(state, currentPositionMs, speed, SystemClock.elapsedRealtime());

        pb.addCustomAction(
            new PlaybackState.CustomAction.Builder(
                "favorite",
                currentFavorite ? "Unfavorite" : "Favorite",
                currentFavorite ? R.drawable.ic_media_heart_filled : R.drawable.ic_media_heart_outline
            ).build()
        );
        pb.addCustomAction(
            new PlaybackState.CustomAction.Builder(
                "stop",
                "Stop",
                R.drawable.ic_media_stop
            ).build()
        );
        mediaSession.setPlaybackState(pb.build());
    }

    private PendingIntent makeActionPendingIntent(String action, int reqCode) {
        Intent i = new Intent(this, MediaNotificationService.class);
        i.setAction(action);
        return PendingIntent.getService(
            this,
            reqCode,
            i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private PendingIntent makeLaunchPendingIntent() {
        Intent launch = new Intent(this, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(
            this,
            2001,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void postForegroundNotification() {
        if (mediaSession == null) return;
        Bitmap art = currentArtBitmap != null ? currentArtBitmap : defaultCoverBitmap;

        Notification.Action favAction = new Notification.Action.Builder(
            Icon.createWithResource(this, currentFavorite ? R.drawable.ic_media_heart_filled : R.drawable.ic_media_heart_outline),
            currentFavorite ? "Unfavorite" : "Favorite",
            makeActionPendingIntent(ACTION_FAVORITE, 101)
        ).build();

        Notification.Action prevAction = new Notification.Action.Builder(
            Icon.createWithResource(this, R.drawable.ic_media_prev),
            "Previous",
            makeActionPendingIntent(ACTION_PREV, 102)
        ).build();

        Notification.Action playPauseAction = new Notification.Action.Builder(
            Icon.createWithResource(this, currentPlaying ? R.drawable.ic_media_pause : R.drawable.ic_media_play),
            currentPlaying ? "Pause" : "Play",
            makeActionPendingIntent(ACTION_PLAY_PAUSE, 103)
        ).build();

        Notification.Action nextAction = new Notification.Action.Builder(
            Icon.createWithResource(this, R.drawable.ic_media_next),
            "Next",
            makeActionPendingIntent(ACTION_NEXT, 104)
        ).build();

        Notification.Action stopAction = new Notification.Action.Builder(
            Icon.createWithResource(this, R.drawable.ic_media_stop),
            "Stop",
            makeActionPendingIntent(ACTION_STOP, 105)
        ).build();

        Notification.Builder builder = new Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_nexus_notif)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setSubText(currentAlbum)
            .setContentIntent(makeLaunchPendingIntent())
            .setDeleteIntent(makeActionPendingIntent(ACTION_CLEAR_MEDIA, 106))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setOngoing(currentPlaying)
            .addAction(favAction)
            .addAction(prevAction)
            .addAction(playPauseAction)
            .addAction(nextAction)
            .addAction(stopAction)
            .setStyle(
                new Notification.MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(1, 2, 3)
            );

        if (art != null && !art.isRecycled()) {
            builder.setLargeIcon(art);
        }

        Notification notif = builder.build();
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(
                    NOTIFICATION_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                );
            } else {
                startForeground(NOTIFICATION_ID, notif);
            }
            isServiceForeground = true;
        } catch (Throwable ignored) {
            try {
                if (notificationManager != null) {
                    notificationManager.notify(NOTIFICATION_ID, notif);
                }
            } catch (Throwable ignored2) {}
        }
    }

    @Override
    public void onDestroy() {
        isServiceForeground = false;
        updateWakeLock(false);
        try {
            if (mediaSession != null) {
                mediaSession.setActive(false);
                mediaSession.release();
            }
        } catch (Throwable ignored) {}
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
`;

  const pluginJava = `package ${pkgName};

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.ContentObserver;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.audiofx.AudioEffect;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "MediaNotification")
public class MediaNotificationPlugin extends Plugin {
    private static WeakReference<MediaNotificationPlugin> activeInstance = new WeakReference<>(null);

    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private boolean askedNotifPerm = false;
    private int currentFocusLevel = 1;
    private ContentObserver volumeObserver;

    public static void noteUserInteraction() {
        // Keep method signature for MainActivity compatibility; do not interrupt background playback.
    }

    public static void emitMediaAction(String action, long positionMs) {
        MediaNotificationPlugin instance = activeInstance.get();
        if (instance == null) return;
        JSObject obj = new JSObject();
        obj.put("action", action);
        if (positionMs >= 0L) {
            obj.put("positionMs", positionMs);
        }
        try {
            instance.notifyListeners("mediaAction", obj);
        } catch (Throwable ignored) {}
    }

    private void clearKeepScreenOnRecursive(View v) {
        if (v == null) return;
        try {
            if (v.getKeepScreenOn()) {
                v.setKeepScreenOn(false);
            }
            if (v instanceof ViewGroup) {
                ViewGroup vg = (ViewGroup) v;
                for (int i = 0; i < vg.getChildCount(); i++) {
                    clearKeepScreenOnRecursive(vg.getChildAt(i));
                }
            }
        } catch (Throwable ignored) {}
    }

    private void enforceNaturalScreenTimeoutOnViews() {
        if (getActivity() == null) return;
        getActivity().runOnUiThread(() -> {
            try {
                getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                clearKeepScreenOnRecursive(getActivity().getWindow().getDecorView());
            } catch (Throwable ignored) {}
        });
    }

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
        audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        volumeObserver = new ContentObserver(new Handler(Looper.getMainLooper())) {
            @Override
            public void onChange(boolean selfChange) {
                super.onChange(selfChange);
                notifySystemVolume();
            }
        };
        try {
            getContext().getContentResolver().registerContentObserver(
                Settings.System.CONTENT_URI,
                true,
                volumeObserver
            );
        } catch (Throwable ignored) {}
    }

    @Override
    protected void handleOnDestroy() {
        activeInstance = new WeakReference<>(null);
        if (volumeObserver != null) {
            try {
                getContext().getContentResolver().unregisterContentObserver(volumeObserver);
            } catch (Throwable ignored) {}
        }
        abandonAudioFocus();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void noteUserInteraction(PluginCall call) {
        noteUserInteraction();
        call.resolve();
    }

    private void ensureNotificationPermissionIfNeeded() {
        if (askedNotifPerm || Build.VERSION.SDK_INT < 33) return;
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) {
            askedNotifPerm = true;
            if (getActivity() != null) {
                ActivityCompat.requestPermissions(
                    getActivity(),
                    new String[] { Manifest.permission.POST_NOTIFICATIONS },
                    9011
                );
            }
        }
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        ensureNotificationPermissionIfNeeded();
        JSObject res = new JSObject();
        boolean granted = Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(
            getContext(),
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED;
        res.put("granted", granted);
        call.resolve(res);
    }

    @PluginMethod
    public void updateMedia(PluginCall call) {
        Context ctx = getContext();
        boolean playing = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
        enforceNaturalScreenTimeoutOnViews();
        if (playing) {
            ensureNotificationPermissionIfNeeded();
        }
        Intent i = new Intent(ctx, MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_UPDATE_MEDIA);
        i.putExtra("title", call.getString("title", "NEXUS #1"));
        i.putExtra("artist", call.getString("artist", "<unknown>"));
        i.putExtra("album", call.getString("album", "NEXUS #1"));
        i.putExtra("isPlaying", playing);
        i.putExtra("isFavorite", Boolean.TRUE.equals(call.getBoolean("isFavorite", false)));
        Number dur = call.getDouble("durationMs", 0.0);
        Number pos = call.getDouble("positionMs", 0.0);
        Number rate = call.getDouble("playbackRate", 1.0);
        i.putExtra("durationMs", dur != null ? dur.longValue() : 0L);
        i.putExtra("positionMs", pos != null ? pos.longValue() : 0L);
        i.putExtra("playbackRate", rate != null ? rate.floatValue() : 1.0f);
        String art = call.getString("artworkBase64", null);
        long artToken = MediaNotificationService.enqueuePendingArtwork(art);
        i.putExtra("artToken", artToken);
        i.putExtra("hasPendingArt", art != null && !art.isEmpty());
        try {
            if (MediaNotificationService.isServiceForeground) {
                ctx.startService(i);
            } else {
                ContextCompat.startForegroundService(ctx, i);
            }
        } catch (Throwable t) {
            try {
                ctx.startService(i);
            } catch (Throwable ignored) {}
        }
        call.resolve();
    }

    @PluginMethod
    public void updatePosition(PluginCall call) {
        Context ctx = getContext();
        boolean playing = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
        Intent i = new Intent(ctx, MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_UPDATE_POSITION);
        i.putExtra("isPlaying", playing);
        Number dur = call.getDouble("durationMs", 0.0);
        Number pos = call.getDouble("positionMs", 0.0);
        Number rate = call.getDouble("playbackRate", 1.0);
        i.putExtra("durationMs", dur != null ? dur.longValue() : 0L);
        i.putExtra("positionMs", pos != null ? pos.longValue() : 0L);
        i.putExtra("playbackRate", rate != null ? rate.floatValue() : 1.0f);
        try {
            ctx.startService(i);
        } catch (Throwable ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void clearMedia(PluginCall call) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_CLEAR_MEDIA);
        try {
            ctx.startService(i);
        } catch (Throwable ignored) {}
        abandonAudioFocus();
        call.resolve();
    }

    @PluginMethod
    public void configureMediaController(PluginCall call) {
        boolean preferHw = Boolean.TRUE.equals(call.getBoolean("preferHardwareDecoder", true));
        String mode = call.getString("decoderMode", preferHw ? "HW" : "SW");
        JSArray decoders4K = new JSArray();
        try {
            MediaCodecList list = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
            for (MediaCodecInfo info : list.getCodecInfos()) {
                if (info.isEncoder()) continue;
                String name = info.getName();
                if (name.toLowerCase().contains("hevc") || name.toLowerCase().contains("h265")) {
                    decoders4K.put(name);
                }
            }
        } catch (Throwable ignored) {}
        JSObject res = new JSObject();
        res.put("controllerConfigured", true);
        res.put("preferHardwareDecoder", preferHw);
        res.put("decoderMode", mode);
        res.put("supports4kHardwareDecoding", decoders4K.length() > 0);
        res.put("preferred4kDecoder", decoders4K.length() > 0 ? decoders4K.optString(0, "") : "");
        res.put("decoders4K", decoders4K);
        call.resolve(res);
    }

    @PluginMethod
    public void setAudioFocusConfig(PluginCall call) {
        currentFocusLevel = call.getInt("level", 1);
        abandonAudioFocus();
        call.resolve();
    }

    private void requestAudioFocus() {
        // Intentionally disabled: Chromium WebView audio manages media focus directly
        // without competing MediaNotificationPlugin AudioFocus loss pauses.
        abandonAudioFocus();
    }

    private void abandonAudioFocus() {
        if (audioManager != null && focusRequest != null) {
            try {
                audioManager.abandonAudioFocusRequest(focusRequest);
            } catch (Throwable ignored) {}
            focusRequest = null;
        }
    }

    private void notifySystemVolume() {
        if (audioManager == null) return;
        int cur = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
        int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        boolean muted = cur == 0 || audioManager.isStreamMute(AudioManager.STREAM_MUSIC);
        JSObject obj = new JSObject();
        obj.put("isMuted", muted);
        obj.put("ratio", (double) cur / (double) max);
        try {
            notifyListeners("systemVolume", obj);
        } catch (Throwable ignored) {}
    }

    @PluginMethod
    public void getSystemVolume(PluginCall call) {
        if (audioManager == null) {
            JSObject obj = new JSObject();
            obj.put("isMuted", false);
            obj.put("ratio", 1.0);
            call.resolve(obj);
            return;
        }
        int cur = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
        int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        boolean muted = cur == 0 || audioManager.isStreamMute(AudioManager.STREAM_MUSIC);
        JSObject obj = new JSObject();
        obj.put("isMuted", muted);
        obj.put("ratio", (double) cur / (double) max);
        call.resolve(obj);
    }

    @PluginMethod
    public void openSystemEqualizer(PluginCall call) {
        JSObject res = new JSObject();
        try {
            Intent intent = new Intent(AudioEffect.ACTION_DISPLAY_AUDIO_EFFECT_CONTROL_PANEL);
            intent.putExtra(AudioEffect.EXTRA_PACKAGE_NAME, getContext().getPackageName());
            intent.putExtra(AudioEffect.EXTRA_CONTENT_TYPE, AudioEffect.CONTENT_TYPE_MUSIC);
            if (getActivity() != null) {
                getActivity().startActivityForResult(intent, 9012);
                res.put("opened", true);
            } else {
                res.put("opened", false);
            }
        } catch (ActivityNotFoundException | SecurityException e) {
            res.put("opened", false);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void setFloatingOverlay(PluginCall call) {
        JSObject res = new JSObject();
        res.put("enabled", Boolean.TRUE.equals(call.getBoolean("enabled", false)));
        call.resolve(res);
    }
}
`;

  const internalStorageJava = `package ${pkgName};

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.MimeTypeMap;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@CapacitorPlugin(
    name = "InternalStorage",
    permissions = {
        @Permission(alias = "audio", strings = { Manifest.permission.READ_MEDIA_AUDIO }),
        @Permission(alias = "video", strings = { Manifest.permission.READ_MEDIA_VIDEO }),
        @Permission(alias = "images", strings = { Manifest.permission.READ_MEDIA_IMAGES }),
        @Permission(
            alias = "legacy",
            strings = {
                Manifest.permission.READ_EXTERNAL_STORAGE,
                Manifest.permission.WRITE_EXTERNAL_STORAGE
            }
        )
    }
)
public class InternalStoragePlugin extends Plugin {
    private static final ExecutorService SCAN_EXEC = Executors.newSingleThreadExecutor();
    private static final ExecutorService META_EXEC = Executors.newFixedThreadPool(2);
    private static final ExecutorService HTTP_EXEC = Executors.newCachedThreadPool();
    private static final Map<String, File> WRITE_SESSIONS = new HashMap<>();
    private static final String LOOPBACK_TOKEN = UUID.randomUUID().toString();
    private static final Pattern RANGE_PATTERN = Pattern.compile("bytes=(\\\\d*)-(\\\\d*)");
    private static ServerSocket loopbackServer = null;
    private static volatile int loopbackPort = -1;
    private static volatile Intent pendingExternalIntent = null;
    private static volatile boolean pendingOpenAllFilesOnResult = false;

    public static synchronized void queueIncomingIntent(Intent intent) {
        if (intent == null) return;
        String act = intent.getAction();
        if (Intent.ACTION_VIEW.equals(act) || Intent.ACTION_SEND.equals(act)) {
            pendingExternalIntent = new Intent(intent);
        }
    }

    private static final Set<String> AUDIO_EXTS = new HashSet<>(Arrays.asList(
        "mp3", "m4a", "aac", "wav", "flac", "ogg", "opus", "wma", "alac", "aiff", "aif",
        "amr", "mid", "midi", "mka", "3ga", "caf", "mp2", "ac3", "eac3", "dts", "weba"
    ));
    private static final Set<String> VIDEO_EXTS = new HashSet<>(Arrays.asList(
        "mp4", "mkv", "webm", "mov", "avi", "m4v", "ts", "m2ts", "mts", "flv", "wmv",
        "3gp", "mpg", "mpeg", "vob", "ogv", "rmvb", "divx", "xvid", "hevc"
    ));
    private static final Set<String> PDF_EXTS = new HashSet<>(Arrays.asList("pdf"));
    private static final Set<String> IMAGE_EXTS = new HashSet<>(Arrays.asList(
        "jpg", "jpeg", "png", "webp", "gif", "bmp"
    ));
    private static final Set<String> SUB_EXTS = new HashSet<>(Arrays.asList(
        "srt", "vtt", "ass", "ssa"
    ));

    private boolean hasBasicAudioPermission() {
        if (Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager()) {
            return true;
        }
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 33) {
            return ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_MEDIA_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
        }
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_EXTERNAL_STORAGE)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasVideoPermission() {
        if (Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager()) {
            return true;
        }
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 33) {
            return ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_MEDIA_VIDEO)
                == PackageManager.PERMISSION_GRANTED;
        }
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.READ_EXTERNAL_STORAGE)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasAllFilesPermission() {
        if (Build.VERSION.SDK_INT >= 30) {
            return Environment.isExternalStorageManager();
        }
        Context ctx = getContext();
        return hasBasicAudioPermission()
            && ContextCompat.checkSelfPermission(ctx, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                == PackageManager.PERMISSION_GRANTED;
    }

    private void launchAllFilesSettings() {
        if (Build.VERSION.SDK_INT < 30 || getActivity() == null) return;
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
            i.setData(Uri.parse("package:" + getContext().getPackageName()));
            getActivity().startActivity(i);
        } catch (Throwable t) {
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
            } catch (Throwable ignored) {}
        }
    }

    private JSObject buildPermissionStatus() {
        JSObject res = new JSObject();
        res.put("granted", hasBasicAudioPermission());
        res.put("videoGranted", hasVideoPermission());
        res.put("allFilesGranted", hasAllFilesPermission());
        res.put("overlayGranted", Settings.canDrawOverlays(getContext()));
        res.put("sdkInt", Build.VERSION.SDK_INT);
        return res;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void requestManageAllFilesAccess(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
            launchAllFilesSettings();
        } else if (!hasBasicAudioPermission()) {
            pendingOpenAllFilesOnResult = true;
            if (Build.VERSION.SDK_INT >= 33) {
                requestPermissionForAliases(new String[] { "audio", "images", "video" }, call, "onStoragePermsResult");
            } else {
                requestPermissionForAlias("legacy", call, "onStoragePermsResult");
            }
            return;
        }
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void requestVideoPermissions(PluginCall call) {
        boolean openAllFiles = Boolean.TRUE.equals(call.getBoolean("openAllFilesSettings", false));
        pendingOpenAllFilesOnResult = openAllFiles;
        if (!hasVideoPermission() || !hasBasicAudioPermission()) {
            if (Build.VERSION.SDK_INT >= 33) {
                requestPermissionForAliases(new String[] { "audio", "images", "video" }, call, "onStoragePermsResult");
            } else {
                requestPermissionForAlias("legacy", call, "onStoragePermsResult");
            }
            return;
        }
        if (openAllFiles && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
            launchAllFilesSettings();
        }
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void requestAllStoragePermissions(PluginCall call) {
        boolean openAllFiles = Boolean.TRUE.equals(call.getBoolean("openAllFilesSettings", true));
        boolean includeVideos = Boolean.TRUE.equals(call.getBoolean("includeVideos", false));
        pendingOpenAllFilesOnResult = openAllFiles;
        if (!hasBasicAudioPermission() || (includeVideos && !hasVideoPermission())) {
            if (Build.VERSION.SDK_INT >= 33) {
                String[] aliases = includeVideos
                    ? new String[] { "audio", "images", "video" }
                    : new String[] { "audio", "images" };
                requestPermissionForAliases(aliases, call, "onStoragePermsResult");
            } else {
                requestPermissionForAlias("legacy", call, "onStoragePermsResult");
            }
            return;
        }
        if (openAllFiles && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
            launchAllFilesSettings();
        }
        call.resolve(buildPermissionStatus());
    }

    @PermissionCallback
    private void onStoragePermsResult(PluginCall call) {
        if (pendingOpenAllFilesOnResult && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager()) {
            pendingOpenAllFilesOnResult = false;
            launchAllFilesSettings();
        }
        call.resolve(buildPermissionStatus());
    }

    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        if (!Settings.canDrawOverlays(getContext())) {
            try {
                Intent i = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                getActivity().startActivity(i);
            } catch (Throwable ignored) {}
        }
        JSObject res = new JSObject();
        res.put("overlayGranted", Settings.canDrawOverlays(getContext()));
        call.resolve(res);
    }

    @PluginMethod
    public void requestHardwareAcceleration(PluginCall call) {
        if (getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                try {
                    getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                } catch (Throwable ignored) {}
            });
        }
        JSArray decoders4K = new JSArray();
        try {
            MediaCodecList list = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
            for (MediaCodecInfo info : list.getCodecInfos()) {
                if (info.isEncoder()) continue;
                String name = info.getName();
                String low = name.toLowerCase(Locale.US);
                if (low.contains("hevc") || low.contains("h265") || low.contains("av1")) {
                    decoders4K.put(name);
                }
            }
        } catch (Throwable ignored) {}
        JSObject res = new JSObject();
        res.put("requested", true);
        res.put("windowHardwareAccelerated", true);
        res.put("webViewHardwareAccelerated", true);
        res.put("layerTypeHardware", true);
        res.put("keepScreenOnApplied", false);
        res.put("supports4kHardwareDecoding", decoders4K.length() > 0);
        res.put("decoders4K", decoders4K);
        res.put("preferredDecoder", decoders4K.length() > 0 ? decoders4K.optString(0, "") : "");
        call.resolve(res);
    }

    private static String fileExt(String name) {
        int dot = name.lastIndexOf('.');
        return dot >= 0 ? name.substring(dot + 1).toLowerCase(Locale.US) : "";
    }

    private static boolean isSupportedExtension(String ext, boolean includeVideos, boolean includeAllFiles) {
        if (AUDIO_EXTS.contains(ext) || PDF_EXTS.contains(ext) || IMAGE_EXTS.contains(ext) || SUB_EXTS.contains(ext)) {
            return true;
        }
        if (VIDEO_EXTS.contains(ext)) {
            return includeVideos || includeAllFiles;
        }
        return includeAllFiles;
    }

    private static String guessMime(String name, String fallbackMime) {
        String ext = fileExt(name);
        if (!ext.isEmpty()) {
            String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
            if (m != null && !m.isEmpty()) return m;
        }
        return fallbackMime != null ? fallbackMime : "";
    }

    private static boolean shouldSkipPath(String absPath, String rootPath) {
        String rel = absPath.startsWith(rootPath) ? absPath.substring(rootPath.length()) : absPath;
        if (rel.startsWith("/")) rel = rel.substring(1);
        String[] parts = rel.split("/");
        for (int i = 0; i < parts.length; i++) {
            String p = parts[i];
            if (p.isEmpty()) continue;
            if (p.startsWith(".")) return true;
            if (i == 0 && "Android".equals(p)) return true;
        }
        return false;
    }

    private void walkDirectory(
        File dir,
        String rootPath,
        boolean includeVideos,
        boolean includeAllFiles,
        int depth,
        Set<String> visitedDirs,
        Map<String, JSObject> filesByPath,
        Set<String> foldersSet
    ) {
        if (dir == null || !dir.isDirectory() || !dir.canRead() || depth > 14 || filesByPath.size() >= 30000) return;
        String dirAbs = dir.getAbsolutePath();
        if (!dirAbs.equals(rootPath) && shouldSkipPath(dirAbs, rootPath)) return;
        try {
            String canon = dir.getCanonicalPath();
            if (!visitedDirs.add(canon)) return;
        } catch (Throwable ignored) {}

        File[] children = dir.listFiles();
        if (children == null) return;

        for (File f : children) {
            if (filesByPath.size() >= 30000) break;
            String abs = f.getAbsolutePath();
            if (shouldSkipPath(abs, rootPath)) continue;
            if (f.isDirectory()) {
                String relDir = abs.startsWith(rootPath + "/") ? abs.substring(rootPath.length() + 1) : f.getName();
                if (!relDir.isEmpty()) foldersSet.add(relDir);
                walkDirectory(f, rootPath, includeVideos, includeAllFiles, depth + 1, visitedDirs, filesByPath, foldersSet);
            } else if (f.isFile()) {
                String name = f.getName();
                String ext = fileExt(name);
                if (!isSupportedExtension(ext, includeVideos, includeAllFiles)) continue;
                String rel = abs.startsWith(rootPath + "/") ? abs.substring(rootPath.length() + 1) : name;
                int lastSlash = rel.lastIndexOf('/');
                String folderPath = lastSlash > 0 ? rel.substring(0, lastSlash) : "";
                if (!folderPath.isEmpty()) foldersSet.add(folderPath);

                JSObject item = new JSObject();
                item.put("name", name);
                item.put("relativePath", rel);
                item.put("folderPath", folderPath);
                item.put("absolutePath", abs);
                item.put("size", f.length());
                item.put("lastModified", f.lastModified());
                item.put("mimeType", guessMime(name, ""));
                if (!includeVideos && VIDEO_EXTS.contains(ext)) {
                    item.put("filesManagerOnly", true);
                }
                filesByPath.put(abs, item);
            }
        }
    }

    private void queryMediaStore(
        Uri contentUri,
        boolean isAudio,
        String rootPath,
        Map<String, JSObject> filesByPath,
        Set<String> foldersSet
    ) {
        ContentResolver cr = getContext().getContentResolver();
        String[] cols = isAudio
            ? new String[] {
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.Audio.AudioColumns.DURATION
            }
            : new String[] {
                MediaStore.MediaColumns.DATA,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_MODIFIED,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.Video.VideoColumns.DURATION,
                MediaStore.Video.VideoColumns.WIDTH,
                MediaStore.Video.VideoColumns.HEIGHT
            };
        try (Cursor c = cr.query(contentUri, cols, null, null, null)) {
            if (c == null) return;
            int idxPath = c.getColumnIndex(MediaStore.MediaColumns.DATA);
            int idxName = c.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME);
            int idxSize = c.getColumnIndex(MediaStore.MediaColumns.SIZE);
            int idxMod = c.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED);
            int idxMime = c.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE);
            int idxDur = c.getColumnIndex(isAudio ? MediaStore.Audio.AudioColumns.DURATION : MediaStore.Video.VideoColumns.DURATION);
            int idxW = isAudio ? -1 : c.getColumnIndex(MediaStore.Video.VideoColumns.WIDTH);
            int idxH = isAudio ? -1 : c.getColumnIndex(MediaStore.Video.VideoColumns.HEIGHT);

            while (c.moveToNext()) {
                String abs = idxPath >= 0 ? c.getString(idxPath) : null;
                if (abs == null || abs.isEmpty()) continue;
                File disk = new File(abs);
                if (!disk.exists() || !disk.isFile()) continue;
                if (shouldSkipPath(abs, rootPath)) continue;

                String name = disk.getName();
                if (name == null || name.isEmpty()) name = idxName >= 0 ? c.getString(idxName) : "track";
                String rel = abs.startsWith(rootPath + "/") ? abs.substring(rootPath.length() + 1) : name;
                int lastSlash = rel.lastIndexOf('/');
                String folderPath = lastSlash > 0 ? rel.substring(0, lastSlash) : "";
                if (!folderPath.isEmpty()) foldersSet.add(folderPath);

                long size = disk.length() > 0 ? disk.length() : (idxSize >= 0 ? c.getLong(idxSize) : 0L);
                long mod = disk.lastModified() > 0 ? disk.lastModified() : ((idxMod >= 0 ? c.getLong(idxMod) : 0L) * 1000L);
                String mime = guessMime(name, idxMime >= 0 ? c.getString(idxMime) : "");

                JSObject item = filesByPath.get(abs);
                if (item == null) {
                    item = new JSObject();
                    item.put("name", name);
                    item.put("relativePath", rel);
                    item.put("folderPath", folderPath);
                    item.put("absolutePath", abs);
                    item.put("size", size);
                    item.put("lastModified", mod);
                    item.put("mimeType", mime);
                    filesByPath.put(abs, item);
                }
                if (idxDur >= 0) {
                    long durMs = c.getLong(idxDur);
                    if (durMs > 0) item.put("durationSec", durMs / 1000.0);
                }
                if (!isAudio && idxW >= 0 && idxH >= 0) {
                    int vw = c.getInt(idxW);
                    int vh = c.getInt(idxH);
                    if (vw > 0 && vh > 0) {
                        item.put("videoWidth", vw);
                        item.put("videoHeight", vh);
                        item.put("is4k", Math.max(vw, vh) >= 3800 || Math.min(vw, vh) >= 2100);
                    }
                }
            }
        } catch (Throwable ignored) {}
    }

    @PluginMethod
    public void scanInternalStorage(PluginCall call) {
        final boolean includeVideos = Boolean.TRUE.equals(call.getBoolean("includeVideos", false));
        final boolean includeAllFiles = Boolean.TRUE.equals(call.getBoolean("includeAllFiles", true));
        SCAN_EXEC.execute(() -> {
            boolean permitted = hasBasicAudioPermission() || (includeVideos && hasVideoPermission());
            if (!permitted) {
                JSObject denied = new JSObject();
                denied.put("rootName", "Internal Storage");
                denied.put("permissionGranted", false);
                denied.put("allFilesGranted", hasAllFilesPermission());
                denied.put("files", new JSArray());
                denied.put("folders", new JSArray());
                call.resolve(denied);
                return;
            }
            File rootDir = Environment.getExternalStorageDirectory();
            String rootPath = rootDir != null ? rootDir.getAbsolutePath() : "/storage/emulated/0";
            Map<String, JSObject> filesByPath = new LinkedHashMap<>();
            Set<String> foldersSet = new HashSet<>();
            Set<String> visitedDirs = new HashSet<>();

            if (rootDir != null && rootDir.exists()) {
                walkDirectory(rootDir, rootPath, includeVideos, includeAllFiles, 0, visitedDirs, filesByPath, foldersSet);
            }
            queryMediaStore(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true, rootPath, filesByPath, foldersSet);
            if (includeVideos) {
                queryMediaStore(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, false, rootPath, filesByPath, foldersSet);
            }

            JSArray filesArr = new JSArray();
            for (JSObject item : filesByPath.values()) {
                filesArr.put(item);
            }
            JSArray foldersArr = new JSArray();
            for (String f : foldersSet) {
                foldersArr.put(f);
            }

            JSObject res = new JSObject();
            res.put("rootName", "Internal Storage");
            res.put("permissionGranted", true);
            res.put("allFilesGranted", hasAllFilesPermission());
            res.put("files", filesArr);
            res.put("folders", foldersArr);
            call.resolve(res);
        });
    }

    private String encodeArtworkDataUrl(byte[] embedded) {
        if (embedded == null || embedded.length == 0) return null;
        try {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(embedded, 0, embedded.length, opts);
            int maxDim = Math.max(opts.outWidth, opts.outHeight);
            if (maxDim > 640 || embedded.length > 262144) {
                opts.inJustDecodeBounds = false;
                opts.inSampleSize = maxDim > 640 ? Math.max(1, maxDim / 640) : 1;
                Bitmap bmp = BitmapFactory.decodeByteArray(embedded, 0, embedded.length, opts);
                if (bmp != null) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    bmp.compress(Bitmap.CompressFormat.JPEG, 85, out);
                    bmp.recycle();
                    return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                }
            }
            String mime = opts.outMimeType != null && opts.outMimeType.startsWith("image/") ? opts.outMimeType : "image/jpeg";
            return "data:" + mime + ";base64," + Base64.encodeToString(embedded, Base64.NO_WRAP);
        } catch (Throwable ignored) {
            return null;
        }
    }

    @PluginMethod
    public void getAudioMetadata(PluginCall call) {
        final String absPath = call.getString("absolutePath", "");
        if (absPath == null || absPath.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        META_EXEC.execute(() -> {
            MediaMetadataRetriever mmr = new MediaMetadataRetriever();
            java.io.FileInputStream fis = null;
            JSObject res = new JSObject();
            try {
                try {
                    mmr.setDataSource(absPath);
                } catch (Throwable directErr) {
                    fis = new java.io.FileInputStream(absPath);
                    mmr.setDataSource(fis.getFD());
                }
                String title = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
                String artist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
                if (artist == null || artist.trim().isEmpty()) {
                    artist = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST);
                }
                String album = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM);
                String genre = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE);
                String yearStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR);
                String durStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);

                if (title != null && !title.trim().isEmpty()) res.put("title", title.trim());
                if (artist != null && !artist.trim().isEmpty()) res.put("artist", artist.trim());
                if (album != null && !album.trim().isEmpty()) res.put("album", album.trim());
                if (genre != null && !genre.trim().isEmpty()) res.put("genre", genre.trim());
                if (yearStr != null && !yearStr.trim().isEmpty()) {
                    try {
                        String digits = yearStr.replaceAll("[^0-9]", "");
                        if (digits.length() >= 4) res.put("year", Integer.parseInt(digits.substring(0, 4)));
                    } catch (Throwable ignored) {}
                }
                if (durStr != null && !durStr.isEmpty()) {
                    try {
                        long ms = Long.parseLong(durStr.trim());
                        if (ms > 0) res.put("durationSec", ms / 1000.0);
                    } catch (Throwable ignored) {}
                }
                String artUrl = encodeArtworkDataUrl(mmr.getEmbeddedPicture());
                if (artUrl != null) res.put("artworkDataUrl", artUrl);
            } catch (Throwable ignored) {
            } finally {
                try { if (fis != null) fis.close(); } catch (Throwable ignored) {}
                try { mmr.release(); } catch (Throwable ignored) {}
            }
            call.resolve(res);
        });
    }

    @PluginMethod
    public void getVideoMetadata(PluginCall call) {
        final String absPath = call.getString("absolutePath", "");
        final boolean skipThumb = Boolean.TRUE.equals(call.getBoolean("skipThumbnail", false));
        if (absPath == null || absPath.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        META_EXEC.execute(() -> {
            MediaMetadataRetriever mmr = new MediaMetadataRetriever();
            java.io.FileInputStream fis = null;
            JSObject res = new JSObject();
            try {
                try {
                    mmr.setDataSource(absPath);
                } catch (Throwable directErr) {
                    fis = new java.io.FileInputStream(absPath);
                    mmr.setDataSource(fis.getFD());
                }
                String durStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                String wStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
                String hStr = mmr.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
                if (durStr != null) {
                    long ms = Long.parseLong(durStr.trim());
                    if (ms > 0) res.put("durationSec", ms / 1000.0);
                }
                if (wStr != null) res.put("videoWidth", Integer.parseInt(wStr.trim()));
                if (hStr != null) res.put("videoHeight", Integer.parseInt(hStr.trim()));
                if (!skipThumb) {
                    Bitmap frame = mmr.getFrameAtTime(1500000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    if (frame != null) {
                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                        frame.compress(Bitmap.CompressFormat.JPEG, 82, out);
                        frame.recycle();
                        res.put("artworkDataUrl", "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
                    }
                }
            } catch (Throwable ignored) {
            } finally {
                try { if (fis != null) fis.close(); } catch (Throwable ignored) {}
                try { mmr.release(); } catch (Throwable ignored) {}
            }
            call.resolve(res);
        });
    }

    private boolean triggerMediaScanSync(String[] paths, String[] mimes) {
        if (paths == null || paths.length == 0) return false;
        final CountDownLatch latch = new CountDownLatch(paths.length);
        final AtomicBoolean anyOk = new AtomicBoolean(false);
        try {
            MediaScannerConnection.scanFile(getContext(), paths, mimes, (path, uri) -> {
                if (uri != null) anyOk.set(true);
                latch.countDown();
            });
            latch.await(4000, TimeUnit.MILLISECONDS);
        } catch (Throwable ignored) {}
        try {
            ContentResolver cr = getContext().getContentResolver();
            cr.notifyChange(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, null);
            cr.notifyChange(MediaStore.Audio.Albums.EXTERNAL_CONTENT_URI, null);
            cr.notifyChange(MediaStore.Audio.Artists.EXTERNAL_CONTENT_URI, null);
            cr.notifyChange(MediaStore.Audio.Genres.EXTERNAL_CONTENT_URI, null);
            cr.notifyChange(Uri.parse("content://media/external/audio/albumart"), null);
            cr.notifyChange(MediaStore.Files.getContentUri("external"), null);
        } catch (Throwable ignored) {}
        return anyOk.get();
    }

    private Uri findMediaStoreUriForPath(String absPath) {
        if (absPath == null || absPath.isEmpty()) return null;
        ContentResolver cr = getContext().getContentResolver();
        Uri[] tables = new Uri[] {
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            MediaStore.Files.getContentUri("external")
        };
        for (Uri table : tables) {
            try (Cursor c = cr.query(
                table,
                new String[] { MediaStore.MediaColumns._ID },
                MediaStore.MediaColumns.DATA + "=?",
                new String[] { absPath },
                null
            )) {
                if (c != null && c.moveToFirst()) {
                    long id = c.getLong(0);
                    return Uri.withAppendedPath(table, String.valueOf(id));
                }
            } catch (Throwable ignored) {}
        }
        return null;
    }

    private void copyStreamToFile(InputStream in, File dst) throws Exception {
        try (FileOutputStream fos = new FileOutputStream(dst, false)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                fos.write(buf, 0, n);
            }
            fos.flush();
            try { fos.getFD().sync(); } catch (Throwable ignored) {}
        }
    }

    private File resolveSafeStorageTarget(String folderRel, String name) {
        File root = Environment.getExternalStorageDirectory();
        if (root == null) return null;
        try {
            String rootCanon = root.getCanonicalPath();
            File base = (folderRel == null || folderRel.trim().isEmpty()) ? root : new File(root, folderRel.trim());
            File target = (name == null || name.isEmpty()) ? base : new File(base, name);
            String targetCanon = target.getCanonicalPath();
            if (!targetCanon.equals(rootCanon) && !targetCanon.startsWith(rootCanon + File.separator)) {
                return null;
            }
            return target;
        } catch (Throwable ignored) {
            return null;
        }
    }

    @PluginMethod
    public void deleteFileAtPath(PluginCall call) {
        final String abs = call.getString("absolutePath", "");
        SCAN_EXEC.execute(() -> {
            boolean deleted = false;
            if (abs != null && !abs.isEmpty()) {
                try {
                    File f = new File(abs);
                    deleted = !f.exists() || f.delete();
                } catch (Throwable ignored) {}
                if (!deleted) {
                    try {
                        Uri uri = findMediaStoreUriForPath(abs);
                        if (uri != null) {
                            int rows = getContext().getContentResolver().delete(uri, null, null);
                            deleted = rows > 0 || !new File(abs).exists();
                        }
                    } catch (Throwable ignored) {}
                }
                if (deleted) {
                    try {
                        getContext().getContentResolver().delete(
                            MediaStore.Files.getContentUri("external"),
                            MediaStore.MediaColumns.DATA + "=?",
                            new String[] { abs }
                        );
                    } catch (Throwable ignored) {}
                    triggerMediaScanSync(new String[] { abs }, null);
                }
            }
            JSObject res = new JSObject();
            res.put("deleted", deleted);
            res.put("needsAllFilesAccess", !deleted && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void renameFileAtPath(PluginCall call) {
        final String abs = call.getString("absolutePath", "");
        final String rawNewName = call.getString("newName", "");
        final long reqMtimeMs = call.getDouble("lastModifiedMs", 0.0).longValue();
        SCAN_EXEC.execute(() -> {
            JSObject res = new JSObject();
            boolean renamed = false;
            String cleanName = rawNewName == null ? "" : rawNewName.replace("/", "").replace("\\\\", "").trim();
            if (abs != null && !abs.isEmpty() && !cleanName.isEmpty() && !".".equals(cleanName) && !"..".equals(cleanName)) {
                File src = new File(abs);
                File parent = src.getParentFile();
                if (src.exists() && parent != null) {
                    File dst = new File(parent, cleanName);
                    long mtime = reqMtimeMs > 0L ? reqMtimeMs : src.lastModified();
                    try {
                        if (dst.getAbsolutePath().equals(src.getAbsolutePath())) {
                            renamed = true;
                        } else {
                            renamed = src.renameTo(dst);
                        }
                    } catch (Throwable ignored) {}
                    if (!renamed && !src.getAbsolutePath().equals(dst.getAbsolutePath())) {
                        try (FileInputStream fis = new FileInputStream(src)) {
                            copyStreamToFile(fis, dst);
                            if (dst.exists() && dst.length() == src.length()) {
                                if (mtime > 0L) dst.setLastModified(mtime);
                                src.delete();
                                renamed = true;
                            }
                        } catch (Throwable ignored) {}
                    }
                    if (renamed) {
                        if (mtime > 0L) dst.setLastModified(mtime);
                        triggerMediaScanSync(
                            dst.getAbsolutePath().equals(src.getAbsolutePath())
                                ? new String[] { dst.getAbsolutePath() }
                                : new String[] { src.getAbsolutePath(), dst.getAbsolutePath() },
                            dst.getAbsolutePath().equals(src.getAbsolutePath())
                                ? new String[] { guessMime(dst.getName(), null) }
                                : new String[] { null, guessMime(dst.getName(), null) }
                        );
                        if (mtime > 0L) {
                            try { dst.setLastModified(mtime); } catch (Throwable ignored) {}
                            try {
                                Uri filesUri = MediaStore.Files.getContentUri("external");
                                ContentValues dv = new ContentValues();
                                dv.put(MediaStore.MediaColumns.DATE_MODIFIED, mtime / 1000L);
                                getContext().getContentResolver().update(
                                    filesUri,
                                    dv,
                                    MediaStore.MediaColumns.DATA + "=?",
                                    new String[] { dst.getAbsolutePath() }
                                );
                            } catch (Throwable ignored) {}
                        }
                        File root = Environment.getExternalStorageDirectory();
                        String rootPath = root != null ? root.getAbsolutePath() : "/storage/emulated/0";
                        String newAbs = dst.getAbsolutePath();
                        String rel = newAbs.startsWith(rootPath + "/") ? newAbs.substring(rootPath.length() + 1) : dst.getName();
                        int slash = rel.lastIndexOf('/');
                        res.put("newAbsolutePath", newAbs);
                        res.put("newRelativePath", rel);
                        res.put("newFolderPath", slash > 0 ? rel.substring(0, slash) : "");
                        res.put("lastModified", mtime > 0L ? mtime : dst.lastModified());
                    }
                }
            }
            res.put("renamed", renamed);
            res.put("needsAllFilesAccess", !renamed && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void setFileLastModified(PluginCall call) {
        final String abs = call.getString("absolutePath", "");
        final long targetMs = call.getDouble("lastModifiedMs", 0.0).longValue();
        SCAN_EXEC.execute(() -> {
            JSObject res = new JSObject();
            boolean updated = false;
            if (abs != null && !abs.isEmpty() && targetMs > 0L) {
                File dest = new File(abs);
                if (dest.exists() && dest.isFile()) {
                    try {
                        updated = dest.setLastModified(targetMs);
                    } catch (Throwable ignored) {}
                    try {
                        Uri filesUri = MediaStore.Files.getContentUri("external");
                        ContentValues dv = new ContentValues();
                        dv.put(MediaStore.MediaColumns.DATE_MODIFIED, targetMs / 1000L);
                        int rows = getContext().getContentResolver().update(
                            filesUri,
                            dv,
                            MediaStore.MediaColumns.DATA + "=?",
                            new String[] { dest.getAbsolutePath() }
                        );
                        if (rows > 0) updated = true;
                    } catch (Throwable ignored) {}
                    triggerMediaScanSync(
                        new String[] { dest.getAbsolutePath() },
                        new String[] { guessMime(dest.getName(), null) }
                    );
                    try {
                        if (dest.setLastModified(targetMs)) updated = true;
                    } catch (Throwable ignored) {}
                    try {
                        Uri filesUri = MediaStore.Files.getContentUri("external");
                        ContentValues dv = new ContentValues();
                        dv.put(MediaStore.MediaColumns.DATE_MODIFIED, targetMs / 1000L);
                        getContext().getContentResolver().update(
                            filesUri,
                            dv,
                            MediaStore.MediaColumns.DATA + "=?",
                            new String[] { dest.getAbsolutePath() }
                        );
                    } catch (Throwable ignored) {}
                    res.put("lastModified", updated ? targetMs : dest.lastModified());
                }
            }
            res.put("updated", updated);
            res.put("needsAllFilesAccess", !updated && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void moveFileAtPath(PluginCall call) {
        final String abs = call.getString("absolutePath", "");
        final String targetRel = call.getString("targetFolderRelativePath", "");
        SCAN_EXEC.execute(() -> {
            JSObject res = new JSObject();
            boolean moved = false;
            if (abs != null && !abs.isEmpty()) {
                File src = new File(abs);
                File targetDir = resolveSafeStorageTarget(targetRel, "");
                if (src.exists() && src.isFile() && targetDir != null) {
                    if (!targetDir.exists()) targetDir.mkdirs();
                    File dst = new File(targetDir, src.getName());
                    if (dst.getAbsolutePath().equals(src.getAbsolutePath())) {
                        moved = true;
                    } else if (!dst.exists()) {
                        long mtime = src.lastModified();
                        try {
                            moved = src.renameTo(dst);
                        } catch (Throwable ignored) {}
                        if (!moved) {
                            try (FileInputStream fis = new FileInputStream(src)) {
                                copyStreamToFile(fis, dst);
                                if (dst.exists() && dst.length() == src.length()) {
                                    if (mtime > 0L) dst.setLastModified(mtime);
                                    src.delete();
                                    moved = true;
                                }
                            } catch (Throwable ignored) {}
                        }
                        if (moved) {
                            if (mtime > 0L) dst.setLastModified(mtime);
                            triggerMediaScanSync(
                                new String[] { src.getAbsolutePath(), dst.getAbsolutePath() },
                                new String[] { null, guessMime(dst.getName(), null) }
                            );
                        }
                    }
                    if (moved) {
                        File root = Environment.getExternalStorageDirectory();
                        String rootPath = root != null ? root.getAbsolutePath() : "/storage/emulated/0";
                        String newAbs = dst.getAbsolutePath();
                        String rel = newAbs.startsWith(rootPath + "/") ? newAbs.substring(rootPath.length() + 1) : dst.getName();
                        int slash = rel.lastIndexOf('/');
                        res.put("newAbsolutePath", newAbs);
                        res.put("newRelativePath", rel);
                        res.put("newFolderPath", slash > 0 ? rel.substring(0, slash) : "");
                    }
                }
            }
            res.put("moved", moved);
            res.put("needsAllFilesAccess", !moved && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void createFolderAtPath(PluginCall call) {
        String parentRel = call.getString("parentRelativePath", "");
        String rawName = call.getString("folderName", "");
        String folderName = rawName == null ? "" : rawName.replace("/", "").replace("\\\\", "").trim();
        boolean created = false;
        if (!folderName.isEmpty() && !".".equals(folderName) && !"..".equals(folderName)) {
            File target = resolveSafeStorageTarget(parentRel, folderName);
            if (target != null) {
                try {
                    created = target.exists() || target.mkdirs();
                } catch (Throwable ignored) {}
            }
        }
        JSObject res = new JSObject();
        res.put("created", created);
        res.put("needsAllFilesAccess", !created && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
        call.resolve(res);
    }

    @PluginMethod
    public void saveTextFileToDownloads(PluginCall call) {
        final String rawName = call.getString("fileName", "nexus-1-backup.json");
        final String cleanName = (rawName == null || rawName.trim().isEmpty())
            ? "nexus-1-backup.json"
            : new File(rawName.trim()).getName();
        final String content = call.getString("content", "");
        final String sessionId = call.getString("sessionId", "");
        final String mimeType = call.getString("mimeType", "application/json");
        final File chunkTmp;
        if (sessionId != null && !sessionId.isEmpty()) {
            synchronized (WRITE_SESSIONS) {
                chunkTmp = WRITE_SESSIONS.remove(sessionId);
            }
        } else {
            chunkTmp = null;
        }
        META_EXEC.execute(() -> {
            JSObject res = new JSObject();
            String lastErr = "";
            byte[] payloadBytes = null;
            try {
                if (chunkTmp != null && chunkTmp.exists()) {
                    try (FileInputStream fis = new FileInputStream(chunkTmp);
                         ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                        byte[] buf = new byte[32768];
                        int n;
                        while ((n = fis.read(buf)) > 0) bos.write(buf, 0, n);
                        payloadBytes = bos.toByteArray();
                    } finally {
                        chunkTmp.delete();
                    }
                } else if (content != null) {
                    payloadBytes = content.getBytes(StandardCharsets.UTF_8);
                }
            } catch (Throwable readErr) {
                lastErr = readErr.getMessage() != null ? readErr.getMessage() : "Failed to prepare backup data";
            }
            if (payloadBytes == null || payloadBytes.length == 0) {
                res.put("saved", false);
                res.put("error", lastErr.isEmpty() ? "Empty backup data" : lastErr);
                call.resolve(res);
                return;
            }
            if (Build.VERSION.SDK_INT >= 29) {
                String stamp = new java.text.SimpleDateFormat("HHmmss", Locale.US).format(new Date());
                int dot = cleanName.lastIndexOf('.');
                String altName = dot > 0 ? cleanName.substring(0, dot) + "-" + stamp + cleanName.substring(dot) : (cleanName + "-" + stamp);
                String[] names = new String[] { cleanName, altName };
                String[] mimes = new String[] {
                    mimeType != null && !mimeType.isEmpty() ? mimeType : "application/json",
                    "application/octet-stream",
                    "text/plain"
                };
                ContentResolver cr = getContext().getContentResolver();
                for (String candName : names) {
                    for (String candMime : mimes) {
                        try {
                            ContentValues cv = new ContentValues();
                            cv.put(MediaStore.Downloads.DISPLAY_NAME, candName);
                            cv.put(MediaStore.Downloads.MIME_TYPE, candMime);
                            cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                            Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
                            if (uri != null) {
                                try (OutputStream os = cr.openOutputStream(uri, "wt")) {
                                    if (os != null) {
                                        os.write(payloadBytes);
                                        os.flush();
                                    }
                                }
                                res.put("saved", true);
                                res.put("location", "Downloads/" + candName);
                                call.resolve(res);
                                return;
                            }
                        } catch (Throwable msErr) {
                            if (msErr.getMessage() != null) lastErr = msErr.getMessage();
                        }
                    }
                }
            }
            File[] dirCandidates = new File[] {
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOCUMENTS),
                getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            };
            for (File dir : dirCandidates) {
                if (dir == null) continue;
                try {
                    if (dir.exists() || dir.mkdirs()) {
                        File out = new File(dir, cleanName);
                        try (FileOutputStream fos = new FileOutputStream(out)) {
                            fos.write(payloadBytes);
                            fos.flush();
                        }
                        if (out.exists() && out.length() > 0) {
                            res.put("saved", true);
                            res.put("location", out.getAbsolutePath());
                            call.resolve(res);
                            return;
                        }
                    }
                } catch (Throwable dirErr) {
                    if (dirErr.getMessage() != null) lastErr = dirErr.getMessage();
                }
            }
            res.put("saved", false);
            res.put("error", lastErr.isEmpty() ? "Storage permission denied" : lastErr);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void shareTextFile(PluginCall call) {
        final String rawName = call.getString("fileName", "nexus-1-backup.json");
        final String cleanName = (rawName == null || rawName.trim().isEmpty())
            ? "nexus-1-backup.json"
            : new File(rawName.trim()).getName();
        final String content = call.getString("content", "");
        final String mimeType = call.getString("mimeType", "application/json");
        JSObject res = new JSObject();
        try {
            File dir = new File(getContext().getCacheDir(), "backups");
            if (!dir.exists()) dir.mkdirs();
            File out = new File(dir, cleanName);
            try (FileOutputStream fos = new FileOutputStream(out)) {
                fos.write((content != null ? content : "").getBytes(StandardCharsets.UTF_8));
                fos.flush();
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", out);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mimeType != null && !mimeType.isEmpty() ? mimeType : "application/json");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.putExtra(Intent.EXTRA_SUBJECT, cleanName);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            Intent chooser = Intent.createChooser(send, "Export NEXUS #1 Backup");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            res.put("shared", true);
        } catch (Throwable err) {
            res.put("shared", false);
            res.put("error", err.getMessage() != null ? err.getMessage() : "Share failed");
        }
        call.resolve(res);
    }

    @PluginMethod
    public void openVideoExternal(PluginCall call) {
        String abs = call.getString("absolutePath", "");
        JSObject res = new JSObject();
        try {
            File f = new File(abs);
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "video/*");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            res.put("opened", true);
        } catch (Throwable ignored) {
            res.put("opened", false);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void beginNativeFileWrite(PluginCall call) {
        String id = UUID.randomUUID().toString();
        try {
            File tmp = File.createTempFile("nxw_" + id, ".tmp", getContext().getCacheDir());
            synchronized (WRITE_SESSIONS) {
                WRITE_SESSIONS.put(id, tmp);
            }
            JSObject res = new JSObject();
            res.put("sessionId", id);
            call.resolve(res);
        } catch (Throwable t) {
            call.resolve(new JSObject());
        }
    }

    @PluginMethod
    public void appendNativeFileChunk(PluginCall call) {
        String id = call.getString("sessionId", "");
        String b64 = call.getString("base64Chunk", "");
        File tmp;
        synchronized (WRITE_SESSIONS) {
            tmp = WRITE_SESSIONS.get(id);
        }
        boolean ok = false;
        if (tmp != null && b64 != null) {
            try (FileOutputStream fos = new FileOutputStream(tmp, true)) {
                fos.write(Base64.decode(b64, Base64.DEFAULT));
                ok = true;
            } catch (Throwable ignored) {}
        }
        JSObject res = new JSObject();
        res.put("ok", ok);
        call.resolve(res);
    }

    @PluginMethod
    public void commitNativeFileWritePreservingDate(PluginCall call) {
        final String id = call.getString("sessionId", "");
        final String abs = call.getString("absolutePath", "");
        final long preserveMs = call.getDouble("preserveLastModifiedMs", 0.0).longValue();
        final String tagTitle = call.getString("title", null);
        final String tagArtist = call.getString("artist", null);
        final String tagAlbum = call.getString("album", null);
        final String tagGenre = call.getString("genre", null);
        final Integer tagYear = call.hasOption("year") ? call.getInt("year", 0) : null;
        final File tmp;
        synchronized (WRITE_SESSIONS) {
            tmp = WRITE_SESSIONS.remove(id);
        }
        META_EXEC.execute(() -> {
            JSObject res = new JSObject();
            boolean written = false;
            String method = "none";
            String errorMsg = "";

            if (tmp != null && tmp.exists() && tmp.length() > 0 && abs != null && !abs.isEmpty()) {
                File dest = new File(abs);
                final long preWriteMtimeMs = (dest.exists() && dest.lastModified() > 0L) ? dest.lastModified() : 0L;
                final long keepMs = (preserveMs > 0L && (preWriteMtimeMs <= 0L || preserveMs <= preWriteMtimeMs + 5000L))
                    ? preserveMs
                    : (preWriteMtimeMs > 0L ? preWriteMtimeMs : preserveMs);
                File parent = dest.getParentFile();
                if (parent != null && !parent.exists()) {
                    try { parent.mkdirs(); } catch (Throwable ignored) {}
                }

                // Method 1: Same-filesystem atomic stage + swap (works whenever direct File write is allowed)
                if (parent != null && parent.exists()) {
                    String tag = UUID.randomUUID().toString().substring(0, 8);
                    File stage = new File(parent, "." + dest.getName() + ".nxtmp_" + tag);
                    File oldBak = new File(parent, "." + dest.getName() + ".nxold_" + tag);
                    try {
                        try (FileInputStream fis = new FileInputStream(tmp)) {
                            copyStreamToFile(fis, stage);
                        }
                        if (stage.exists() && stage.length() == tmp.length()) {
                            if (keepMs > 0L) {
                                try { stage.setLastModified(keepMs); } catch (Throwable ignored) {}
                            }
                            boolean movedOld = false;
                            if (dest.exists()) {
                                movedOld = dest.renameTo(oldBak);
                            }
                            if (!dest.exists() && stage.renameTo(dest)) {
                                written = true;
                                method = "direct-swap";
                                if (movedOld && oldBak.exists()) oldBak.delete();
                            } else {
                                if (movedOld && oldBak.exists() && !dest.exists()) {
                                    oldBak.renameTo(dest);
                                }
                                try (FileInputStream fis = new FileInputStream(tmp)) {
                                    copyStreamToFile(fis, dest);
                                    if (dest.exists() && dest.length() == tmp.length()) {
                                        written = true;
                                        method = "direct-overwrite";
                                    }
                                }
                            }
                        }
                    } catch (Throwable directErr) {
                        errorMsg = directErr.getMessage() != null ? directErr.getMessage() : "Direct storage write denied";
                    } finally {
                        if (stage.exists()) stage.delete();
                        if (oldBak.exists() && dest.exists()) oldBak.delete();
                    }
                }

                // Method 2: MediaStore ContentResolver fallback when direct java.io.File write is restricted
                if (!written) {
                    Uri mediaUri = findMediaStoreUriForPath(abs);
                    if (mediaUri != null) {
                        ContentResolver cr = getContext().getContentResolver();
                        for (String mode : new String[] { "rwt", "wt" }) {
                            if (written) break;
                            try (OutputStream os = cr.openOutputStream(mediaUri, mode);
                                 FileInputStream fis = new FileInputStream(tmp)) {
                                if (os != null) {
                                    byte[] buf = new byte[65536];
                                    int n;
                                    while ((n = fis.read(buf)) > 0) {
                                        os.write(buf, 0, n);
                                    }
                                    os.flush();
                                    written = true;
                                    method = "mediastore-" + mode;
                                }
                            } catch (Throwable msErr) {
                                String cn = msErr.getClass().getSimpleName();
                                if (cn.contains("RecoverableSecurityException")) {
                                    errorMsg = "Android denied modifying this audio file without All Files Access.";
                                } else if (errorMsg.isEmpty() && msErr.getMessage() != null) {
                                    errorMsg = msErr.getMessage();
                                }
                            }
                        }
                    }
                }

                // Force Android MediaStore & album-art thumbnail cache to re-read embedded cover art and tags, THEN preserve original file date
                boolean rescanned = false;
                if (written) {
                    final long scanBumpMs = System.currentTimeMillis();
                    final ContentResolver cr = getContext().getContentResolver();
                    final Uri audioUri = findMediaStoreUriForPath(dest.getAbsolutePath());

                    // Step 1: Invalidate cached MediaStore album art thumbnail so other apps show the new cover immediately
                    if (audioUri != null) {
                        try (Cursor ac = cr.query(
                            audioUri,
                            new String[] { MediaStore.Audio.Media.ALBUM_ID },
                            null,
                            null,
                            null
                        )) {
                            if (ac != null && ac.moveToFirst()) {
                                long albumId = ac.getLong(0);
                                if (albumId > 0L) {
                                    Uri artUri = Uri.parse("content://media/external/audio/albumart/" + albumId);
                                    try { cr.delete(artUri, null, null); } catch (Throwable ignored) {}
                                    try { cr.notifyChange(artUri, null); } catch (Throwable ignored) {}
                                }
                            }
                        } catch (Throwable ignored) {}
                    }

                    // Step 2: Briefly bump mtime so MediaScannerConnection always re-parses ID3/FLAC/MP4 tags & APIC cover art
                    try { dest.setLastModified(scanBumpMs); } catch (Throwable ignored) {}
                    if (audioUri != null) {
                        try {
                            ContentValues pre = new ContentValues();
                            pre.put(MediaStore.MediaColumns.SIZE, dest.length());
                            pre.put(MediaStore.MediaColumns.DATE_MODIFIED, scanBumpMs / 1000L);
                            cr.update(audioUri, pre, null, null);
                        } catch (Throwable ignored) {}
                    }

                    rescanned = triggerMediaScanSync(
                        new String[] { dest.getAbsolutePath() },
                        new String[] { guessMime(dest.getName(), null) }
                    );

                    // Step 3: Push edited tags cleanly into MediaStore.Audio.Media (in case scanner deferred them)
                    try {
                        Uri refreshedUri = findMediaStoreUriForPath(dest.getAbsolutePath());
                        if (refreshedUri != null) {
                            ContentValues cv = new ContentValues();
                            cv.put(MediaStore.MediaColumns.SIZE, dest.length());
                            if (keepMs > 0L) {
                                cv.put(MediaStore.MediaColumns.DATE_MODIFIED, keepMs / 1000L);
                            }
                            if (tagTitle != null && !tagTitle.trim().isEmpty()) {
                                cv.put(MediaStore.Audio.Media.TITLE, tagTitle.trim());
                            }
                            if (tagArtist != null && !tagArtist.trim().isEmpty() && !"<unknown>".equals(tagArtist.trim())) {
                                cv.put(MediaStore.Audio.Media.ARTIST, tagArtist.trim());
                            }
                            if (tagAlbum != null && !tagAlbum.trim().isEmpty()) {
                                cv.put(MediaStore.Audio.Media.ALBUM, tagAlbum.trim());
                            }
                            if (tagYear != null && tagYear >= 1900 && tagYear <= 2099) {
                                cv.put(MediaStore.Audio.Media.YEAR, tagYear);
                            }
                            if (Build.VERSION.SDK_INT >= 30 && tagGenre != null && !tagGenre.trim().isEmpty()) {
                                cv.put(MediaStore.Audio.Media.GENRE, tagGenre.trim());
                            }
                            cr.update(refreshedUri, cv, null, null);
                        }
                    } catch (Throwable ignored) {}

                    // Step 4: Restore original file date on disk & MediaStore.Files
                    if (keepMs > 0L) {
                        try { dest.setLastModified(keepMs); } catch (Throwable ignored) {}
                        try {
                            Uri filesUri = MediaStore.Files.getContentUri("external");
                            ContentValues dv = new ContentValues();
                            dv.put(MediaStore.MediaColumns.DATE_MODIFIED, keepMs / 1000L);
                            dv.put(MediaStore.MediaColumns.SIZE, dest.length());
                            cr.update(
                                filesUri,
                                dv,
                                MediaStore.MediaColumns.DATA + "=?",
                                new String[] { dest.getAbsolutePath() }
                            );
                        } catch (Throwable ignored) {}
                    }

                    // Step 5: Notify albums/artists/genres/albumart observers
                    try {
                        cr.notifyChange(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, null);
                        cr.notifyChange(MediaStore.Audio.Albums.EXTERNAL_CONTENT_URI, null);
                        cr.notifyChange(MediaStore.Audio.Artists.EXTERNAL_CONTENT_URI, null);
                        cr.notifyChange(MediaStore.Audio.Genres.EXTERNAL_CONTENT_URI, null);
                        cr.notifyChange(Uri.parse("content://media/external/audio/albumart"), null);
                    } catch (Throwable ignored) {}

                    res.put("size", dest.length());
                    res.put("lastModified", keepMs > 0L ? keepMs : dest.lastModified());
                }

                res.put("mediaStoreRescanned", rescanned);
                if (tmp.exists()) tmp.delete();
            }

            boolean needsAllFiles = !written && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager();
            res.put("written", written);
            res.put("method", method);
            res.put("needsAllFilesAccess", needsAllFiles);
            if (!written && !errorMsg.isEmpty()) {
                res.put("error", errorMsg);
            }
            call.resolve(res);
        });
    }

    @PluginMethod
    public void commitNativeFileWriteToFolder(PluginCall call) {
        final String id = call.getString("sessionId", "");
        final String folderRel = call.getString("folderRelativePath", "");
        final String rawName = call.getString("fileName", "");
        final long preserveMs = call.getDouble("preserveLastModifiedMs", 0.0).longValue();
        final File tmp;
        synchronized (WRITE_SESSIONS) {
            tmp = WRITE_SESSIONS.remove(id);
        }
        META_EXEC.execute(() -> {
            JSObject res = new JSObject();
            boolean written = false;
            String cleanName = rawName == null ? "" : rawName.replace("/", "").replace("\\\\", "").trim();
            if (tmp != null && tmp.exists() && !cleanName.isEmpty() && !".".equals(cleanName) && !"..".equals(cleanName)) {
                File dest = resolveSafeStorageTarget(folderRel, cleanName);
                if (dest != null) {
                    File parent = dest.getParentFile();
                    if (parent != null && !parent.exists()) {
                        try { parent.mkdirs(); } catch (Throwable ignored) {}
                    }
                    try (FileInputStream fis = new FileInputStream(tmp)) {
                        copyStreamToFile(fis, dest);
                        if (dest.exists()) {
                            if (preserveMs > 0L) dest.setLastModified(preserveMs);
                            triggerMediaScanSync(
                                new String[] { dest.getAbsolutePath() },
                                new String[] { guessMime(dest.getName(), null) }
                            );
                            written = true;
                            File root = Environment.getExternalStorageDirectory();
                            String rootPath = root != null ? root.getAbsolutePath() : "/storage/emulated/0";
                            String newAbs = dest.getAbsolutePath();
                            String rel = newAbs.startsWith(rootPath + "/") ? newAbs.substring(rootPath.length() + 1) : dest.getName();
                            int slash = rel.lastIndexOf('/');
                            res.put("absolutePath", newAbs);
                            res.put("relativePath", rel);
                            res.put("folderPath", slash > 0 ? rel.substring(0, slash) : "");
                            res.put("size", dest.length());
                            res.put("lastModified", dest.lastModified());
                        }
                    } catch (Throwable ignored) {}
                }
                if (tmp.exists()) tmp.delete();
            }
            res.put("written", written);
            res.put("needsAllFilesAccess", !written && Build.VERSION.SDK_INT >= 30 && !Environment.isExternalStorageManager());
            call.resolve(res);
        });
    }

    @PluginMethod
    public void cancelNativeFileWrite(PluginCall call) {
        String id = call.getString("sessionId", "");
        File tmp;
        synchronized (WRITE_SESSIONS) {
            tmp = WRITE_SESSIONS.remove(id);
        }
        if (tmp != null && tmp.exists()) tmp.delete();
        call.resolve();
    }

    private static synchronized int ensureLoopbackServer() {
        if (loopbackServer != null && !loopbackServer.isClosed() && loopbackPort > 0) {
            return loopbackPort;
        }
        try {
            final ServerSocket ss = new ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"));
            loopbackServer = ss;
            loopbackPort = ss.getLocalPort();
            Thread acceptThread = new Thread(() -> {
                while (!ss.isClosed()) {
                    try {
                        Socket client = ss.accept();
                        HTTP_EXEC.execute(() -> handleLoopbackClient(client));
                    } catch (Throwable ignored) {
                        if (ss.isClosed()) break;
                    }
                }
            }, "nexus-loopback-range");
            acceptThread.setDaemon(true);
            acceptThread.start();
            return loopbackPort;
        } catch (Throwable ignored) {
            return -1;
        }
    }

    private static Map<String, String> parseQueryParams(String rawQuery) {
        Map<String, String> map = new HashMap<>();
        if (rawQuery == null || rawQuery.isEmpty()) return map;
        for (String pair : rawQuery.split("&")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            try {
                String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                map.put(k, v);
            } catch (Throwable ignored) {}
        }
        return map;
    }

    private static void sendSimpleResponse(OutputStream out, String statusLine, String extraHeaders) {
        try {
            StringBuilder sb = new StringBuilder();
            sb.append(statusLine).append("\\r\\n");
            sb.append("Access-Control-Allow-Origin: *\\r\\n");
            sb.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\\r\\n");
            sb.append("Access-Control-Allow-Headers: Range, Content-Type\\r\\n");
            sb.append("Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\\r\\n");
            if (extraHeaders != null) sb.append(extraHeaders);
            sb.append("Connection: close\\r\\n\\r\\n");
            out.write(sb.toString().getBytes(StandardCharsets.US_ASCII));
            out.flush();
        } catch (Throwable ignored) {}
    }

    private static void handleLoopbackClient(Socket sock) {
        try (Socket s = sock) {
            s.setSoTimeout(30000);
            BufferedReader br = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.US_ASCII));
            OutputStream out = s.getOutputStream();
            String reqLine = br.readLine();
            if (reqLine == null || reqLine.isEmpty()) return;

            String rangeHeader = null;
            String line;
            while ((line = br.readLine()) != null && !line.isEmpty()) {
                int colon = line.indexOf(':');
                if (colon > 0) {
                    String hdr = line.substring(0, colon).trim().toLowerCase(Locale.US);
                    if ("range".equals(hdr)) {
                        rangeHeader = line.substring(colon + 1).trim();
                    }
                }
            }

            String[] parts = reqLine.split(" ");
            String method = parts.length > 0 ? parts[0].toUpperCase(Locale.US) : "GET";
            String target = parts.length > 1 ? parts[1] : "/";

            if ("OPTIONS".equals(method)) {
                sendSimpleResponse(out, "HTTP/1.1 204 No Content", "Access-Control-Max-Age: 86400\\r\\n");
                return;
            }
            if (!"GET".equals(method) && !"HEAD".equals(method)) {
                sendSimpleResponse(out, "HTTP/1.1 405 Method Not Allowed", "Content-Length: 0\\r\\n");
                return;
            }

            int qIdx = target.indexOf('?');
            String rawQuery = qIdx >= 0 ? target.substring(qIdx + 1) : "";
            Map<String, String> params = parseQueryParams(rawQuery);
            String token = params.get("token");
            String filePath = params.get("path");

            if (!LOOPBACK_TOKEN.equals(token) || filePath == null || filePath.isEmpty()) {
                sendSimpleResponse(out, "HTTP/1.1 403 Forbidden", "Content-Length: 0\\r\\n");
                return;
            }

            File f = new File(filePath);
            if (!f.exists() || !f.isFile()) {
                sendSimpleResponse(out, "HTTP/1.1 404 Not Found", "Content-Length: 0\\r\\n");
                return;
            }

            long fileLen = f.length();
            String mime = guessMime(f.getName(), "application/octet-stream");
            if (mime == null || mime.isEmpty()) mime = "application/octet-stream";

            long start = 0L;
            long end = fileLen > 0 ? fileLen - 1 : -1L;
            boolean isPartial = false;

            if (rangeHeader != null && fileLen > 0) {
                Matcher m = RANGE_PATTERN.matcher(rangeHeader);
                if (m.find()) {
                    String sPart = m.group(1);
                    String ePart = m.group(2);
                    if ((sPart == null || sPart.isEmpty()) && ePart != null && !ePart.isEmpty()) {
                        long suffix = Long.parseLong(ePart);
                        start = Math.max(0L, fileLen - suffix);
                        end = fileLen - 1L;
                        isPartial = true;
                    } else if (sPart != null && !sPart.isEmpty()) {
                        start = Long.parseLong(sPart);
                        end = (ePart != null && !ePart.isEmpty())
                            ? Math.min(fileLen - 1L, Long.parseLong(ePart))
                            : (fileLen - 1L);
                        isPartial = true;
                    }
                }
            }

            if (fileLen > 0 && (start < 0 || start >= fileLen || end < start)) {
                sendSimpleResponse(
                    out,
                    "HTTP/1.1 416 Range Not Satisfiable",
                    "Content-Range: bytes */" + fileLen + "\\r\\nContent-Length: 0\\r\\n"
                );
                return;
            }

            long contentLen = fileLen > 0 ? (end - start + 1L) : 0L;
            StringBuilder hdr = new StringBuilder();
            hdr.append(isPartial ? "HTTP/1.1 206 Partial Content\\r\\n" : "HTTP/1.1 200 OK\\r\\n");
            hdr.append("Access-Control-Allow-Origin: *\\r\\n");
            hdr.append("Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\\r\\n");
            hdr.append("Accept-Ranges: bytes\\r\\n");
            hdr.append("Content-Type: ").append(mime).append("\\r\\n");
            hdr.append("Content-Length: ").append(contentLen).append("\\r\\n");
            if (isPartial && fileLen > 0) {
                hdr.append("Content-Range: bytes ").append(start).append("-").append(end).append("/").append(fileLen).append("\\r\\n");
            }
            hdr.append("Cache-Control: no-store\\r\\n");
            hdr.append("Connection: close\\r\\n\\r\\n");
            out.write(hdr.toString().getBytes(StandardCharsets.US_ASCII));

            if ("GET".equals(method) && contentLen > 0) {
                try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
                    raf.seek(start);
                    byte[] buf = new byte[65536];
                    long remaining = contentLen;
                    while (remaining > 0) {
                        int want = (int) Math.min(buf.length, remaining);
                        int read = raf.read(buf, 0, want);
                        if (read <= 0) break;
                        out.write(buf, 0, read);
                        remaining -= read;
                    }
                }
            }
            out.flush();
        } catch (Throwable ignored) {}
    }

    @PluginMethod
    public void getNativeStreamUrl(PluginCall call) {
        String abs = call.getString("absolutePath", "");
        if (abs == null || abs.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        File f = new File(abs);
        if (!f.exists() || !f.isFile()) {
            call.resolve(new JSObject());
            return;
        }
        int port = ensureLoopbackServer();
        if (port <= 0) {
            call.resolve(new JSObject());
            return;
        }
        try {
            String url = "http://127.0.0.1:" + port + "/media?token=" + URLEncoder.encode(LOOPBACK_TOKEN, "UTF-8")
                + "&path=" + URLEncoder.encode(f.getAbsolutePath(), "UTF-8");
            JSObject res = new JSObject();
            res.put("url", url);
            res.put("size", f.length());
            res.put("mimeType", guessMime(f.getName(), "application/octet-stream"));
            call.resolve(res);
        } catch (Throwable t) {
            call.resolve(new JSObject());
        }
    }

    @PluginMethod
    public void readFileRange(PluginCall call) {
        final String abs = call.getString("absolutePath", "");
        final long offset = Math.max(0L, call.getDouble("offset", 0.0).longValue());
        final int length = Math.max(1, Math.min(4 * 1024 * 1024, call.getInt("length", 65536)));
        if (abs == null || abs.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        META_EXEC.execute(() -> {
            JSObject res = new JSObject();
            File f = new File(abs);
            if (!f.exists() || !f.isFile()) {
                call.resolve(res);
                return;
            }
            long fileLen = f.length();
            res.put("size", fileLen);
            if (offset >= fileLen) {
                res.put("base64", "");
                res.put("bytesRead", 0);
                call.resolve(res);
                return;
            }
            int toRead = (int) Math.min((long) length, fileLen - offset);
            try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
                raf.seek(offset);
                byte[] buf = new byte[toRead];
                int totalRead = 0;
                while (totalRead < toRead) {
                    int n = raf.read(buf, totalRead, toRead - totalRead);
                    if (n <= 0) break;
                    totalRead += n;
                }
                res.put("base64", Base64.encodeToString(buf, 0, totalRead, Base64.NO_WRAP));
                res.put("bytesRead", totalRead);
            } catch (Throwable ignored) {}
            call.resolve(res);
        });
    }

    @PluginMethod
    public void consumePendingExternalFile(PluginCall call) {
        final Intent intent;
        synchronized (InternalStoragePlugin.class) {
            intent = pendingExternalIntent;
            pendingExternalIntent = null;
        }
        if (intent == null) {
            call.resolve(new JSObject());
            return;
        }
        SCAN_EXEC.execute(() -> {
            JSObject out = new JSObject();
            try {
                String act = intent.getAction();
                Uri uri = Intent.ACTION_SEND.equals(act)
                    ? intent.getParcelableExtra(Intent.EXTRA_STREAM)
                    : intent.getData();
                if (uri == null) {
                    call.resolve(out);
                    return;
                }
                String displayName = null;
                long reportedSize = 0L;
                String mime = intent.getType();
                ContentResolver cr = getContext().getContentResolver();
                if (mime == null || mime.isEmpty() || "*/*".equals(mime)) {
                    try { mime = cr.getType(uri); } catch (Throwable ignored) {}
                }

                if ("file".equalsIgnoreCase(uri.getScheme()) && uri.getPath() != null) {
                    File direct = new File(uri.getPath());
                    if (direct.exists() && direct.isFile()) {
                        JSObject fObj = new JSObject();
                        fObj.put("name", direct.getName());
                        fObj.put("type", guessMime(direct.getName(), mime));
                        fObj.put("size", direct.length());
                        fObj.put("lastModified", direct.lastModified());
                        fObj.put("absolutePath", direct.getAbsolutePath());
                        out.put("file", fObj);
                        call.resolve(out);
                        return;
                    }
                }

                String dataPath = null;
                try (Cursor c = cr.query(uri, null, null, null, null)) {
                    if (c != null && c.moveToFirst()) {
                        int nIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                        int sIdx = c.getColumnIndex(OpenableColumns.SIZE);
                        int dIdx = c.getColumnIndex("_data");
                        if (nIdx >= 0) displayName = c.getString(nIdx);
                        if (sIdx >= 0) reportedSize = c.getLong(sIdx);
                        if (dIdx >= 0) dataPath = c.getString(dIdx);
                    }
                } catch (Throwable ignored) {}

                if (dataPath != null && !dataPath.isEmpty()) {
                    File direct = new File(dataPath);
                    if (direct.exists() && direct.isFile() && direct.canRead()) {
                        JSObject fObj = new JSObject();
                        fObj.put("name", displayName != null && !displayName.isEmpty() ? displayName : direct.getName());
                        fObj.put("type", guessMime(direct.getName(), mime));
                        fObj.put("size", direct.length());
                        fObj.put("lastModified", direct.lastModified());
                        fObj.put("absolutePath", direct.getAbsolutePath());
                        out.put("file", fObj);
                        call.resolve(out);
                        return;
                    }
                }

                if (displayName == null || displayName.trim().isEmpty()) {
                    String lastSeg = uri.getLastPathSegment();
                    displayName = (lastSeg != null && !lastSeg.isEmpty()) ? lastSeg : "external_media";
                }
                displayName = displayName.replaceAll("[\\\\/:*?\\"<>|]", "_");

                File cacheRoot = new File(getContext().getCacheDir(), "nexus_ext");
                if (!cacheRoot.exists()) cacheRoot.mkdirs();
                File cached = new File(cacheRoot, System.currentTimeMillis() + "_" + displayName);
                try (InputStream is = cr.openInputStream(uri);
                     FileOutputStream fos = new FileOutputStream(cached)) {
                    if (is != null) {
                        byte[] buf = new byte[65536];
                        int n;
                        while ((n = is.read(buf)) > 0) {
                            fos.write(buf, 0, n);
                        }
                    }
                }
                if (cached.exists() && cached.length() > 0) {
                    JSObject fObj = new JSObject();
                    fObj.put("name", displayName);
                    fObj.put("type", guessMime(displayName, mime));
                    fObj.put("size", cached.length() > 0 ? cached.length() : reportedSize);
                    fObj.put("lastModified", System.currentTimeMillis());
                    fObj.put("absolutePath", cached.getAbsolutePath());
                    out.put("file", fObj);
                }
            } catch (Throwable ignored) {}
            call.resolve(out);
        });
    }

    @PluginMethod
    public void openDefaultAppSettings(PluginCall call) {
        JSObject res = new JSObject();
        boolean opened = false;
        try {
            if (Build.VERSION.SDK_INT >= 31) {
                Intent i = new Intent(
                    Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                getActivity().startActivity(i);
                opened = true;
            }
        } catch (Throwable ignored) {}
        if (!opened) {
            try {
                Intent i = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                getActivity().startActivity(i);
                opened = true;
            } catch (Throwable ignored) {}
        }
        res.put("opened", opened);
        call.resolve(res);
    }
}
`;

  fs.writeFileSync(path.join(javaPkgDir, 'MediaNotificationService.java'), serviceJava, 'utf8');
  fs.writeFileSync(path.join(javaPkgDir, 'MediaNotificationPlugin.java'), pluginJava, 'utf8');
  fs.writeFileSync(path.join(javaPkgDir, 'InternalStoragePlugin.java'), internalStorageJava, 'utf8');

  let updatedMain = mainSrc;
  if (!updatedMain.includes('import android.content.Intent;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.content.Intent;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import android.graphics.Color;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.graphics.Color;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import android.view.View;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.view.View;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import android.view.WindowManager;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import android.view.WindowManager;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import androidx.activity.OnBackPressedCallback;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import androidx.activity.OnBackPressedCallback;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import androidx.core.graphics.Insets;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import androidx.core.graphics.Insets;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import androidx.core.view.ViewCompat;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import androidx.core.view.ViewCompat;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('import androidx.core.view.WindowInsetsCompat;')) {
    updatedMain = updatedMain.replace(
      'import com.getcapacitor.BridgeActivity;',
      'import androidx.core.view.WindowInsetsCompat;\nimport com.getcapacitor.BridgeActivity;',
    );
  }
  if (!updatedMain.includes('registerPlugin(InternalStoragePlugin.class)')) {
    updatedMain = updatedMain.replace(
      'super.onCreate(savedInstanceState);',
      'registerPlugin(InternalStoragePlugin.class);\n        super.onCreate(savedInstanceState);',
    );
  }
  if (!updatedMain.includes('registerPlugin(MediaNotificationPlugin.class)')) {
    updatedMain = updatedMain.replace(
      'super.onCreate(savedInstanceState);',
      'registerPlugin(MediaNotificationPlugin.class);\n        super.onCreate(savedInstanceState);',
    );
  }
  if (!updatedMain.includes('__NEXUS_BACK_HANDLER__')) {
    const backHook = [
      'super.onCreate(savedInstanceState);',
      '        try {',
      '            View rootContent = findViewById(android.R.id.content);',
      '            if (rootContent != null) {',
      '                rootContent.setBackgroundColor(Color.parseColor("#09090b"));',
      '                ViewCompat.setOnApplyWindowInsetsListener(rootContent, (v, windowInsets) -> {',
      '                    Insets insets = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());',
      '                    v.setPadding(insets.left, insets.top, insets.right, insets.bottom);',
      '                    return WindowInsetsCompat.CONSUMED;',
      '                });',
      '                ViewCompat.requestApplyInsets(rootContent);',
      '            }',
      '        } catch (Throwable ignored) {}',
      '        InternalStoragePlugin.queueIncomingIntent(getIntent());',
      '        try { getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); } catch (Throwable ignored) {}',
      '        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {',
      '            @Override',
      '            public void handleOnBackPressed() {',
      '                if (bridge != null && bridge.getWebView() != null) {',
      '                    bridge.getWebView().evaluateJavascript("(function(){try{return window.__NEXUS_BACK_HANDLER__&&window.__NEXUS_BACK_HANDLER__()?\'1\':\'0\'}catch(e){return \'0\'}})()", value -> {',
      '                        if (!"\\"1\\"".equals(value) && !"1".equals(value)) {',
      '                            runOnUiThread(() -> moveTaskToBack(true));',
      '                        }',
      '                    });',
      '                    return;',
      '                }',
      '                moveTaskToBack(true);',
      '            }',
      '        });',
    ].join('\n');
    updatedMain = updatedMain.replace('super.onCreate(savedInstanceState);', backHook);
  }
  if (!updatedMain.includes('MediaNotificationPlugin.noteUserInteraction()')) {
    const lifeHooks = [
      '    @Override',
      '    protected void onNewIntent(Intent intent) {',
      '        super.onNewIntent(intent);',
      '        setIntent(intent);',
      '        InternalStoragePlugin.queueIncomingIntent(intent);',
      '        try {',
      '            if (bridge != null && bridge.getWebView() != null) {',
      '                bridge.getWebView().evaluateJavascript("try{window.dispatchEvent(new CustomEvent(\'nexus-external-file\'))}catch(e){}", null);',
      '            }',
      '        } catch (Throwable ignored) {}',
      '    }',
      '',
      '    @Override',
      '    public void onResume() {',
      '        super.onResume();',
      '        try {',
      '            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);',
      '            if (bridge != null && bridge.getWebView() != null) {',
      '                bridge.getWebView().setKeepScreenOn(false);',
      '            }',
      '        } catch (Throwable ignored) {}',
      '    }',
      '',
      '    @Override',
      '    public void onUserInteraction() {',
      '        super.onUserInteraction();',
      '        MediaNotificationPlugin.noteUserInteraction();',
      '    }',
      '}',
    ].join('\n');
    const lastBrace = updatedMain.lastIndexOf('}');
    if (lastBrace !== -1) {
      updatedMain = updatedMain.slice(0, lastBrace) + lifeHooks + updatedMain.slice(lastBrace + 1);
    }
  }
  if (updatedMain !== mainSrc) {
    fs.writeFileSync(mainActivityFile, updatedMain, 'utf8');
  }

  console.log(`Injected InternalStoragePlugin, MediaNotificationPlugin & MediaNotificationService in ${pkgName}.`);
}

function patchGradle() {
  if (!fs.existsSync(buildGradlePath)) return;

  const srcKeystore = path.join(__dirname, 'nexus-debug.p12');
  const destKeystore = path.join(androidDir, 'app/nexus-debug.p12');
  if (fs.existsSync(srcKeystore)) {
    fs.copyFileSync(srcKeystore, destKeystore);
  }

  let gradle = fs.readFileSync(buildGradlePath, 'utf8');
  gradle = gradle
    .replace(/versionCode\s+\d+/, 'versionCode 3')
    .replace(/versionName\s+"[^"]+"/, 'versionName "1.0.3"');

  if (fs.existsSync(destKeystore) && !gradle.includes('nexus-debug.p12')) {
    const signingBlock = `
    signingConfigs {
        debug {
            storeFile file('nexus-debug.p12')
            storeType 'PKCS12'
            storePassword 'nexusdebug'
            keyAlias 'nexusdebug'
            keyPassword 'nexusdebug'
        }
    }
    buildTypes {`;
    gradle = gradle.replace(/\n\s*buildTypes\s*\{/, signingBlock);
    gradle = gradle.replace(
      /(buildTypes\s*\{\s*[\s\S]*?release\s*\{)/,
      'buildTypes {\n        debug {\n            signingConfig signingConfigs.debug\n        }\n        release {',
    );
  }

  fs.writeFileSync(buildGradlePath, gradle, 'utf8');
  console.log('Configured versionCode 2 (v1.0.2) and deterministic debug keystore for in-place APK updates.');
}

function main() {
  if (!fs.existsSync(androidDir)) {
    throw new Error('android/ directory does not exist yet. Run npx cap add android first.');
  }
  patchManifest();
  patchDrawables();
  patchIconsAndTheme();
  patchNativeMediaPlugin();
  patchGradle();
}

main();
