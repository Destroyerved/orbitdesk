# OrbitDesk

<p align="center">
  <img src="web/assets/icon.png" width="128" height="128" alt="OrbitDesk Logo" style="border-radius: 24px; box-shadow: 0 10px 30px rgba(56, 189, 248, 0.3);" />
</p>

<p align="center">
  <strong>Self-hosted remote desktop & remote shell infrastructure</strong><br>
  End-to-end encrypted relay/account server, host agent, Windows/web clients, and CLI.
</p>

---

## Highlights

- 🔒 **End-to-End Cryptography**: Ephemeral ECDH P-256 key exchange signed by host identity keys + AES-256-GCM authenticated cipher streams. The relay server is blind to your screen, keystrokes, and files.
- ⚡ **WebRTC P2P + Encrypted Relay**: Direct hardware-accelerated 60 FPS remote desktop with automatic seamless relay fallback.
- 💻 **Full PTY Remote Shell**: Powered by xterm.js with support for PowerShell, Command Prompt, and WSL/Bash with full color, mouse, and window resize reporting.
- 📁 **Remote File Manager**: High-speed chunked upload and download with directory browsing and drive detection.
- 🌐 **TCP Tunnels & SSH ProxyCommand**: Native TCP port forwarding for RDP (3389), SSH (22), and custom ports directly behind NATs and firewalls.
- 🛡️ **Zero Trust & Unattended Access**: TOTP multi-factor authentication, DPAPI-protected secrets, on-screen approval prompts, and session audit logs.
- 🚀 **Built-in Server Runner**: Host can run its own embedded server with one-click Cloudflare Tunnel or Tailscale Funnel exposure.

---

## Monorepo Architecture

```
orbitdesk/
├── packages/
│   └── protocol/        # Cryptography (ECDH/AES-GCM), multiplexer, and API client
├── server/              # Express + WebSocket blind relay, SQLite, TOTP 2FA, accounts
├── host/                # Electron host agent: screen capture, input injection, PTY, tray
├── client-desktop/      # Electron desktop client with native TCP tunnel listeners
├── cli/                 # "orbit" CLI tool for remote shell, tunnels, and SSH ProxyCommand
├── web/                 # Vanilla JS/CSS progressive web app (served by server at /app)
├── website/             # Public project landing page and documentation
└── scripts/             # Build and packaging utilities
```

---

## Getting Started

### 1. Prerequisites
- **Node.js**: v22.13 or newer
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
- Web Application: `http://localhost:7443/app`
- Landing Page: `http://localhost:7443/`

### 4. Run the Host Agent
```bash
npm run host
```
The host agent will appear in your system tray and open the configuration wizard to link to your account or start the embedded server.

### 5. Run the Desktop Client
```bash
npm run client
```

### 6. Using the CLI
Link the CLI locally:
```bash
npm install -g ./cli
orbit login
orbit devices
orbit shell <device-name>
orbit tunnel <device-name> 3389:127.0.0.1:3389
```

---

## Running Tests

Run the test suite across the protocol and server workspaces:
```bash
npm test
```

---

## License

MIT License.
