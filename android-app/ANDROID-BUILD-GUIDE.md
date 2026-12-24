# Building the ASTRION AI Android App (.APK / .AAB)

ASTRION AI already includes a full installable **PWA** (`https://www.astrion-ai.com/manifest.webmanifest`) AND this Capacitor Android wrapper (`android-app/`).

## Option 1: Fastest 1-Click APK (No Android Studio Needed)
1. Go to **https://www.pwabuilder.com**
2. Enter: `https://www.astrion-ai.com`
3. Click **Package For Stores** → **Android** → **Generate Package**
4. Download the `.zip` containing your signed **`.apk`** (for direct phone install) and **`.aab`** (for Google Play Store)!
5. *(Optional for Play Store / TWA full-screen without address bar)*: Copy your SHA-256 fingerprint from PWABuilder into `public/.well-known/assetlinks.json` and redeploy.

## Option 2: Build APK Locally with Capacitor + Android Studio
*(Requires Node.js, JDK 17+, and Android Studio installed on your PC)*
```bash
cd android-app
npm install
npx cap add android
npx cap sync android
npx cap open android
```
In Android Studio:
1. Replace `android/app/src/main/res/mipmap-*` launcher icons with `../public/icons/icon-512.png` (using Image Asset Studio).
2. Choose **Build → Build Bundle(s) / APK(s) → Build APK(s)** to output `app-debug.apk` / `app-release.apk`.
