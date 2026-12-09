# NEXUS #1

Lightweight OLED local audio player, universal MKV / x265 / E-AC3 video player, Video-to-MP3 converter, real-time file manager, Most Played tracker, custom transparent line themes, and themed PDF reader.

## Run Locally

**Prerequisites:** Node.js 24+

1. Install dependencies:
   ```bash
   npm install
   ```
2. Build and start the server:
   ```bash
   npm run build
   npm run dev
   ```
3. Open `http://localhost:3000`.

## Build Android APK on GitHub

This repository includes `.github/workflows/build-apk.yml`. Pushing to `main` or `master` (or manually triggering the **Build Android APK** workflow in the **Actions** tab) compiles `NEXUS-1-debug.apk` and uploads it as a downloadable artifact (`NEXUS-1-APK`).

> **Note:** Folders/files starting with `.` (`.github/`, `.gitignore`, `.env.example`) may appear hidden in some file managers. Keep them visible when uploading to GitHub so GitHub Actions detects `.github/workflows/build-apk.yml`.
