# Publish ASTRION AI on Google Play Store

Everything on the web side is now prepared for Google Play Store review:
- **App URL:** `https://www.astrion-ai.com`
- **PWA Manifest:** `https://www.astrion-ai.com/manifest.webmanifest`
- **App Icon (512×512 PNG):** `public/icons/icon-512.png`
- **Privacy Policy URL (Required):** `https://www.astrion-ai.com/privacy`
- **Terms of Service URL:** `https://www.astrion-ai.com/terms`
- **Account & Data Deletion URL (Required):** `https://www.astrion-ai.com/delete-account`
- **Digital Asset Links:** `public/.well-known/assetlinks.json`

---

## Step 1: Create Your Signed `.aab` Bundle (Fastest via PWABuilder)
1. Open **https://www.pwabuilder.com** and enter `https://www.astrion-ai.com`.
2. Click **Package For Stores** → **Android** → **Generate Package**.
3. Set:
   - **Package ID:** `com.astrionai.app`
   - **App Name:** `ASTRION AI`
   - **Signing key:** **New** (save the downloaded keystore `.jks` & passwords safely — you will need them for all future updates!).
4. Download the `.zip`. Inside you get:
   - `app-release-bundle.aab` (upload this to Google Play Console)
   - `assetlinks.json` (contains your SHA-256 certificate fingerprint)

## Step 2: Verify Full-Screen TWA (`assetlinks.json`)
1. Copy the `sha256_cert_fingerprints` value from PWABuilder's `assetlinks.json` (AND later also add the **App Signing key SHA-256** from Google Play Console → **Setup → App integrity → App signing**).
2. Paste the SHA-256 fingerprint(s) into `public/.well-known/assetlinks.json` and push/redeploy to Vercel.
3. This removes the Chrome address bar inside the Android app so it runs full-screen.

## Step 3: Google Play Console Submission
1. Sign up at **https://play.google.com/console** ($25 one-time fee) and click **Create app**.
2. Complete **App content**:
   - **Privacy Policy:** `https://www.astrion-ai.com/privacy`
   - **Account deletion URL (Data safety):** `https://www.astrion-ai.com/delete-account`
   - **Data safety:** Declare Email address (Account management / Auth), User-generated content (Chats/Media), and App interactions (encrypted in transit; users can request deletion).
   - **Content rating:** Complete the IARC questionnaire (AI chat/media generator).
3. Complete **Main store listing**:
   - **App icon:** Upload `public/icons/icon-512.png`
   - **Feature graphic:** `1024 × 500` PNG banner
   - **Phone screenshots:** Capture 2–8 mobile screenshots from `https://www.astrion-ai.com`
4. Upload `app-release-bundle.aab` under **Testing → Internal / Closed testing** (personal Play accounts created after Nov 2023 require 12 testers opted-in for 14 days before **Production**).

> **Important Note on Google Play Billing Policy:**
> Google Play requires in-app digital subscriptions purchased directly inside an Android Play Store app to use **Google Play Billing** (not external Stripe/links inside the Android app). For Play Store builds, either integrate Google Play Billing (`Digital Goods API` for TWA) OR keep purchases web-only outside the Play Store app.
