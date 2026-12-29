# Carrom King 3D Online

Handcrafted 3D multiplayer **Carrom King 3D Online** web app, zero-dependency Node.js 22 authoritative server, **Admin OTP Online Multiplayer**, advanced **Friend-Sharing Suite** (QR Code, WhatsApp, Native Share, Score Card PNG), and offline-capable signed **Android APK**.

## Download Android APK v1.1.1 (Offline)

**[Download carrom-king-v1.1.1.apk (250 KB)](https://github.com/rakeshadsul04-cyber/carrom-king-online/raw/v1.1.1/releases/carrom-king-v1.1.1.apk)** — or visit the [**Releases**](https://github.com/rakeshadsul04-cyber/carrom-king-online/releases/tag/v1.1.1) page (Android 7.0+ / API 24–35, v2/v3 signed, zero Google Cloud dependency).

## What's New in v1.1.1

- **Bigger Coins, Bigger Gold Striker & 3D Royal Graphics**:
  - True 3D pinhole perspective Carrom board with thick mitered mahogany rails, brass corner brackets, woven-net corner pockets (`POCKET_RADIUS = 0.54`) with glowing `x2`/`x1` halos, and a `🎥 3D / 🗺️ 2D` camera toggle.
  - Extra-chunky enlarged 3D extruded coins (`COIN_RADIUS = 0.34`, `+17%` diameter) and oversized solid-gold filigree striker (`STRIKER_RADIUS = 0.42`, `+20%` diameter) with glowing 4-arrow aim ring.
  - Royal blue vs. crimson player HUD cards with pocketed coin pip trays, live streak badges, vertical green→yellow→red `POWER` gauge, left emoji/chat dock, carved gold slider, and `STRIKE!` button.
- **Gameplay Upgrades**:
  - **⚡ Power Shot** (`1.22×` speed boost with golden trail), **🎯 Bank Aim** (2-segment wooden cushion reflection preview), **🔥 Hot Streaks**, and **↩️ Undo** (solo modes).
- **Advanced Friend-Sharing Suite**:
  - Scannable pure-JS QR codes (`qr.js`), 1-tap **WhatsApp** share, native Android **Share Sheet** (text & Score Card PNG), copyable invite links, and `?join=` / `?otp=` deep-link auto-join.
- **🔐 Admin OTP Game Share (Online Multiplayer)**:
  - Open **🔐 Admin** and unlock with your Admin PIN (default `2468`; override on the server via `CARROM_ADMIN_PIN`).
  - Generate **6-digit numeric OTP game passes** for either **2 Friends Play (Open OTP)** or **Admin Plays vs Friend**, with configurable Rule Mode, Arena, Prize Stake, Expiry (`15m–2h`), and Spectator access.
  - Share OTP passes via WhatsApp, QR code, native share, or copy—monitor live players and revoke any OTP immediately.
  - Friends enter the 6-digit OTP in **New Match → Have a 6-Digit Game OTP?** (or paste the entire WhatsApp message—the 6-digit OTP is detected automatically).

## Classic & Tournament Features

- **Rule Modes**: Classic (Queen pending/cover `+50` bonus, striker foul penalty), Freestyle (first to `120`), and Disc Pool (no Queen).
- **Royal Cup Tournament**: 3-round knockout (`Quarterfinal` → `Semifinal` → `Championship Final`) across **Jaipur Palace**, **Delhi Royal**, and **Dubai Lounge** with persisted trophy counts.
- **5 Trick-Shot Challenges**: *The Twin Pocket*, *Queen's Gambit*, *Rosewood Bank*, *2× Diamond Break*, and *Grandmaster Sweep* with par goals and 1–3★ ratings.
- **Play Modes**: vs AI (Casual / Pro / King), Pass & Play (2P), Online Quick Match, Private Rooms (`CKxxxx`), **6-Digit OTP Online Rooms**, Live Spectators, Chat & Emoji reactions, and LAN WebSocket support inside the APK.

## Local Server & Tests

```bash
CARROM_ADMIN_PIN=2468 npm start   # Starts HTTP + WebSocket server on port 3000
npm test                          # Runs automated engine & multiplayer test suite
```

### API Endpoints

- `GET /api/health` — server uptime, rooms, online players, queue size, active OTPs
- `GET /api/leaderboard` — parlour rankings
- `GET /api/otp/validate?otp=123456` — pre-join validation for 6-digit OTP game passes
- `GET /download/carrom-king.apk` — serves `dist/carrom-king-v1.1.1.apk`

## Rebuild Offline Android APK

Requires OpenJDK 11+ and Android SDK 35 (`ANDROID_HOME`):

```bash
bash android/build-apk.sh
```
