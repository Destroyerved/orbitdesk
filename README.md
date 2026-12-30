<img src="web/assets/icon.png" width="76" height="76" alt="OrbitDesk's logo: a black ring on a line, on yellow">

# OrbitDesk

Use your own PC from anywhere. Install OrbitDesk on it, then open its screen and files from your phone, another computer or any browser. It's free, the code is open, and it runs on your own machines.

**[Try the demo](https://destroyerved.github.io/orbitdesk/app/)** · **[Download](https://github.com/Destroyerved/orbitdesk/releases/latest)** · [Website](https://destroyerved.github.io/orbitdesk/)

[![A PC's screen opens in a browser tab. A line is added to a to-do list there, and a terminal on the same PC then shows that line in the file.](docs/images/demo.webp)](https://destroyerved.github.io/orbitdesk/app/)

The demo needs no account and no install. Its computers are simulated inside your browser tab, but the app, the protocol and the encryption are the real ones.

## What you can do with it

- **Use the screen.** All monitors, with your mouse and keyboard or your fingers. Copy on one side and paste on the other. From a Windows PC you can hear the sound too, once you allow it there.
- **Get your files.** Browse, download, upload, rename and delete.
- **Type commands.** PowerShell, Command Prompt, Bash or Zsh, in a terminal.
- **Let someone help you.** Share a PC with another person, to use it or only to watch. The history shows who connected.
- **Use your own programs.** Remote Desktop, VS Code, SSH, a database or a local website, as if they ran on the computer in front of you.

## Download

| | |
| :--- | :--- |
| **Windows** 10, 11 | [Setup file](https://github.com/Destroyerved/orbitdesk/releases/latest/download/OrbitDesk-Windows.exe) |
| **Ubuntu, Debian** | [.deb](https://github.com/Destroyerved/orbitdesk/releases/latest/download/OrbitDesk-Linux.deb) |
| **Other Linux** | [AppImage](https://github.com/Destroyerved/orbitdesk/releases/latest/download/OrbitDesk-Linux.AppImage) |
| **Android** 10 and newer | [.apk](https://github.com/Destroyerved/orbitdesk/releases/latest/download/OrbitDesk-Android.apk), to connect from |
| **iPhone, iPad** | Safari: Share, then **Add to Home Screen**. To connect from |
| **Mac** | any browser, to connect from |
| **Terminal** | `npm install -g https://github.com/Destroyerved/orbitdesk/releases/latest/download/orbitdesk-cli.tgz` |

On Windows and Linux it's one app for both: it lets you reach that PC, and opens your other ones. If you only want to connect, choose that when it asks, and nobody can reach the PC it's on. You can also connect from any browser, without installing anything.

Windows may say it "protected your PC", because the setup files aren't signed with a paid certificate. Choose **More info**, then **Run anyway**. Every release lists a checksum for each file, and [the changelog](CHANGELOG.md) says what is new.

## Set up a PC

1. Install OrbitDesk on the PC you want to reach, open it, and choose **Reach this PC from my other devices**.
2. Choose a password for your account and one for the PC, and press **Set up this PC**.
3. Open the address it shows, on any device, or scan the code with your phone. Then press **Screen**.

To add another computer, press **Add a computer** under **Computers**. It tells you what to enter there. If you're already signed in to OrbitDesk on that computer, open **This PC** there: all it still needs is a name and an access password.

![OrbitDesk asking for your account, a password for the PC and how to reach it](website/assets/host.webp)

There are three ways to reach it. All are free, and none needs a change on your router.

| | Set it up to stay | Just try it | Your own server |
| :--- | :--- | :--- | :--- |
| **Goes through** | [Tailscale](https://tailscale.com) | Cloudflare | a Linux machine of yours |
| **Account needed** | a free Tailscale account | none | none |
| **Address** | always the same | changes each time OrbitDesk starts | your own domain |
| **SSH from outside** | with any SSH program | through the `orbit` command | through the `orbit` command |
| **Good for** | a PC you'll come back to | trying it, helping someone once | several PCs, or a team |

For the first way, OrbitDesk installs Tailscale for you on Windows, and the SSH server if you tick **Turn on SSH too**. On Linux, [install Tailscale](https://tailscale.com/download/linux) first.

With the second way, Cloudflare usually needs a few minutes before a new address opens, and sometimes half an hour. OrbitDesk shows the address once it works. When OrbitDesk or the PC restarts, you get a new one, and the old link stops working.

For the third way, see [Run your own server](docs/server.md).

## On your phone

<img src="docs/images/phone-shell.webp" width="225" align="right" hspace="8" alt="A terminal in the Android app, with a row of extra keys above the phone's keyboard">
<img src="website/assets/phone.webp" width="225" align="right" hspace="8" alt="The list of computers in the Android app">

The Android app and the page in a phone's browser work the same way:

- Tap to click, hold to right-click, and scroll with two fingers.
- Spread two fingers to zoom in, then move the picture with one. **Zoom in** does the same with a tap.
- **Rotate** in the Android app turns the picture sideways, even if the phone itself is set to stay upright.
- **Keyboard** types on the PC with the phone's own keyboard, in any language it has.
- The terminal gets a row with the keys a phone doesn't have: Esc, Tab, Ctrl and the arrows.
- **Full screen** hides everything but the picture.

To sign in on the app, press **Scan the QR code** and point the phone at the code on your PC, under **This PC**. That fills in the address for you.

The app also saves files to Downloads, copies to the clipboard without asking each time, and uses the Back button.

On an iPhone, open your address in Safari, tap Share, then **Add to Home Screen**. From then on it opens like an app.

<br clear="right">

## In a terminal

![The orbit command open in a terminal: its logo, a list of computers, and the commands it knows](website/assets/terminal.webp)

`orbit` on its own fills the window: pick a computer with the arrow keys, then open a shell, browse its files or connect another program to it. Type `/` to see everything it can do. For scripts, each of those is also a command:

```bash
orbit login desk.example.com
orbit shell studio-pc
orbit files studio-pc get report.pdf
orbit tunnel studio-pc 3389           # then connect Remote Desktop to 127.0.0.1:3389
orbit ssh home-server sam
```

The first time, it asks for your server's address. On the PC itself, press Enter to use the one shown. Anywhere else, enter the address OrbitDesk shows on its **This PC** page. The first time you open a PC, it shows a security code. Compare it with the one on that same page.

`orbit update` gets the newest version, and `orbit help` lists the rest. It needs [Node.js](https://nodejs.org) 22.13 or newer.

## Who can see your screen

You, and the people you share a computer with. What you see, type and copy is encrypted on one device and decrypted on the other, so the server in between can't read it.

The PC has the last word. It asks for its own password, or shows a box where someone sitting there has to press Allow. In that box you can also give a device full access, for a time you choose or always. While anyone is connected, a bar at the top of its screen says who, with a button to end it.

Two things to know:

- In a browser, the page itself comes from the server, so use a server you trust. The Windows, Linux and Android apps carry their own copy.
- The sign-in page can be reached from the whole internet. Turn on two-step sign-in under **Account**.

[How the security works](docs/security.md) has the details.

## What it can't do yet

- Send the sound of a Linux PC. A Windows PC can.
- Show the sign-in screen. After a restart, the screen is available once someone has signed in to that computer.
- Click "Do you want to allow this app to make changes" on Windows, which keeps those boxes away from other programs.
- Control a Linux desktop that runs on Wayland. Choose "on Xorg" when you sign in. The terminal and files work on both.
- Control a Mac.

## How it works

```mermaid
flowchart LR
  you["Your device<br/>browser, phone, app or terminal"]
  server["Server<br/>accounts, and passing sessions on"]
  pc["The PC<br/>OrbitDesk"]
  you -- "encrypted for the PC" --> server -- "still encrypted" --> pc
  you <-. "picture, directly when possible (WebRTC)" .-> pc
```

OrbitDesk on the PC opens a connection to the server and waits. When you pick the PC, both sides agree on a key that the server never sees, and everything after that is encrypted with it. The server can be the PC itself: the app has one built in, and that's what the first two ways use.

It's written in JavaScript, with Electron for the desktop app and a little Java for the Android app. The web app uses no framework and no build step.

```text
host/             the desktop app (Electron): what makes this PC reachable, and in connect/ what opens others
web/              the web app, also inside the desktop and Android apps
android/          the Android app
cli/              the orbit command
server/           accounts, sign-in and the relay (Express, WebSocket, SQLite)
packages/         the encrypted protocol, and the look the apps share
website/          the page at the server's address
demo/             the simulated computers in the demo
test/, */test/    the tests
scripts/          icons, the demo and the release files
```

## Build it yourself

You need [Node.js](https://nodejs.org) 22.13 or newer.

```bash
git clone https://github.com/Destroyerved/orbitdesk.git
cd orbitdesk
npm install
npm test
```

| Command | What it does |
| :--- | :--- |
| `npm run host` | starts the desktop app |
| `npm run server` | starts only the server, at `http://127.0.0.1:7443` |
| `npm run build:host` | builds the setup files, for the system you run it on |
| `npm run build:android` | builds the APK. Needs the Android SDK and Java 17 or newer |
| `npm run build:cli` | packs the `orbit` command |
| `npm run build:demo` | builds the demo as a static site, in `demo/dist` |

### Making a release

1. In [CHANGELOG.md](CHANGELOG.md), describe what's new under `## Next version`.
2. Set the version. This also gives that section its number and date.

   ```bash
   npm run set-version 1.4.0
   ```

3. Commit it, tag it, and push both:

   ```bash
   git commit -am "Release 1.4.0"
   git tag v1.4.0
   git push origin main v1.4.0
   ```

GitHub then runs the tests, builds every file, checks that the desktop app starts, and publishes the release with the notes from the changelog. If anything fails, nothing is published.

To try it without publishing, open **Actions**, then **Release**, and press **Run workflow**. The files are at the bottom of that run's page for a week.

The Android app has to be signed with the same key every time, or people can't update the one they have. GitHub reads that key from two secrets of the repository: `ORBITDESK_KEY`, the key file as Base64, and `ORBITDESK_KEY_PROPERTIES`, a text with `storePassword`, `keyAlias` and `keyPassword`, each on its own line as `name=value`. In a fork, use your own key and put its certificate in [release.yml](.github/workflows/release.yml).

## Licence

[MIT](LICENSE). Made by [Ved Sharma](https://github.com/Destroyerved).
