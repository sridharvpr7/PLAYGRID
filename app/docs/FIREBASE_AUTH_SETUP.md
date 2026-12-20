# KABBADI PRO — Firebase Authentication Setup Guide (Phase 1)

This guide covers setting up **Firebase Authentication (Google Sign-In)** for KABBADI PRO Phase 1 while keeping local IndexedDB storage preserved.

## 1. Create a Firebase Project (Spark / Free Tier)
1. Open the [Firebase Console](https://console.firebase.google.com/) and create or select a project.
2. You do **not** need a billing account or paid Blaze plan for Firebase Authentication.

## 2. Enable Google Sign-In Provider
1. In Firebase Console, go to **Build -> Authentication -> Get started**.
2. Open the **Sign-in method** tab and select **Google**.
3. Toggle **Enable**, set the Project support email, and click **Save**.

## 3. Add Authorized Domains
1. Open **Authentication -> Settings -> Authorized domains**.
2. Ensure these domains are listed:
   - `localhost` (local development)
   - `127.0.0.1` (local Vite preview)
   - `<your-github-username>.github.io` (GitHub Pages hosting)

## 4. Register Web App & Copy Public Environment Variables
1. In **Project Overview -> Project Settings -> Your apps**, click **Add app (`</> Web`)**.
2. Copy `firebaseConfig` values into `app/.env.local` (never commit `.env.local`):
   ```env
   VITE_FIREBASE_API_KEY=...
   VITE_FIREBASE_AUTH_DOMAIN=...firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=...
   VITE_FIREBASE_STORAGE_BUCKET=...firebasestorage.app
   VITE_FIREBASE_MESSAGING_SENDER_ID=...
   VITE_FIREBASE_APP_ID=...
   ```
3. **Security Reminder**: Only public Web SDK config values belong in Vite env vars. Never place Firebase Admin SDK credentials or `private_key` JSON into `app/`.
