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
    'android.permission.READ_EXTERNAL_STORAGE',
    'android.permission.WRITE_EXTERNAL_STORAGE',
    'android.permission.WAKE_LOCK',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    'android.permission.POST_NOTIFICATIONS',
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

  fs.writeFileSync(manifestPath, xml, 'utf8');
  console.log('Patched AndroidManifest.xml with media playback service, notifications, and storage permissions.');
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
import android.os.SystemClock;
import android.util.Base64;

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

    private MediaSession mediaSession;
    private NotificationManager notificationManager;
    private Bitmap defaultCoverBitmap;
    private Bitmap currentArtBitmap;
    private String lastArtHash = "";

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
            lastArtHash = "";
            return defaultCoverBitmap;
        }
        String hash = base64OrDataUrl.length() + ":" + base64OrDataUrl.substring(Math.max(0, base64OrDataUrl.length() - 48));
        if (hash.equals(lastArtHash) && currentArtBitmap != null && !currentArtBitmap.isRecycled()) {
            return currentArtBitmap;
        }
        try {
            String clean = base64OrDataUrl;
            int commaIdx = clean.indexOf(',');
            if (clean.startsWith("data:") && commaIdx > 0) {
                clean = clean.substring(commaIdx + 1);
            }
            byte[] bytes = Base64.decode(clean, Base64.DEFAULT);
            Bitmap decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
            if (decoded != null) {
                Bitmap sq = cropSquareBitmap(decoded, 512);
                if (sq != decoded && !decoded.isRecycled()) decoded.recycle();
                lastArtHash = hash;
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
            return START_STICKY;
        }
        if (ACTION_PREV.equals(act)) {
            MediaNotificationPlugin.emitMediaAction("previous", -1L);
            return START_STICKY;
        }
        if (ACTION_PLAY_PAUSE.equals(act)) {
            MediaNotificationPlugin.emitMediaAction(currentPlaying ? "pause" : "play", -1L);
            return START_STICKY;
        }
        if (ACTION_NEXT.equals(act)) {
            MediaNotificationPlugin.emitMediaAction("next", -1L);
            return START_STICKY;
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
            updateMetadataOnly();
            updatePlaybackStateOnly();
            if (stateChanged) {
                postForegroundNotification();
            }
            return START_STICKY;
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

            String art = intent.getStringExtra("artworkBase64");
            currentArtBitmap = decodeArtwork(art);
            if (currentArtBitmap == null) currentArtBitmap = defaultCoverBitmap;

            if (mediaSession != null && !mediaSession.isActive()) {
                mediaSession.setActive(true);
            }
            updateMetadataOnly();
            updatePlaybackStateOnly();
            postForegroundNotification();
            return START_STICKY;
        }
        return START_NOT_STICKY;
    }

    private void handleStopCompletely() {
        MediaNotificationPlugin.emitMediaAction("stop", -1L);
        stopServiceAndNotification();
    }

    private void stopServiceAndNotification() {
        currentPlaying = false;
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
            .setDeleteIntent(makeActionPendingIntent(ACTION_STOP, 106))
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
    private int currentFocusLevel = 3;
    private ContentObserver volumeObserver;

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
    public void updateMedia(PluginCall call) {
        ensureNotificationPermissionIfNeeded();
        Context ctx = getContext();
        Intent i = new Intent(ctx, MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_UPDATE_MEDIA);
        i.putExtra("title", call.getString("title", "NEXUS #1"));
        i.putExtra("artist", call.getString("artist", "<unknown>"));
        i.putExtra("album", call.getString("album", "NEXUS #1"));
        i.putExtra("isPlaying", Boolean.TRUE.equals(call.getBoolean("isPlaying", false)));
        i.putExtra("isFavorite", Boolean.TRUE.equals(call.getBoolean("isFavorite", false)));
        Number dur = call.getDouble("durationMs", 0.0);
        Number pos = call.getDouble("positionMs", 0.0);
        Number rate = call.getDouble("playbackRate", 1.0);
        i.putExtra("durationMs", dur != null ? dur.longValue() : 0L);
        i.putExtra("positionMs", pos != null ? pos.longValue() : 0L);
        i.putExtra("playbackRate", rate != null ? rate.floatValue() : 1.0f);
        String art = call.getString("artworkBase64", null);
        if (art != null) {
            i.putExtra("artworkBase64", art);
        }
        try {
            ContextCompat.startForegroundService(ctx, i);
        } catch (Throwable ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void updatePosition(PluginCall call) {
        Context ctx = getContext();
        Intent i = new Intent(ctx, MediaNotificationService.class);
        i.setAction(MediaNotificationService.ACTION_UPDATE_POSITION);
        i.putExtra("isPlaying", Boolean.TRUE.equals(call.getBoolean("isPlaying", false)));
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
        currentFocusLevel = call.getInt("level", 3);
        boolean isPlaying = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
        if (isPlaying && currentFocusLevel > 0) {
            requestAudioFocus();
        } else if (!isPlaying) {
            abandonAudioFocus();
        }
        call.resolve();
    }

    private void requestAudioFocus() {
        if (audioManager == null) return;
        try {
            abandonAudioFocus();
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
            focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attrs)
                .setWillPauseWhenDucked(false)
                .setOnAudioFocusChangeListener(focusChange -> {
                    if (focusChange == AudioManager.AUDIOFOCUS_LOSS
                        || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                        emitMediaAction("focus_pause", -1L);
                    } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
                        emitMediaAction("focus_duck", -1L);
                    } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
                        emitMediaAction("focus_unduck", -1L);
                        emitMediaAction("focus_regain", -1L);
                    }
                })
                .build();
            audioManager.requestAudioFocus(focusRequest);
        } catch (Throwable ignored) {}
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

  fs.writeFileSync(path.join(javaPkgDir, 'MediaNotificationService.java'), serviceJava, 'utf8');
  fs.writeFileSync(path.join(javaPkgDir, 'MediaNotificationPlugin.java'), pluginJava, 'utf8');

  if (!mainSrc.includes('registerPlugin(MediaNotificationPlugin.class)')) {
    const updatedMain = mainSrc.replace(
      'super.onCreate(savedInstanceState);',
      'registerPlugin(MediaNotificationPlugin.class);\n        super.onCreate(savedInstanceState);',
    );
    fs.writeFileSync(mainActivityFile, updatedMain, 'utf8');
  }

  console.log(`Injected native MediaNotificationPlugin & MediaNotificationService in ${pkgName}.`);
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
    .replace(/versionCode\s+\d+/, 'versionCode 2')
    .replace(/versionName\s+"[^"]+"/, 'versionName "1.0.2"');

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
