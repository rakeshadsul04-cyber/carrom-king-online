# Carrom King 3D Online

Handcrafted 3D multiplayer **Carrom King 3D Online** web app, zero-dependency Node.js 22 authoritative server, **Private Room WhatsApp Link Share**, **4/6 Rounds & 10/15 Min Timed Modes**, **2-Player Individual 5s Shot Timers**, **Admin OTP Online Multiplayer**, and offline-capable signed **Android APK**.

## Download Android APK v1.2.0 (Offline)

**[Download carrom-king-v1.2.apk (254 KB)](https://github.com/rakeshadsul04-cyber/carrom-king-online/raw/v1.2.0/releases/carrom-king-v1.2.apk)** — or visit the [**Releases**](https://github.com/rakeshadsul04-cyber/carrom-king-online/releases/tag/v1.2.0) page (Android 7.0+ / API 24–35, v2/v3 signed, zero Google Cloud dependency).

## What's New in v1.2.0

- **💬 Private Room Link WhatsApp Share**:
  - One-tap **`💬 Create Room & WhatsApp`** button inside `New Match`, plus a live **Waiting Room Banner** (`💬 WhatsApp`, `📋 Copy Link`, `📱 QR`) and a **`💬 WA`** button right beside the Room Code.
  - Sends a direct `?join=CKxxxx` link along with the Match Format, Shot Timer, and v1.2 APK link.
- **🎮 Advanced Multiplayer Match Formats**:
  - **Single Game** (1 Round), **4 Rounds Game** (4 boards, alternating break, winner by rounds won / total points tiebreaker), **6 Rounds Game** (6 boards), **10 Min Game** (match clock countdown, highest total points wins), and **15 Min Game**.
  - Matchmaking queue matches players strictly by `ruleMode`, `arenaId`, and `matchFormat`.
- **⏱ Individual 2-Player Shot Timer (Default: 5s per shot)**:
  - Set independent shot limits for **Player 1 (White)** and **Player 2 (Black)** (`5s Blitz` default, `8s`, `10s`, `15s`, `20s`, `30s`, or `Off`).
  - Live per-player timer badges (`⏱ 5s`) glow on the active turn and pulse red at `≤ 3s`. Timeout automatically forfeits the turn (and returns any pending Queen to center) in both online authoritative rooms and offline AI / Pass & Play!
  - Includes **`🔄 Flip`** board toggle and **`⏸️ Pause`** timer control for local 2P matches.
  - Admin OTP panel also lets you pick Match Format and Per-Shot Timer for OTP rooms.

## Highlights from v1.1.x

- **Bigger 3D Coins & Gold Striker**: `COIN_RADIUS = 0.34`, `STRIKER_RADIUS = 0.42`, `POCKET_RADIUS = 0.54`, true 3D perspective board with `🎥 3D / 🗺️ 2D` toggle, mahogany rails, woven pocket nets, royal blue/crimson HUD, vertical `POWER` gauge, and bottom `STRIKE!` dock.
- **Gameplay & Tools**: `⚡ Power Shot` (`1.22×`), `🎯 Bank Aim` reflection preview, `🔥 Hot Streaks`, `↩️ Undo` (solo), Royal Cup Tournament (3 rounds), and 5 Trick-Shot Challenges.
- **Friend-Sharing Suite & Admin OTP**: Pure-JS QR codes (`qr.js`), WhatsApp & native Android Share Sheet (text + PNG Score Card), and **🔐 Admin OTP Game Share** (default PIN `2468`; override with `CARROM_ADMIN_PIN`).

## Local Server & Tests

```bash
CARROM_ADMIN_PIN=2468 npm start   # Starts HTTP + WebSocket server on port 3000
npm test                          # Runs automated engine & multiplayer test suite
```

### API Endpoints

- `GET /api/health` — uptime, rooms, online players, queue size, active OTPs
- `GET /api/leaderboard` — parlour rankings
- `GET /api/otp/validate?otp=123456` — pre-join validation for 6-digit OTP game passes
- `GET /download/carrom-king.apk` — serves `dist/carrom-king-v1.2.apk`

## Rebuild Offline Android APK

Requires OpenJDK 11+ and Android SDK 35 (`ANDROID_HOME`):

```bash
bash android/build-apk.sh
```
