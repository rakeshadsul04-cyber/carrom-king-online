# Carrom King 3D Online

Handcrafted 3D multiplayer **Carrom King 3D Online** web app, zero-dependency Node.js 22 authoritative server, **2-Player Custom Names & Both-Side Striker Movement**, **Light-Red Striker Arrows**, **Online Players Search & Live Challenge**, **3/5 Rounds & 10/15 Min Timed Modes**, **Private Room WhatsApp Link Share**, **Admin OTP Multiplayer**, and offline-capable signed **Android APK**.

## Download Android APK v1.3.0 (Offline)

**[Download carrom-king-v1.3.apk (262 KB)](https://github.com/rakeshadsul04-cyber/carrom-king-online/raw/v1.3.0/releases/carrom-king-v1.3.apk)** — or visit the [**Releases**](https://github.com/rakeshadsul04-cyber/carrom-king-online/releases/tag/v1.3.0) page (Android 7.0+ / API 24–35, v2/v3 signed, zero Google Cloud dependency).

## What's New in v1.3.0

- **👥 2-Player Custom User Names**: Editable **Player 1 (White)** and **Player 2 (Black / 2P)** name inputs in `New Match` (persisted locally, shown on HUD cards, sliders, chat, Score Card PNG, and Victory modal).
- **↕️ Both-Side Striker Movement**: Dedicated top & bottom striker slider bars (`#topSliderDock` and `#bottomSliderDock`, enabled automatically in Pass & Play 2P and toggleable via **`↕️ Both Sides`** in any mode) plus direct on-canvas sliding along both baselines!
- **🔴 Light-Red Striker & Aim Arrows**: Glowing light-red 4-directional arrows around the striker (with emphasized forward arrow), light-red forward aiming arrow, dashed trajectory line, target ring, deflection guide, and bank reflection preview.
- **🎯 Slightly Bigger Striker**: Enlarged `STRIKER_RADIUS` (`0.42` → **`0.47`**), `POCKET_CAPTURE_STRIKER` (`0.47` → **`0.50`**), taller 3D height (`0.36`), and widened baseline track (`gap = 0.32`).
- **🔍 Online Players Search & 1-Tap Challenge Modal**: Live searchable directory (`GET /api/players`, WS `PLAYERS_LIST`) with status filters (`All`, `Available`, `In Match`), live **⚔️ Challenge** / Accept / Decline flow (`CHALLENGE_PLAYER`, `CHALLENGE_ACCEPT`, `CHALLENGE_DECLINE`), live **👁️ Watch** buttons, Practice AI Challengers, and WhatsApp invite CTA.
- **🏆 3 Rounds & 5 Rounds Match Formats**: Replaced 4/6 rounds with **`3 Rounds Game`** (`3game`) and **`5 Rounds Game`** (`5game`) across Lobby, server matchmaking, Admin OTP modal, and series HUD (alongside `Single Game`, `10 Min Game`, and `15 Min Game`).
- **✨ Royal Visual Polish**: Richer mahogany-and-gold header sheen, crimson-brass center crest, glowing coral top slider dock, and refined responsive layout across desktop & mobile (`375px+`).

## Highlights from v1.2.x & v1.1.x

- **WhatsApp Private Room Share & Shot Timer**: One-tap `💬 Create Room & WhatsApp`, waiting-room banner (`?join=CKxxxx`), individual 2-player shot timers (`5s Blitz` default, independent P1/P2 limits), `🔄 Flip`, and `⏸️ Pause`.
- **Bigger 3D Coins & Tools**: `COIN_RADIUS = 0.34`, `POCKET_RADIUS = 0.54`, `🎥 3D / 🗺️ 2D` camera toggle, `⚡ Power Shot` (`1.22×`), `🎯 Bank Aim`, `🔥 Hot Streaks`, `↩️ Undo` (solo), Royal Cup (3 rounds), and 5 Trick-Shot Challenges.
- **Friend-Sharing Suite & Admin OTP**: Pure-JS QR codes (`qr.js`), WhatsApp & native Android Share Sheet (text + PNG Score Card), and **🔐 Admin OTP Game Share** (default PIN `2468`; override with `CARROM_ADMIN_PIN`).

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
- `GET /download/carrom-king.apk` — serves `dist/carrom-king-v1.3.apk`

## Rebuild Offline Android APK

Requires OpenJDK 11+ and Android SDK 35 (`ANDROID_HOME`):

```bash
bash android/build-apk.sh
```
