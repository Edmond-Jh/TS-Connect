<p align="center"><img src="client/logo.svg" width="104" alt="TS Connect"></p>

# TS Connect

TS Connect is a self-hosted voice chat and screen sharing app for Windows. Run a server on Windows or Linux, then join by IP address or hostname. The server relays voice and screen streams to people in the same channel over one TLS connection per client.

[راهنمای فارسی](server/README-fa.md)

## Downloads

**To join a voice channel, download the Windows client.** Choose a server package to host your own channels.

برای پیوستن به کانال، کلاینت ویندوز رو دانلود کنید. برای میزبانی، نسخهٔ سرور متناسب با سیستم‌عاملتون رو انتخاب کنید.

| OS | App | Download | Downloads | VirusTotal |
| :-- | :-- | :-- | :--: | :--: |
| Windows | Client | [![Portable x64 ZIP](https://img.shields.io/badge/Portable-x64%20ZIP-5865F2?style=flat-square)](https://github.com/Edmond-Jh/TS-Connect/releases/download/v0.2.6/TS-Connect-Client-0.2.6-Windows-x64.zip) | ![Downloads](https://img.shields.io/github/downloads/Edmond-Jh/TS-Connect/v0.2.6/TS-Connect-Client-0.2.6-Windows-x64.zip?color=62a115&style=flat-square&label=) | [![Check SHA-256](https://img.shields.io/badge/Check-hash-526077?style=flat-square)](https://www.virustotal.com/gui/file/f8c83da2076f9a511b642da8ef6a612bb84b98cba9cfe3fa9f077d5dc7174c1f) |
| Windows | Server | [![Standalone x64 EXE](https://img.shields.io/badge/Standalone-x64%20EXE-1679AF?style=flat-square)](https://github.com/Edmond-Jh/TS-Connect/releases/download/v0.2.6/TS-Connect-Server-0.2.6.exe) | ![Downloads](https://img.shields.io/github/downloads/Edmond-Jh/TS-Connect/v0.2.6/TS-Connect-Server-0.2.6.exe?color=62a115&style=flat-square&label=) | [![Check SHA-256](https://img.shields.io/badge/Check-hash-526077?style=flat-square)](https://www.virustotal.com/gui/file/340269c94a86211ac0b36bf5707176b3aad13a7d27ecde8a79261fcb6e8c404d) |
| Linux | Server | [![Docker tar.gz](https://img.shields.io/badge/Docker-tar.gz-16856B?style=flat-square)](https://github.com/Edmond-Jh/TS-Connect/releases/download/v0.2.6/TS-Connect-Server-0.2.6-Linux.tar.gz) | ![Downloads](https://img.shields.io/github/downloads/Edmond-Jh/TS-Connect/v0.2.6/TS-Connect-Server-0.2.6-Linux.tar.gz?color=62a115&style=flat-square&label=) | [![Check SHA-256](https://img.shields.io/badge/Check-hash-526077?style=flat-square)](https://www.virustotal.com/gui/file/48c0b03658e584c26c165d854f88ac153be7bececef0cef7317e58c0d32877f1) |

VirusTotal links look up existing reports by SHA-256. A report may be unavailable for a new file.

[Release notes and checksums](https://github.com/Edmond-Jh/TS-Connect/releases/tag/v0.2.6) · [All releases](https://github.com/Edmond-Jh/TS-Connect/releases)

## Try it locally

Use Node.js 24 and npm. In PowerShell, start the server from the repository root.

```powershell
cd server
npm ci
$env:BIND = "127.0.0.1"
npm start
```

Open a second PowerShell window at the repository root and start the Windows client.

```powershell
cd client
npm ci
.\build-audio.ps1
npm start
```

Choose a nickname and avatar, then connect to `127.0.0.1`. Compare the SHA-256 fingerprint with the server console before trusting the connection. Enter the one-time owner key using the server permissions shield to manage channels and roles.

## Windows updates

Extract the ZIP into its own writable folder and keep the original executable name. Starting with 0.2.6, the client checks GitHub on startup and every 30 minutes. Click the version to check manually. A green **Update** button appears after the package downloads and passes verification. Confirm to install and restart. Keep the same Windows account. The profile folder contains a settings backup. A temporary encrypted session restores your server, room and mute state after an update. Screen sharing stays off.

For the upgrade **to** 0.2.6, older clients use their existing installer. If it does not reopen the app, launch TS Connect.exe manually.

Install the Windows server EXE manually once. Starting with 0.2.6 the Windows server checks GitHub 30 seconds after launch and every 10 minutes. It downloads and verifies the stable release while running, then restarts **even with users online**. Connections briefly drop. Keep the executable in a writable folder and back up your data. To opt out, set `"autoUpdate": false` in config.json and restart. Local test mode and Linux deployments use manual updates.

## Connection recovery and alerts

- After a network interruption, TS Connect retries automatically with increasing delays up to about 15 seconds. Select Cancel to stop. Disconnect stays offline.
- Reconnect returns you to the last channel if it still exists. Drafts and deafen status survive the interruption. Reconnect preserves your mute setting and stops screen sharing. Open mic starts transmitting on a fresh connection. Deafen blocks incoming audio and the microphone, then restores your earlier mute choice when turned off.
- The server tolerates missed heartbeats and short stream traffic spikes. Update both ends for the full improvements.
- Joining, leaving and sharing a screen have distinct sounds. New channel and private messages play a short chime even while deafened. Loading history stays quiet.

## Using the client

- Double-click a channel to join it. Right-click a channel to manage its subchannels.
- Update both clients and server to 0.2.6 for opt-in streaming. Older clients cannot subscribe on this server. Select **Join Stream** next to a live member. Join multiple streams to tile them alongside your own preview. Click a tile to focus it, then use **All streams** to return. **Leave stream** stops both video and stream audio. Voice stays connected.
- Auto bitrate adjusts to upload congestion. Try 480p15 at 0.8 Mbps for slow connections. Right-click a stream for rendered frames per second, received bitrate, server ping and volume.
- In **Settings → Audio**, choose **Enhanced** for local RNNoise processing and an 85 Hz high-pass filter. Move the gate left if quiet speech gets clipped. The far left turns the gate off. Standard mode uses the platform's noise suppression.
- **Keybinds** supports the numeric keypad operators and punctuation. Num + and Shift + = are distinct.
- Choose **Share Screen** to stream a window or display. The full image fits inside the stream panel. The top-right counter shows viewers of that stream, excluding its host. Use the bottom-right button or double-click for fullscreen. Press Esc to return.
- Double-click a user to open a private chat. Use **Photo** to send a JPG, PNG or WebP up to 12 MB. Check the preview and click Send. Click a photo to zoom or right-click to save it. Photos are compressed to JPEG and saved with the conversation. The server operator can access stored messages and photos. Right-click for pokes, local mute and volume controls.
- Right-click a stream to adjust its volume or mute it independently of the speaker.
- Under **Share audio**, choose a media app to exclude calls from other apps. All browser tabs in the same process tree may be audible. **System except TS Connect** includes calls from other apps. Process audio requires Windows build 20348 or newer. Unsupported systems can share silently.
- The channel and private tabs restore saved messages. Select **Load older messages** for earlier pages. Incoming private messages can show a Windows notification with a preview. This creates a TS Connect Start menu shortcut on first use. Disable notifications under **Settings → Profile**.
- Choose audio devices and push-to-talk in **Settings → Audio**. Set shortcuts for mute, deafen and stop sharing under **Keybinds**.

## Server upgrades

For the first upgrade to 0.2.2, stop the old Windows server and back up `config.json` and `data`. Launch the new executable beside those files, or enter the old folder when prompted. Type **NEW** only to create a different identity. The old files remain in place.

The active profile now lives under `%LOCALAPPDATA%\TS Connect Server`. The console prints the active data path. Keep using the same Windows account. Future executable moves preserve the certificate, settings, channels, messages and roles. A firewall rule may still depend on the executable path. To host separate instances, set a distinct `TS_CONNECT_HOME` per instance.

The **Forget this server fingerprint & reconnect** button displays the new SHA-256 for confirmation. Verify it independently. The stored trust entry is replaced only for the selected address and port after successful login.

If the client shows **Verify server change**, check the address and confirm the change with the owner. For an intentional change, get the full SHA-256 from the owner over a trusted channel. The server prints it at startup and writes a public copy to `data/fingerprint.txt`. Paste that value and select **Verify and reconnect**. The client updates the saved fingerprint for that address after a successful login.

## Hosting

For Linux with Docker Compose, create `server/.env` and set `SERVER_PASSWORD` before starting the service. Run `sh start.sh` from the server directory. The default port is **11000/TCP**. Compose stores server state in the `tsdata` volume.

| Setting | Default | Purpose |
| --- | --- | --- |
| `SERVER_NAME` | TS Connect | Name displayed in the channel tree |
| `SERVER_PASSWORD` | Empty | Shared password for joining |
| `PORT` | 11000 | External TCP port |
| `MAX_USERS` | 50 | Connection limit |

For a new Windows instance, launch the standalone server and type **NEW**. Use `--local` for loopback only. Set a password in the profile's `config.json` and restart before allowing public connections. Back up the entire profile while stopped.

## Windows server build

Run these commands in PowerShell on Windows x64 from the repository root.

```powershell
cd server
npm ci
node test.js
cd build
npm ci --ignore-scripts
node build.cjs
node test-exe.cjs
```

The build produces `server/build/out/TS-Connect-Server.exe`. The executable test needs port 11000 free.

## Transport and privacy

The client encodes audio with Opus and video with VP8. The server forwards encoded packets over secure WebSockets. Packet loss can increase latency because the transport uses TCP.

TLS protects each connection to the server. The server operator can access messages and media, including private messages. Channel and private messages are saved in the server's `data/history.sqlite` until the operator removes them. New channel members can read that channel's history. Private history is only served to its two participants. Pokes and media are transient. A client identifies itself with a local Ed25519 key. Keep the same Windows profile when upgrading to retain server permissions.

## Third-party notices

Noise processing uses [web-noise-suppressor](https://github.com/sapphi-red/web-noise-suppressor) (MIT), [RNNoise](client/RNNoise-LICENSE) and Shiguredo's [RNNoise WASM wrapper](client/Apache-2.0-LICENSE).

[Lucide icons](client/Lucide-LICENSE) · [Node.js runtime](server/build/Node-LICENSE.txt). Run the Windows server with `--licenses` to print bundled dependency notices.
