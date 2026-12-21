<p align="center"><img src="client/logo.svg" width="104" alt="TS Connect"></p>

# TS Connect

TS Connect is a self-hosted voice chat and screen sharing app for Windows. Run a server on Windows or Linux, then join by IP address or hostname. The server relays voice and screen streams to people in the same channel over one TLS connection per client.

[راهنمای فارسی](server/README-fa.md)

## Downloads

**To join a voice channel, download the Windows client.** Choose a server package to host your own channels.

برای پیوستن به کانال، کلاینت ویندوز رو دانلود کنید. برای میزبانی، نسخهٔ سرور متناسب با سیستم‌عاملتون رو انتخاب کنید.

| OS | App | Download | Downloads | VirusTotal |
| :-- | :-- | :-- | :--: | :--: |
| Windows | Client | [![Portable x64 ZIP](https://img.shields.io/badge/Portable-x64%20ZIP-5865F2?style=flat-square)](https://github.com/Edmond-Jh/TS-Connect/releases/download/v0.2.1/TS-Connect-Client-0.2.1-Windows-x64.zip) | ![Downloads](https://img.shields.io/github/downloads/Edmond-Jh/TS-Connect/v0.2.1/TS-Connect-Client-0.2.1-Windows-x64.zip?color=62a115&style=flat-square&label=) | [![Check SHA-256](https://img.shields.io/badge/Check-hash-526077?style=flat-square)](https://www.virustotal.com/gui/file/8301511bc16c002c5842f5e62012ced48ecf8def402bd37385969a3480c73a1f) |
| Windows | Server | [![Standalone x64 EXE](https://img.shields.io/badge/Standalone-x64%20EXE-1679AF?style=flat-square)](https://github.com/Edmond-Jh/TS-Connect/releases/download/v0.2.1/TS-Connect-Server-0.2.1.exe) | ![Downloads](https://img.shields.io/github/downloads/Edmond-Jh/TS-Connect/v0.2.1/TS-Connect-Server-0.2.1.exe?color=62a115&style=flat-square&label=) | [![Check SHA-256](https://img.shields.io/badge/Check-hash-526077?style=flat-square)](https://www.virustotal.com/gui/file/41046a36a1a287477b5de8c6f0b75dcabacc70e49be8eaa0717f15c15ab1ad8e) |
| Linux | Server | [![Docker tar.gz](https://img.shields.io/badge/Docker-tar.gz-16856B?style=flat-square)](https://github.com/Edmond-Jh/TS-Connect/releases/download/v0.2.1/TS-Connect-Server-0.2.1-Linux.tar.gz) | ![Downloads](https://img.shields.io/github/downloads/Edmond-Jh/TS-Connect/v0.2.1/TS-Connect-Server-0.2.1-Linux.tar.gz?color=62a115&style=flat-square&label=) | [![Check SHA-256](https://img.shields.io/badge/Check-hash-526077?style=flat-square)](https://www.virustotal.com/gui/file/fc7a2488f68420596128618ad7a939a3a97dd554cc114aa1c6a99d4793874f45) |

VirusTotal links look up existing reports by SHA-256. A report may be unavailable for a new file.

[Release notes and checksums](https://github.com/Edmond-Jh/TS-Connect/releases/tag/v0.2.1) · [All releases](https://github.com/Edmond-Jh/TS-Connect/releases)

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
- Choose **Share Screen** to stream a window or display. The full image fits inside the stream panel. The top-right counter shows voice channel members. Use the bottom-right button or double-click for fullscreen. Press Esc to return.
- Double-click a user to open a private chat. Right-click for pokes, local mute and volume controls.
- Choose audio devices and push-to-talk in **Settings → Audio**. Set shortcuts for mute, deafen and stop sharing under **Keybinds**.

## Server upgrades

Keep the original `data/` directory and `config.json` alongside the Windows executable. The certificate and private key live in `data/tls.json`. Starting in a fresh directory generates a different certificate.

If the client shows **Verify server change**, check the address and confirm the change with the owner. For an intentional change, get the full SHA-256 from the owner over a trusted channel. The server prints it at startup and writes a public copy to `data/fingerprint.txt`. Paste that value and select **Verify and reconnect**. The client updates the saved fingerprint for that address after a successful login.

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
