<p align="center"><img src="client/logo.svg" width="104" alt="TS Connect"></p>

# TS Connect

TS Connect is a self-hosted voice chat and screen sharing app for Windows. Run a server on Windows or Linux, then join by IP address or hostname. The server relays voice and screen streams to people in the same channel over one TLS connection per client.

[راهنمای فارسی](server/README-fa.md)

## Downloads

**To join a voice channel, download the Windows client.** Choose a server package to host your own channels.

برای پیوستن به کانال، کلاینت ویندوز رو دانلود کنید. برای میزبانی، نسخهٔ سرور متناسب با سیستم‌عاملتون رو انتخاب کنید.

| OS | App | Download | Downloads | VirusTotal |
| :-- | :-- | :-- | :--: | :--: |
| Windows | Client | [![Portable x64 ZIP](https://img.shields.io/badge/Portable-x64%20ZIP-5865F2?style=flat-square)](https://github.com/Edmond-Jh/TS-Connect/releases/download/v0.2.0/TS-Connect-Client-0.2.0-Windows-x64.zip) | ![Downloads](https://img.shields.io/github/downloads/Edmond-Jh/TS-Connect/v0.2.0/TS-Connect-Client-0.2.0-Windows-x64.zip?color=62a115&style=flat-square&label=) | [![Check SHA-256](https://img.shields.io/badge/Check-hash-526077?style=flat-square)](https://www.virustotal.com/gui/file/2e6597dc4d1d2729f6ab0e544ef291f93cfbd50b983863ae45b961dc0090f2fb) |
| Windows | Server | [![Standalone x64 EXE](https://img.shields.io/badge/Standalone-x64%20EXE-1679AF?style=flat-square)](https://github.com/Edmond-Jh/TS-Connect/releases/download/v0.2.0/TS-Connect-Server-0.2.0.exe) | ![Downloads](https://img.shields.io/github/downloads/Edmond-Jh/TS-Connect/v0.2.0/TS-Connect-Server-0.2.0.exe?color=62a115&style=flat-square&label=) | [![Check SHA-256](https://img.shields.io/badge/Check-hash-526077?style=flat-square)](https://www.virustotal.com/gui/file/51e421a593518630dbdeccea7fcc4994bbcec3fd386bcee5db761282d7b7e957) |
| Linux | Server | [![Docker tar.gz](https://img.shields.io/badge/Docker-tar.gz-16856B?style=flat-square)](https://github.com/Edmond-Jh/TS-Connect/releases/download/v0.2.0/TS-Connect-Server-0.2.0-Linux.tar.gz) | ![Downloads](https://img.shields.io/github/downloads/Edmond-Jh/TS-Connect/v0.2.0/TS-Connect-Server-0.2.0-Linux.tar.gz?color=62a115&style=flat-square&label=) | [![Check SHA-256](https://img.shields.io/badge/Check-hash-526077?style=flat-square)](https://www.virustotal.com/gui/file/f862bc91d7c68194826f035f13917e4e40a11bad2661ca03072c26890d992831) |

VirusTotal links look up existing reports by SHA-256. A report may be unavailable for a new file.

[Release notes and checksums](https://github.com/Edmond-Jh/TS-Connect/releases/tag/v0.2.0) · [All releases](https://github.com/Edmond-Jh/TS-Connect/releases)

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
npm start
```

Choose a nickname and avatar, then connect to `127.0.0.1`. Compare the SHA-256 fingerprint with the server console before trusting the connection. Enter the one-time owner key under **Permissions** to manage channels and roles.

## Using the client

- Double-click a channel to join it. Right-click a channel to manage its subchannels.
- Choose **Share Screen** to stream a window or display. Hover over the preview to switch between cropping and fitting the full image.
- Double-click a user to open a private chat. Right-click for pokes, local mute and volume controls.
- Choose audio devices and push-to-talk in **Settings → Audio**. Set shortcuts for mute, deafen and stop sharing under **Keybinds**.

## Hosting

For Linux with Docker Compose, create `server/.env` and set `SERVER_PASSWORD` before starting the service. Run `sh start.sh` from the server directory. The default port is **11000/TCP**. Compose stores server state in the `tsdata` volume.

| Setting | Default | Purpose |
| --- | --- | --- |
| `SERVER_NAME` | TS Connect | Name displayed in the channel tree |
| `SERVER_PASSWORD` | Empty | Shared password for joining |
| `PORT` | 11000 | External TCP port |
| `MAX_USERS` | 50 | Connection limit |

The standalone Windows server creates `config.json` and `data/` beside the executable. Use `--local` for loopback only. Back up the data directory before upgrades. It holds the TLS key, owner identity, role grants and channel tree.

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

TLS protects each connection to the server. The server operator can access messages and media, including private messages. Chat history stays in client memory until disconnect. A client identifies itself with a local Ed25519 key. Keep the same Windows profile when upgrading to retain server permissions.

## Third-party notices

[Lucide icons](client/Lucide-LICENSE) · [Node.js runtime](server/build/Node-LICENSE.txt). Run the Windows server with `--licenses` to print bundled dependency notices.
