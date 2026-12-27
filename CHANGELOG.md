# Changes

What changed in each version, newest first. The files are on the [releases page](https://github.com/Destroyerved/orbitdesk/releases).

## Next version

- **New:** in OrbitDesk Host, under **Who gets in**, you can ask for the access password and for someone at the PC to press Allow. Until now it was one or the other.

## 1.4.0, 27 December 2026

- **New:** the apps tell you when a newer version is out, with a button to download it. They ask GitHub once a day, and you can turn that off. Nothing is installed without you.
- **New:** `orbit update` gets the newest version of the terminal command.

## 1.3.2, 26 December 2026

- **Fixed:** `orbit` on the PC itself couldn't sign in when you entered `https://127.0.0.1:7443` instead of `http://127.0.0.1:7443`. Both work now.
- **Changed:** `orbit` checks the server's address before it asks for your password. If nothing answers, it says what to check.

Only the terminal command changed. If you don't use it, you can stay on the version you have, from 1.3.0 on.

## 1.3.1, 26 December 2026

- **Fixed:** in the `orbit` command, Ctrl+] didn't leave a shell on a Windows PC when you had a newer version of Node.js. The arrow keys could also stop working afterwards.

Only the terminal command changed. If you don't use it, you can stay on 1.3.0.

## 1.3.0, 26 December 2026

- **New:** three ways to reach a PC. "Just try it" gives it a web address without an account, "Set it up to stay" uses Tailscale, or you use a server of your own.
- **New:** an app for Android.
- **New:** on an iPhone or iPad, the web app can be added to the Home Screen and opens like an app.
- **New:** OrbitDesk Host and the desktop app for Linux.
- **New:** `orbit` on its own opens a full-screen terminal app.
- **Fixed:** the desktop app asks for a PC's access password when it opens a tunnel. Before, a PC with a password refused it.
- **Security:** three packages with known weaknesses are updated. Please update if you run 1.2.1 or older.

## 1.2.1, 26 December 2026

- **Fixed:** the picture could freeze while the mouse and keyboard still worked, mostly on phones.
- **Changed:** the web address is ready before Windows has finished installing its SSH server, which can take ten minutes.

## 1.2.0, 24 December 2026

- **New:** one button sets up a PC with Tailscale and SSH, so you can reach it from anywhere.
- **New:** `studio-pc` finds a computer called "Studio PC", in SSH programs and in every `orbit` command.
- **Changed:** a new look for the apps and the website.

## 1.1.0, 24 December 2026

- **New:** controlling a PC from a phone, by touch.
- **New:** a demo that runs in the browser.
- **New:** setup files for Windows.
