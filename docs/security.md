# How the security works

## What the server can and can't see

The server knows who has an account, which computers belong to it, and who connected to which one, when, for how long and how much was sent. It passes the encrypted sessions on. It can't see the screen, the keys you press, the clipboard, shells, files or tunnels.

The same goes for whatever is in front of the server: Cloudflare, Tailscale or your own proxy.

There are two limits to that:

- **In a browser, the page comes from the server.** Someone who controls the server could change the page. That's why you run it yourself, and why the desktop and Android apps carry their own copy.
- **Cloudflare opens the HTTPS connection** when you use the way called "Just try it". So the page, your email and your OrbitDesk password pass through it readable. What happens inside a session, including the PC's access password, doesn't. Tailscale's public addresses are different: they end on your PC.

## A session, step by step

1. **The PC has an identity.** On its first start, OrbitDesk Host makes a key pair (ECDSA P-256). The private half stays on the PC, protected by Windows' or the desktop's own key store where there is one.
2. **Your device remembers it.** The first time you connect, your device keeps the PC's public key. If it is ever different, the connection stops and shows both fingerprints.
3. **Both sides make a fresh key** for this one session (ephemeral ECDH P-256). The PC signs the exchange with its identity, together with the session's number, so nobody in between can put in a key of their own.
4. **Everything is encrypted** with AES-256-GCM, with a separate key for each direction (HKDF-SHA256). Messages are counted, so one that is missing, repeated or out of order ends the session.
5. **Then the PC decides.** Only now, inside the encrypted session, does it ask for its access password, show the box with Allow and Refuse, or do both.

When the two devices can reach each other, the picture goes directly between them over WebRTC. That connection is agreed on inside the encrypted session.

The code is in [`packages/protocol/src`](../packages/protocol/src): `crypto.js` and `secure-pipe.js` are the ones to read.

## Letting people in

- The access password is stored as a scrypt hash. Eight wrong ones within ten minutes lock it until the ten minutes are over.
- In OrbitDesk Host, **Who gets in** has the choice of what it takes:
  - **The access password.** The only one that works when nobody is at the PC.
  - **The access password, and then Allow.** Someone at the PC has to agree as well, and the box only opens for people who know the password.
  - **Allow.** Someone at the PC has to agree each time, and no password is asked.
- The PC's owner decides what sessions can do: control, clipboard, shell, files, power, and which ports a tunnel may reach. Switching something off ends it at once for people who are connected.
- While someone is connected, a bar on the PC's screen says who, with a button to end it. The history lists every connection.

## Accounts

- Passwords are stored as scrypt hashes. Signing in is limited per address and per account.
- Two-step sign-in uses the usual 6-digit codes (TOTP). Each code works once.
- Every sign-in can be ended from **Account**, which also ends the sessions it opened.

## What the apps contact by themselves

Your own server, and besides that only these:

- **GitHub, once a day**, to see whether a newer version is out. GitHub sees your internet address and nothing about you or your computers. Nothing is downloaded or installed without you. You can turn it off in OrbitDesk Host under **Who gets in**, in the desktop and Android apps under **Account**, and for `orbit` by setting `ORBIT_NO_UPDATE_CHECK=1`.
- **Google's and Cloudflare's STUN servers**, when you open a screen. They tell each device its own internet address, so that the two can find a direct way to each other. They don't see the picture.
- **Cloudflare or Tailscale**, if you chose one of them to reach the PC. OrbitDesk Host also downloads their program from them if it isn't there yet, and checks who signed it.

There are no statistics, and nothing is reported to the people who make OrbitDesk.

## Reporting a problem

If you find a security problem, please [report it privately](https://github.com/Destroyerved/orbitdesk/security/advisories/new) instead of opening an issue.
