# YaariMap — Friends Group Chat & Live Location PWA

5–10 friends ke liye simple, fast aur privacy-first group chat + live location web app (PWA).

## Features
- **No Signup / Password**: Sirf **Naam** aur **Room Code** daalkar join karein.
- **Max 10 Friends per Room**: Lightweight real-time rooms via Socket.IO.
- **Privacy Toggle (`Loc ON` / `Loc OFF`)**: Live location default **OFF** rehti hai. Jab chaho tabhi ON ya OFF karo — OFF karte hi sabke map se pin turant hat jaata hai.
- **Live Map (Leaflet + OpenStreetMap)**: Koi API key nahi chahiye; har friend ka colored avatar marker + last updated time dikhta hai.
- **One-Tap Location Pin in Chat**: Chat ke andar seedhe apni current location ka clickable card bhejein.
- **PWA Installable**: Phone browser se "Add to Home Screen" karke app ki tarah use karein.

## Project Structure
- `server.js` — Express + Socket.IO backend (in-memory rooms, default port `3000`).
- `public/index.html` — Mobile-first PWA UI (Chat, Map, Friends tabs).
- `public/styles.css` — Responsive dark theme styling.
- `public/app.js` — Real-time Socket.IO client, Geolocation toggle, Leaflet map.
- `public/manifest.json` & `public/sw.js` — PWA installability.

## Run Locally
```bash
pnpm install
pnpm start
```
Phir browser mein kholein: `http://localhost:3000`

## Important: Live Location & Friends Access (HTTPS)
Phone ke browsers (`Chrome`, `Safari`) security ke liye **GPS / Live Location sirf `https://` ya `localhost` par allow karte hain**.
Saare friends ke phones se use karne ke liye is project ko free mein host kar sakte hain:
- **Render** / **Railway** / **Glitch** / **Fly.io** par deploy karein (build: `pnpm install`, start: `pnpm start`).
- Ya local phone/PC se test karne ke liye **Cloudflare Tunnel** (`cloudflared`) / **ngrok** use karein.

## Android APK Banana (GitHub Actions Cloud Build)
Phone par Android SDK install karne ki zarurat nahi hai — GitHub ke cloud par free mein APK ban jayega:

1. Is project folder ko apne **GitHub repo** par push karein.
2. Backend ko **Render** (ya Railway) par deploy karke apna live HTTPS URL copy karein (e.g. `https://yaarimap.onrender.com`).
3. GitHub repo mein **Actions → Build Android APK → Run workflow** par click karein.
4. `server_url` box mein apna live HTTPS URL paste karein aur **Run workflow** dabayein.
5. Build complete hone par (3–5 min) **Artifacts → `YaariMap-debug-apk`** download karke ZIP se **`app-debug.apk`** nikal lein aur friends ko share karein!

*(Tip: Baar-baar push karne par automatic APK build karne ke liye GitHub repo ke **Settings → Secrets and variables → Actions → Variables** mein `YAARIMAP_SERVER_URL` add kar sakte hain.)*

