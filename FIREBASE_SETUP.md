# YHG Delivery — Firebase Setup Guide

## Why Firebase?
Firebase gives ALL your devices (your laptop, drivers' phones) the SAME data in real-time.
When you create an order, drivers see it instantly. When a driver delivers, you see it live.

---

## STEP 1: Create a Firebase Project (5 minutes)

1. Go to https://console.firebase.google.com
2. Click **"Add project"**
3. Name it: `yangpyeong-delivery`
4. Disable Google Analytics (not needed) → Click **Create project**
5. Wait for it to load, then click **Continue**

---

## STEP 2: Set Up the Realtime Database

1. In the left menu, click **Build → Realtime Database**
2. Click **"Create Database"**
3. Choose location: **Singapore (asia-southeast1)** (closest to Philippines)
4. Select **"Start in test mode"** → Click **Enable**

> Test mode allows read/write for 30 days. After that, set up proper rules (instructions below).

---

## STEP 3: Get Your Firebase Config

1. Click the **gear icon** (⚙️) next to "Project Overview" → **Project settings**
2. Scroll down to **"Your apps"**
3. Click the **</>** (Web) icon
4. App nickname: `yhg-delivery-web` → Click **Register app**
5. You'll see a `firebaseConfig` object like this:

```javascript
const firebaseConfig = {
  apiKey: "AIzaSy...",
  authDomain: "yangpyeong-delivery.firebaseapp.com",
  databaseURL: "https://yangpyeong-delivery-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "yangpyeong-delivery",
  storageBucket: "yangpyeong-delivery.appspot.com",
  messagingSenderId: "123456789",
  appId: "1:123456789:web:abc123"
};
```

6. **Copy all these values** — you need them in Step 4.

---

## STEP 4: Update firebaseConfig.js

Open the file `src/firebaseConfig.js` in the project and replace each value:

```javascript
const firebaseConfig = {
  apiKey: "PASTE_YOUR_apiKey_HERE",
  authDomain: "PASTE_YOUR_authDomain_HERE",
  databaseURL: "PASTE_YOUR_databaseURL_HERE",
  projectId: "PASTE_YOUR_projectId_HERE",
  storageBucket: "PASTE_YOUR_storageBucket_HERE",
  messagingSenderId: "PASTE_YOUR_messagingSenderId_HERE",
  appId: "PASTE_YOUR_appId_HERE"
};
```

---

## STEP 5: Upload to GitHub

1. Go to https://github.com → Create a new repo named `yangpyeong-delivery-v2`
2. Upload ALL files from this folder (keeping the folder structure):
   - src/ folder (with App.js, index.js, firebase.js, firebaseConfig.js)
   - public/ folder
   - package.json
   - netlify.toml
3. Commit the files

---

## STEP 6: Deploy to Netlify

1. Go to https://app.netlify.com
2. Click **Add new site → Import from Git → GitHub**
3. Select your `yangpyeong-delivery-v2` repo
4. Settings:
   - Build command: `npm run build`
   - Publish directory: `build`
5. Click **Deploy site** — wait 3 minutes

Your app is live! All devices now share the same data. 🎉

---

## After 30 Days: Update Firebase Rules

Go to Firebase Console → Realtime Database → Rules, and replace with:

```json
{
  "rules": {
    ".read": true,
    ".write": true
  }
}
```

(For production security later, you can restrict by user authentication.)

---

## Default Login Credentials
- Admin: admin / admin123
- Driver: driver / driver123

Change these immediately in the Admin Panel → Users tab after first login!
