# Carrom King 3D Online

Handcrafted 3D **Carrom King 3D Online** mobile game & zero-dependency Node.js 22 authoritative multiplayer server — featuring a **Fullscreen Android Mobile Game Home Hub**, **7 Play Globally World Tour Arenas**, **Free Practice Hex Sandbox**, **Striker/Puck/Avatar Shop**, **2-Player Custom Names & Both-Side Striker Sliders**, **Online Players Search & Live Challenge**, **Admin OTP Multiplayer**, and offline-capable signed **Android APK**.

## Live 24×7 Online Multiplayer

- **Play Live in Browser**: https://carrom-king-online-1033240355039.asia-southeast1.run.app
- **Download Android APK v1.5.0 (Auto-Connected Live Online + Offline)**: **[Download carrom-king-v1.5.apk (274 KB)](https://github.com/rakeshadsul04-cyber/carrom-king-online/raw/v1.5.0/releases/carrom-king-v1.5.apk)** — or visit the [**Releases**](https://github.com/rakeshadsul04-cyber/carrom-king-online/releases/tag/v1.5.0) page (Android 7.0+ / API 24–35, `versionCode=7`, v2/v3 signed).

## What's New in v1.5.0 — Live Cloud Multiplayer & Outside-Board Docks

- **☁️ 24×7 Live Google Cloud Run Multiplayer + Firestore Persistence**: Global WebSocket matchmaking (`wss://carrom-king-online-1033240355039.asia-southeast1.run.app/ws`), persistent Firestore Enterprise leaderboard & match history (`carrom-king-db`), and optional **Google Sign-In** profile sync.
- **📱 Auto-Connected Android APK**: `carrom-king-v1.5.apk` automatically connects to the live Cloud Run multiplayer server on launch (with LAN server override still supported) and works offline for Local 2P, vs AI, Practice, and Royal Cup.
- **🎯 Clean Outside-Board Docks**: Left Chat/Emoji dock and right vertical `POWER` gauge sit cleanly **outside** the 3D Carrom board (`board-stage-row`) on both mobile and desktop viewports.

## Highlights from v1.4.0 — 3D Android Mobile Game Edition

- **📱 Native Android Fullscreen Game Experience**: Sticky immersive fullscreen (`WindowInsetsController` + display cutout support), emerald-teal splash background, disabled long-click selection popups, `user-select: none`, and Back button returning to the Home Hub before double-back exit.
- **🏠 Mobile Game Home Hub & Coin Wallet**: Crown logo hero with **`▶ PLAY 3D MATCH`**, Gold Coin Wallet (`25,000` starter + **`+5K` free refill** + arena prize payouts), 4 quick-launch mode cards (`Play Globally`, `Play With Friends`, `Practise Mode`, `Royal Cup & Tricks`), and bottom mobile game tab bar (`Shop`, `Players`, `OTP Admin`, `Ranks`, `Share`).
- **🌍 Play Globally — 7 World Tour Arenas**: Cosmic magenta arena selector with custom inline SVG landmarks for **INDIA** (`2,000`), **DUBAI** (`10,000`), **LONDON** (`20,000`), **EGYPT** (`30,000`), **SINGAPORE** (`40,000`), **FRANCE** (`70,000`), and **USA** (`100,000`) — each with its own dynamic emerald/purple/slate table backdrop and glossy 3D corner bumpers!
- **🎯 Practise Mode (Hex Coin Sandbox)**: 4 hexagonal spawner tiles (**White**, **Black**, **Queen**, **Centre Circle** full 19-coin rack) + **`🧹 Clear`**, tap-to-place anywhere on the 3D board, drag any active coin freely, and unlimited shots with zero gameover.
- **🎨 Royal Shop & Skins**: **6 Striker Skins** (including new **Royal Mandala**), **4 3D Puck/Coin Skins** (**Classic Wood**, **Ocean Blue**, **Emerald Glow**, **Royal Ruby**), and **8 Emoji Avatars**.
- **👑 Enhanced 3D Board & Match HUD**: Extruded colored corner bumpers, overhead radial studio spotlight, framed Avatar portraits with **SVG circular turn timer rings**, stacked Gold Coin prize pot, **wooden Striker-Disc slider thumb**, and crisp **white dotted precision aim line** ahead of the light-red striker arrow!

## Highlights from v1.3.x & v1.2.x

- **2P & Online Tools**: Custom P1/P2 names, both-side top & bottom striker sliders (`↕️ Both Sides`), direct on-canvas baseline dragging, **Online Players Search & 1-Tap Challenge modal** (`GET /api/players`), `3 Rounds` & `5 Rounds` + `10/15 Min` timed formats, individual `5s` shot timers, WhatsApp Private Room link share, pure-JS QR codes, PNG Score Card, and **🔐 Admin OTP Game Share** (default PIN `2468`; override with `CARROM_ADMIN_PIN`).

## Local Server & Tests

```bash
CARROM_ADMIN_PIN=2468 npm start   # Starts HTTP + WebSocket server on port 3000
npm test                          # Runs automated engine & multiplayer test suite
```

### API Endpoints

- `GET /api/health` — uptime, rooms, online players, queue size, active OTPs
- `GET /api/players?q=<search>` — live searchable online player list & statuses
- `GET /api/leaderboard` — parlour rankings
- `GET /api/otp/validate?otp=123456` — pre-join validation for 6-digit OTP game passes
- `GET /download/carrom-king.apk` — serves `dist/carrom-king-v1.4.apk`

## Rebuild Offline Android APK

Requires OpenJDK 11+ and Android SDK 35 (`ANDROID_HOME`):

```bash
bash android/build-apk.sh
```
