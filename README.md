# OrbitDesk

<p align="center">
  <img src="web/assets/icon.png" width="128" height="128" alt="OrbitDesk Logo" style="border-radius: 24px; box-shadow: 0 10px 30px rgba(56, 189, 248, 0.3);" />
</p>

<p align="center">
  <strong>Self-hosted remote desktop &amp; remote shell infrastructure</strong><br>
  End-to-end encrypted relay/account server, host agent, desktop/PWA clients, and CLI.
</p>

---

## Highlights

- 🔒 **End-to-End Cryptography**: Ephemeral ECDH P-256 key exchange signed by host ECDSA P-256 identity keys (TOFU pinning) + HKDF-SHA256 + AES-256-GCM authenticated cipher streams with implicit counter nonces. The relay server is completely blind to your screen, keystrokes, shells, files, and tunnels.
- ⚡ **WebRTC P2P + Encrypted Relay**: Hardware-accelerated 60 FPS remote desktop with order-preserving upgrade to direct WebRTC data channels and automatic encrypted relay fallback.
- 💻 **Full PTY Remote Shell**: Powered by xterm.js with support for PowerShell, Command Prompt, Bash, Zsh, and WSL, including color, resize synchronization, and binary streaming.
- 📁 **Remote File Manager**: Browse drives/directories, create folders, rename, trash/delete, and stream chunked uploads and downloads with backpressure control and drag-and-drop.
- 📱 **Phone & Touch Control**: Tap to click, long-press to right-click, drag, scroll with two fingers, and type with the phone's own keyboard.
- 🌐 **TCP Tunnels &amp; SSH ProxyCommand**: Forward RDP (`3389`), SSH (`22`), VNC (`5900`), and custom ports directly behind NATs and firewalls via the desktop client or `orbit` CLI.
- 🛡️ **Zero Trust &amp; Unattended Access**: TOTP multi-factor authentication, DPAPI/`safeStorage` host secret encryption, on-screen approval prompts, per-session permissions, and audit trails.
- 🚀 **Embedded Server &amp; Docker Support**: Run the server via Docker or directly inside the Windows Host Agent with one-click Tailscale Funnel or Cloudflare Tunnel exposure.

---

## Monorepo Architecture

```text
orbitdesk/
├── packages/
│   └── protocol/        # Isomorphic E2E crypto (ECDH/ECDSA/AES-GCM), Mux, API/Control clients, Node TunnelClient
├── server/              # Express + WebSocket blind relay, SQLite (node:sqlite), TOTP 2FA, accounts, audit
├── host/                # Electron host agent: screen capture, Win32 input injection, PTY, files, tunnels, embedded server
├── client-desktop/      # Electron desktop client with native local TCP tunnel listeners
├── cli/                 # "orbit" CLI tool for remote shells, tunnels, file transfers, and SSH ProxyCommand
├── web/                 # Progressive Web App (PWA) served by server at /app
├── website/             # Public project landing page served at /
├── demo/                # In-browser demo: simulated PCs behind the real web app
├── test/                # Tests for the web client and the built demo
└── scripts/             # Asset sync, icon generation, and bundling utilities
```

---

## Quick Start

### 1. Prerequisites
- **Node.js**: v22.13 or newer (uses built-in `node:sqlite`, `WebSocket`, and WebCrypto)
- **npm**: v10+

### 2. Installation
```bash
git clone https://github.com/Destroyerved/orbitdesk.git
cd orbitdesk
npm install
```

### 3. Run the Server
```bash
npm run server
```
- Web Application (PWA): `http://127.0.0.1:7443/app`
- Public Landing Page: `http://127.0.0.1:7443/`
- Health Check: `http://127.0.0.1:7443/healthz`

The first account created becomes the server administrator. By default, subsequent accounts require an invite code (`registration: "invite"`), which can be created in the Admin tab or via the server maintenance CLI:
```bash
node server/src/cli.js invite [--admin]
node server/src/cli.js set-registration <open|invite|closed>
node server/src/cli.js reset-2fa <email>
```

### 4. Self-Host with Docker
```bash
docker compose up -d
```
Persistent SQLite data and downloads are stored in the `orbitdesk_data` volume (`/data`).

### 5. Run the Host Agent
```bash
npm run host
```
The host agent appears in your system tray and opens the setup UI to link to your server (with credentials or a 1-time enrollment code) or start the embedded all-in-one server.

### 6. Run the Desktop Client
```bash
npm run client
```

---

## Live Demo

```bash
npm run build:demo
```
This writes a static site to `demo/dist`: the landing page, and under `app/` the unmodified web app connected to simulated PCs that run inside the visitor's browser tab. Sessions use the real protocol and encryption, but there is no server behind it and no real computer to reach, so it can go on any static host, including in a sub-folder.

---

## `orbit` CLI Reference

Install the CLI globally (or link locally):
```bash
npm install -g ./cli
```

| Command | Description |
| :--- | :--- |
| `orbit login [server]` | Authenticate with an OrbitDesk server (supports 2FA TOTP) |
| `orbit logout` | Revoke the active session and clear stored credentials |
| `orbit whoami` | Print the authenticated user, role, 2FA status, and server |
| `orbit devices` / `orbit ls` | List owned and shared computers with live online status |
| `orbit shell <device>` | Open an interactive remote terminal (`--shell` optional) |
| `orbit ssh <device> [user]` | Launch `ssh` using `orbit tunnel ... --stdio` as `ProxyCommand` |
| `orbit tunnel <device> <target>` | Listen locally and forward TCP traffic (e.g. `3389:127.0.0.1:3389`) |
| `orbit tunnel <device> <target> -s` | Pipe TCP stream over stdin/stdout for OpenSSH `ProxyCommand` |
| `orbit files <device> ls [path]` | List files and directories on the remote host |
| `orbit files <device> get <remote> [local]` | Download a remote file |
| `orbit files <device> put <local> <remote>` | Upload a local file |
| `orbit files <device> mkdir <remote>` | Create a directory on the remote host |
| `orbit files <device> rm <remote>` | Move a file/directory to trash (`--permanent` to bypass trash) |

Global CLI flags: `--server <url>`, `--pin <password>`, `--accept-new-key`, `--json`.

Example `~/.ssh/config` integration:
```sshconfig
Host orbit-*
  ProxyCommand orbit tunnel %h 127.0.0.1:22 --stdio
```

---

## Server Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `ORBIT_PORT` | `7443` | HTTP/WebSocket listen port |
| `ORBIT_HOST` | `127.0.0.1` | Bind address (set `0.0.0.0` behind reverse proxy or Docker) |
| `ORBIT_PUBLIC_URL` | *(unset)* | Public HTTPS URL for reverse-proxied deployments |
| `ORBIT_DATA` | `./server/data` | SQLite database and downloads directory |
| `ORBIT_DOWNLOADS` | `$ORBIT_DATA/downloads` | Directory served at `/downloads` |
| `ORBIT_TRUST_PROXY` | `loopback` | Express `trust proxy` configuration |
| `ORBIT_TLS_CERT` / `ORBIT_TLS_KEY` | *(unset)* | Optional direct TLS certificate/key paths |
| `ORBIT_SESSION_DAYS` | `30` | Login session token lifetime in days |

---

## Security Model

1. **Identity & TOFU**: Each host generates an ECDSA P-256 identity keypair stored via Electron `safeStorage` (Windows DPAPI). Clients pin the host public key on first connection and block connections with a fingerprint warning if the key changes.
2. **E2E Session Encryption**: Every session executes an ephemeral ECDH P-256 exchange over the relay, signed by the host's identity key over `orbitdesk/v1|<sid>|<clientEph>|<hostEph>`. Directional AES-256-GCM keys are derived via HKDF-SHA256 using an implicit 96-bit counter nonce so dropped, replayed, or reordered frames immediately terminate the pipe.
3. **Host Access Controls**: Hosts enforce either an unattended access password (`scrypt` + lockout after 8 failed attempts) or an interactive always-on-top approval prompt with View-Only mode, granular capability toggles, and a tunnel target whitelist.
4. **Server Hardening**: `scrypt` password hashing (`N=32768`), RFC 6238 TOTP 2FA with replay-step protection, sliding-window rate limiters, and strict Content Security Policy headers.

---

## Testing & Packaging

Run the full test suite across protocol, server, host session engine, CLI, web client, and demo:
```bash
npm test
```

Regenerate PNG/ICO/PWA icons from `web/assets/icon.jpg`:
```bash
npm run icons
```

Build Windows installers for host and desktop client:
```bash
npm run build:all
```

---

## License

MIT License — see [LICENSE](LICENSE).
