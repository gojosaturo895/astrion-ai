# ASTRION AI — Google Play Console Copy-Paste Kit

Use this file to fill out Google Play Console (`https://play.google.com/console`) step by step.

---

## 1. Main Store Listing
- **App name (max 30 chars):**
  `ASTRION AI`
- **Short description (max 80 chars):**
  `AI Chat, Image Studio, Video Maker, Music Studio, MCQs & Website Builder.`
- **Full description:**
```text
Meet ASTRION AI — your all-in-one intelligent AI workspace on mobile.

What you can do with ASTRION AI:
• Smart AI Chat: Ask anything, upload images or documents, get instant explanations, code, and voice input/listen support.
• AI Image Studio: Generate high-quality artwork, posters, and thumbnails, or edit existing images with an interactive editor.
• AI Video Making Studio: Create 1s–20s AI videos in 9:16 (Reels/Shorts), 16:9 (YouTube), or 1:1 formats with multi-scene director packs and voiceover.
• Music Studio: Write structured lyrics and generate original AI music tracks with daily token rewards.
• Live MCQs Quiz Master: Generate interactive practice tests with instant answers and explanations from any topic, image, or notes.
• Website & AI Tool Studio (Pro): Build responsive websites and interactive AI tools in HTML, CSS, JavaScript, PHP, Python, React, and Node.js with live mobile/desktop preview and .ZIP project export.

Plans:
• Free Plan: AI Chat, Image Create/Edit, Live MCQs, daily Music Tokens, and a 3-Day Free Trial.
• ASTRION Plus ($5/mo): AI Video Making Studio + 500 Music Tokens.
• ASTRION Pro ($10/mo): Create Websites & AI Tools Studio + AI Video Making Studio + 1,000 Music Tokens.
```

---

## 2. Store Graphics Ready in Repo
- **App Icon (512 × 512 PNG):** `public/icons/icon-512.png`
- **Feature Graphic (1024 × 500 PNG):** `android-app/store-assets/feature-graphic-1024x500.png`
- **Phone Screenshots:** Open `https://www.astrion-ai.com` on your phone (or Chrome DevTools mobile view) and take 3–4 screenshots (Login/Welcome, Chat, Website Studio, Plans).

---

## 3. App Content & Policy URLs
- **Privacy Policy URL:** `https://www.astrion-ai.com/privacy`
- **Account & Data Deletion URL:** `https://www.astrion-ai.com/delete-account`
- **Terms of Service URL:** `https://www.astrion-ai.com/terms`
- **App Access (for Google Reviewers):**
  Provide a test email + password created in ASTRION AI so Google reviewers can sign in and test all features without getting stuck at login.
- **Ads:** No, my app does not contain ads.
- **Data Safety Answers:**
  - Does your app collect or share required user data types? **Yes**
  - Is all user data collected encrypted in transit? **Yes (HTTPS)**
  - Do you provide a way for users to request that their data be deleted? **Yes** (`https://www.astrion-ai.com/delete-account`)
  - Data types collected:
    - **Personal info → Email address** (Collected for Account management, App functionality; Not shared; Required)
    - **Files and docs / Photos and videos / Audio / App interactions** (Collected only when user uploads/generates in-app for App functionality)

---

## 4. Important Billing Note for Play Store
If you offer paid subscriptions **inside** an Android app distributed on Google Play Store, Google Play requires using **Google Play Billing** for digital goods/features unlocked inside the Android app. Before submitting to Production, either disable in-app Stripe/external payment links inside the Android build (letting users manage billing on the web) or integrate Google Play Billing / Digital Goods API.
