# Run your own server

OrbitDesk Host has a server built in, so you only need this page if you want one that doesn't depend on a PC being on: for several computers, for a team, or under your own domain.

The server handles accounts and passes sessions between two devices. The smallest virtual machine you can rent is enough for it.

## With Docker

```bash
git clone https://github.com/Destroyerved/orbitdesk.git
cd orbitdesk
docker compose up -d
```

It listens on port 7443 and keeps its data in the volume `orbitdesk_data`.

## Without Docker

With [Node.js](https://nodejs.org) 22.13 or newer:

```bash
npm install
npm run server
```

It listens on `http://127.0.0.1:7443`. The web app is at `/app`.

## Give it an address

Browsers only allow encryption and the clipboard on HTTPS pages, so the server needs a domain with a certificate. A reverse proxy does that. With [Caddy](https://caddyserver.com) it is two lines, and the certificate comes by itself:

```text
desk.example.com {
  reverse_proxy 127.0.0.1:7443
}
```

Set `ORBIT_PUBLIC_URL=https://desk.example.com`, so the server shows the right links. With another proxy, make sure it passes WebSockets on.

## The first account

Open `/app` and create an account. The first one runs the server: it can invite people and change settings under **People**. After that, new people need an invite code from there, unless you decide otherwise.

Then connect your computers. In the web app press **Add a computer**. It shows an address and a code. On the computer, open OrbitDesk Host, press **I already have an OrbitDesk account**, and enter them there.

If you can't sign in any more, these run on the server itself:

```bash
node server/src/cli.js invite                          # an invite code. --admin for an administrator
node server/src/cli.js reset-2fa sam@example.com       # turn off someone's two-step sign-in
node server/src/cli.js set-registration invite         # who can create an account: open, invite or closed
```

With Docker, put `docker compose exec orbitdesk` in front of them.

## Settings

Set these as environment variables.

| Name | Default | What it is |
| :--- | :--- | :--- |
| `ORBIT_PORT` | `7443` | The port to listen on |
| `ORBIT_HOST` | `127.0.0.1` | The address to listen on. `0.0.0.0` for all, as in Docker |
| `ORBIT_PUBLIC_URL` | | The address people use, such as `https://desk.example.com` |
| `ORBIT_DATA` | `server/data` | The folder with the database and the downloads |
| `ORBIT_DOWNLOADS` | `downloads` in the data folder | Setup files in here are offered on the server's own website |
| `ORBIT_SESSION_DAYS` | `30` | How long a sign-in lasts |
| `ORBIT_TRUST_PROXY` | `loopback` | Which proxies may say who the visitor is. See [Express](https://expressjs.com/en/guide/behind-proxies.html) |
| `ORBIT_TLS_CERT`, `ORBIT_TLS_KEY` | | Certificate and key files, to serve HTTPS without a proxy |

## Back it up

Copy the data folder while the server is stopped. It holds the accounts, the list of computers and the history. It holds no session content, because the server never sees any.
