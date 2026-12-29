# How the security works

## What the server can and can't see

The server knows who has an account, which computers belong to it, and who connected to which one, when, for how long and how much was sent. It passes the encrypted sessions on. It can't see the screen, the keys you press, what you copy, the terminal, the files or what other programs send.

The same goes for whatever is in front of the server: Cloudflare, Tailscale or your own proxy.

There are two limits to that:

- **In a browser, the page comes from the server.** Someone who controls the server could change the page. That's why you run it yourself, and why the desktop and Android apps carry their own copy.
- **Cloudflare opens the HTTPS connection** when you use the way called "Just try it". So the page, your email and your OrbitDesk password pass through it readable. What happens inside a session, including the PC's access password, doesn't. Tailscale's public addresses are different: they end on your PC.

## A session, step by step

1. **The PC has an identity.** On its first start, OrbitDesk makes a key pair (ECDSA P-256). The private half stays on the PC, protected by Windows' or the desktop's own key store where there is one.
2. **Your device remembers it.** The first time you connect, the desktop app, the Android app and `orbit` show the PC's **security code**, a short form of its key, and ask you to compare it with the one in OrbitDesk, under **This PC**. Your device then keeps the key. If it is ever different, the connection stops and shows both codes. A browser keeps the key too, but doesn't ask the first time, because the page itself comes from the server.
3. **Both sides make a fresh key** for this one session (ephemeral ECDH P-256). The PC signs the exchange with its identity, together with the session's number, so nobody in between can put in a key of their own.
4. **Everything is encrypted** with AES-256-GCM, with a separate key for each direction (HKDF-SHA256). Messages are counted, so one that is missing, repeated or out of order ends the session.
5. **Then the PC decides.** Only now, inside the encrypted session, does it ask for its access password, show the box with Allow and Refuse, or do both.

When the two devices can reach each other, the picture and the sound go directly between them over WebRTC. That connection is agreed on inside the encrypted session. Without it, they go through the server, inside the encrypted session too.

The code is in [`packages/protocol/src`](../packages/protocol/src): `crypto.js` and `secure-pipe.js` are the ones to read.

## Letting people in

- A connection is for one thing: the screen, the terminal, files or another program. The box with Allow says which, and the PC refuses everything else on that connection.
- **Watch only** means the screen and nothing else: no sound, mouse, keyboard, clipboard, locking or restarting.
- **Sound** is off until you tick it under **Who gets in**, because it carries everything the PC plays, calls included. The microphone is never recorded. The PC records only while someone has the **Sound** button on, and the box with Allow says that they may hear it.
- The box opens once per person at a time, and closes when they give up.
- The access password is stored as a scrypt hash. Eight wrong ones within ten minutes lock it until the ten minutes are over.
- In OrbitDesk, **Who gets in** has the choice of what it takes:
  - **The access password.** Works when nobody is at the PC.
  - **Both.** Someone at the PC has to agree as well, and the box only opens for people who know the password.
  - **Someone here presses Allow.** They have to agree each time, and no password is asked. The name in the box is the one the server gives.
- **Full access**, a tick in the box with Allow, lets one device in without the box from then on: for minutes, hours, days, or always.
  - Each connection is still for one thing, what you switched off stays off, and the access password is still asked if you chose it.
  - The device gets a random secret inside the encrypted session, and the PC keeps only a hash of it. It counts for that device, that person's sign-in and that PC. The server doesn't see it.
  - When the time is over, everything the device has open there ends too. You can end it earlier under **This PC**. **Disconnect** also ends full access that was given for a time, but not "always".
  - The device keeps the secret where it keeps its sign-in, until you sign out there. In a browser, the page that comes from the server can read it, so give "always" to an app, or run the server yourself.
- The PC's owner decides what sessions can do: mouse and keyboard, sound, copy and paste, files, the terminal, locking and restarting, and other programs. Which ports those may reach is under **Settings**. Switching something off ends it at once for people who are connected.
- The desktop app opens other computers and looks after this one, in two pages that are kept apart. The page that opens other computers can't read or change who gets into yours, and neither page can open the other's storage.
- While someone is connected, a bar on the PC's screen says who, with a button to end it. The history lists every connection, and every wrong access password.

## Accounts

- Passwords are stored as scrypt hashes. Signing in is limited to 8 wrong attempts per account and 20 per address within 15 minutes. That also holds for attempts sent at the same moment.
- Two-step sign-in uses the usual 6-digit codes (TOTP). Each code works once.
- Every sign-in can be ended from **Account**, which also ends the sessions it opened.

- A sign-in lasts 30 days. Then you sign in again, and whatever it still had open ends.

## Who could attack, and what stops them

| Who | What stops them | What is left |
|---|---|---|
| **Someone on the network in between** | HTTPS, and the encryption inside it that only your two devices can open. Changed, repeated, missing and swapped messages end the connection. | They can see that you use OrbitDesk, and can cut the connection. |
| **Someone who controls the server** | The PC proves who it is with its own key. The server never sees the access password or what happens in a session. | They see who connects to what and when. They can change the web page, so use an app if you don't run the server yourself. And with Allow alone, they could put your name in the box. The access password prevents that. |
| **Someone who guesses passwords** | The limits on signing in and on the access password, and two-step sign-in. | They can use up your attempts, so that you wait 15 minutes too. |
| **Someone you share a PC with** | What you allow under **Who gets in**, the access password, and Allow. | Whoever may use the mouse or the terminal can do what you can do on that PC. |
| **Someone with a device you're signed in on** | The access password, which is never saved. You can end the sign-in from **Account** on another device. | Without an access password, someone at the PC still has to press Allow, unless that device has full access. If you lose such a device, end its full access under **This PC** and its sign-in under **Account**. |
| **A program running as you, on either side** | Nothing in OrbitDesk. It can already do what you can. | |

## Known limits

- Nobody from outside has audited OrbitDesk yet.
- The part of the desktop app that opens other computers and `orbit` keep your sign-in, and the secrets for full access, in a file in your user folder, not in the system's key store. The Android app keeps it in its own private storage.
- The secrets for two-step sign-in are readable in the server's database, so keep that file and its backups to yourself.
- The keys of a session are made when it starts and stay the same until it ends.
- There are no passkeys yet.

## What the apps contact by themselves

Your own server, and besides that only these:

- **GitHub, once a day**, to see whether a newer version is out. GitHub sees your internet address and nothing about you or your computers. Nothing is downloaded or installed without you. You can turn it off in the desktop app under **Settings**, in the Android app under **Account**, and for `orbit` by setting `ORBIT_NO_UPDATE_CHECK=1`.
- **Google's and Cloudflare's STUN servers**, when you open a screen. They tell each device its own internet address, so that the two can find a direct way to each other. They don't see the picture.
- **Cloudflare or Tailscale**, if you chose one of them to reach the PC. OrbitDesk also downloads their program from them if it isn't there yet, and checks who signed it.

The Android app uses the camera only while the page for scanning the QR code is open. The picture is read on the phone and isn't kept or sent.

There are no statistics, and nothing is reported to the people who make OrbitDesk.

## Reporting a problem

If you find a security problem, please [report it privately](https://github.com/Destroyerved/orbitdesk/security/advisories/new) instead of opening an issue.
