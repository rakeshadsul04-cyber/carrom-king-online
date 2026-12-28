# Carrom King Online

Handcrafted multiplayer **Carrom King Online** web app, zero-dependency Node.js 22 authoritative server, and offline-capable signed **Android APK**.

## Download Android APK (Offline)

**[Download carrom-king-v1.0.apk (230 KB)](https://github.com/rakeshadsul04-cyber/carrom-king-online/raw/v1.0.0/releases/carrom-king-v1.0.apk)** — or visit the [**Releases**](https://github.com/rakeshadsul04-cyber/carrom-king-online/releases/tag/v1.0.0) page (Android 7.0+ / API 24–35, v2/v3 signed).

## Features

- **Rule Modes**: Classic (Queen pending/cover `+50` bonus, striker foul penalty), Freestyle (first to `120`), and Disc Pool (no Queen).
- **Royal Cup Tournament**: 3-round knockout (`Quarterfinal` → `Semifinal` → `Championship Final`) across **Jaipur Palace**, **Delhi Royal**, and **Dubai Lounge** with persisted trophy counts.
- **5 Trick-Shot Challenges**: *The Twin Pocket*, *Queen's Gambit*, *Rosewood Bank*, *2× Diamond Break*, and *Grandmaster Sweep* with par goals and 1–3★ ratings.
- **Play Modes**: vs AI (Casual / Pro / King), Pass & Play (2P), Online Quick Match, Private Rooms (`CKxxxx` codes), Live Spectators, Chat & Emoji reactions, and LAN WebSocket support inside the APK.
- **Handcrafted Visuals & Audio**: 5 wooden arenas (`Mumbai Club`, `Delhi Royal`, `Jaipur Palace`, `Dubai Lounge`, `London Parlour`), 5 striker skins, slingshot aiming with trajectory raycast & deflection preview, and procedural Web Audio foley.

## Local Server & Tests

```bash
npm start   # Starts HTTP + WebSocket server on port 3000
npm test    # Runs automated engine & multiplayer test suite
```

## Rebuild Offline Android APK

Requires OpenJDK 11+ and Android SDK 35 (`ANDROID_HOME`):

```bash
bash android/build-apk.sh
```
