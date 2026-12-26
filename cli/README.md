# orbit

Your own computers, from a terminal. `orbit` is the command line for
[OrbitDesk](https://github.com/Destroyerved/orbitdesk), open-source remote access to your own
computers, through a server you run yourself.

```
npm install -g https://github.com/Destroyerved/orbitdesk/releases/latest/download/orbitdesk-cli.tgz
orbit
```

It needs [Node.js](https://nodejs.org) 22.13 or newer, and works on Windows, Linux, macOS and
Termux on Android. The computers you want to reach need OrbitDesk Host.

The first time, it asks for the address of your server and for your OrbitDesk email and password:

- On the PC that runs OrbitDesk Host, press Enter to use the address shown.
- Anywhere else, enter the address OrbitDesk Host shows on its **This PC** page.

On its own, `orbit` opens a full-screen app: choose a computer, then open a shell, browse its
files, start SSH or bring one of its ports to your device. For scripts, everything is also a
command:

```
orbit login desk.example.com          sign in
orbit devices                         list your computers
orbit shell studio-pc                 open a shell
orbit files studio-pc get C:\notes.txt
orbit tunnel studio-pc 3389           Remote Desktop, without opening a port
orbit ssh home-server sam
```

When a newer version is out, `orbit` says so and `orbit update` gets it. It asks GitHub once a day;
set `ORBIT_NO_UPDATE_CHECK=1` to stop that.

`orbit help` lists every command. Traffic is encrypted between your device and the computer you
connect to. The server passes it on and cannot read it.
