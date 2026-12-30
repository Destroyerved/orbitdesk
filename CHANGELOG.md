# Changes

What changed in each version, newest first. The files are on the [releases page](https://github.com/Destroyerved/orbitdesk/releases).

## Next version

- **Changed:** when you set up a PC, **Set it up to stay** now comes first and is already chosen, because its address never changes. **Just try it** is right below it.
- **Changed:** OrbitDesk only turns on SSH if you tick **Turn on SSH too**. That box used to be ticked.
- **Fixed:** in the terminal on a phone, letters could arrive twice when you typed very fast, and Enter could overtake the letters before it.

## 1.7.0, 31 December 2026

One app instead of two, and a phone app that is easier to use.

- **New:** OrbitDesk Host and the separate desktop app are now one app, called OrbitDesk. **Computers** opens your other PCs, and **This PC** has what OrbitDesk Host had. When you first open it, you choose whether this PC can be reached, or only opens others. In that case nobody can connect to it.
- **New:** if you only used the app to open other PCs, you can now make that PC reachable too, under **This PC**, with the account you're signed in with.
- **New:** zoom, on a phone. Spread two fingers on a PC's screen, or press **Zoom in**, then move the picture with one finger.
- **New:** in the Android app, **Rotate** turns the picture sideways, even if your phone is set to stay upright.
- **New:** in the Android app, scan the QR code on your PC to sign in, instead of typing the address.
- **Changed:** the phone app fits small screens. The pages are at the bottom, within reach of your thumb, the buttons for a PC's screen are in one bar, and the picture gets the whole width.
- **Changed:** on a phone, hold and then drag to move a window or select text. Two taps in the same place are now a real double click.
- **Fixed:** with **Just try it**, OrbitDesk showed the web address before anyone could open it. Since December, Cloudflare often needs several minutes for a new one, sometimes half an hour. OrbitDesk now waits until the address really opens, then shows it with its QR code and tells you.
- **Fixed:** a Cloudflare address that had stopped working was still shown as if it worked. OrbitDesk now looks at it once a minute and gets a new one when it is gone.
- **Fixed:** **Just try it** also works in networks that only let web traffic through, with older copies of Cloudflare's program too.
- **Fixed:** if a Cloudflare address doesn't answer, the apps and the command line say that it may have changed, and where to find the current one.

To update, install the new version over the one you have. It replaces OrbitDesk Host and keeps your account, address, access password and settings. The separate desktop app is removed, if you have it, and you may have to sign in once more under **Computers**. On other Linux systems, delete the old AppImage files yourself.

## 1.6.0, 27 December 2026

This version adds sound and full access, and makes OrbitDesk easier to understand.

- **New:** sound. Open the screen of a Windows PC and press **Sound** to hear what it plays, in the apps or in a browser. It's off at first: tick **Hear the sound** on the PC, in OrbitDesk Host under **Who gets in**. Linux PCs can't send their sound yet.
- **New:** full access. Tick it in the box with Allow, choose minutes, hours, days or always, and that device opens the screen, files, terminal and other programs without the box. OrbitDesk Host lists these devices under **This PC**, where you can end it at any time.
- **Changed:** plainer words everywhere. **Shell** is now **Terminal**, **Tunnels** is **Other programs**, and the identity key is the **security code**. The commands of `orbit` stay the same.
- **Changed:** setting up a PC is in three short parts, says what each password is for, and can show what you typed.
- **Changed:** OrbitDesk Host has a **Settings** page. Ports, addresses and the server are in there under **Advanced**, away from what you need every day.
- **Changed:** when something is switched off on the PC, the message says where to turn it on.
- **Changed:** in the app, **Screen** is the main button of each computer, and the list updates itself, so **Refresh** is gone. In the desktop app you pick **Remote Desktop** or **SSH** instead of typing a port.
- **Changed:** on a phone, **Disconnect** is always in view, and the first time you open a screen it says how to click and scroll with your fingers.
- **Fixed:** pressing Cancel no longer shows an error.
- **Fixed:** after your device was asleep or offline, the list of computers could be out of date.
- **Fixed:** when someone at the PC ends your connection, your device says so. It used to say that the connection was lost.
- **Fixed:** a paused PC says that it is paused right away, instead of leaving you waiting for 20 seconds.
- **Fixed:** a very long name can't push the buttons out of the box with Allow any more.

## 1.5.0, 27 December 2026

This version closes security holes that a check of 1.4.0 found. Please update, starting with OrbitDesk Host.

- **Fixed:** someone you let in with "Watch only" could also lock or restart the PC, and with a changed app open a shell, change files and read the clipboard. Now they get the screen and nothing else.
- **Fixed:** a connection you allowed for one thing, such as files, could be used for everything. The PC now holds it to what the box said.
- **Fixed:** many attempts sent at the same moment got past the limits on passwords and sign-in codes. One invite could also make several accounts, and one code could sign in several times.
- **Fixed:** a sign-in that had run out could still open connections in an app that had stayed open.
- **Fixed:** one person could fill the PC's screen with boxes asking for Allow. There is one now, and it closes when they give up.
- **New:** the first time the desktop app, the Android app or `orbit` connects to a PC, it shows the PC's identity key, so that you can compare it with the one on the PC. A server that cheats can't pose as your PC any more.
- **New:** in OrbitDesk Host, under **Who gets in**, you can ask for the access password and for someone at the PC to press Allow. Until now it was one or the other.
- **New:** the history on the PC also shows wrong access passwords.
- **Changed:** `orbit ssh` no longer puts the access password on a command line, where other programs could read it. In scripts, set `ORBIT_PIN` instead of using `--pin`.
- **Changed:** the PC waits at most 90 seconds for Allow, because the other device gives up after that.

If a script uses `orbit` on a device that never connected to that PC, run the command once by hand, or add `--accept-new-key`.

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
