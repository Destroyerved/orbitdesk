// The PCs in the demo.
import { DemoFiles } from './files.js';

const GB = 1024 ** 3;
const ALL = { view: true, control: true, clipboard: true, terminal: true, files: true, tunnels: false, power: true, audio: false };

const WELCOME = `Welcome to OrbitDesk!

This PC lives in your browser tab, but
the web app around it is the real one.
Every click, key and picture is encrypted
end to end before it reaches this screen.

Try this:
- type here
- drag a window by its title
- draw something in Paint
- open the shell and run: cat Documents/notes.txt
`;

const windowsDisk = (extra = {}) => new DemoFiles({
  windows: true,
  home: 'C:\\Users\\demo',
  tree: {
    Users: {
      demo: {
        Desktop: { 'todo.txt': 'Back up the photos\nTry OrbitDesk on my phone\n' },
        Documents: {
          'notes.txt': WELCOME,
          'budget.csv': 'month,rent,food,travel\nOct,820,310,95\nNov,820,287,140\nDec,820,365,60\n',
          ...extra,
        },
        Downloads: { 'readme.md': '# Downloads\n\nDrop a file on the file manager and it lands on this PC.\n' },
        Pictures: {},
      },
    },
    Windows: { 'win.ini': '; for 16-bit app support\n' },
  },
});

export const machines = [
  {
    id: 'studio', name: 'Studio PC', platform: 'win32', online: true, user: 'demo', permissions: ALL,
    notes: 'C:\\Users\\demo\\Documents\\notes.txt', displays: 2,
    colors: ['#0c4a6e', '#0369a1', '#0f766e'],
    files: windowsDisk({ 'project-plan.md': '# Project plan\n\n1. Ship the relay\n2. Invite the team\n3. Celebrate\n' }),
    info: { hostname: 'STUDIO-01', os: 'Windows 11 Pro', arch: 'x64', cpu: 23, cpuModel: 'AMD Ryzen 7 7700', cores: 16, memTotal: 32 * GB, memFree: 18.4 * GB, uptime: 3 * 86400 + 4000 },
  },
  {
    id: 'atlas', name: 'Home Server', platform: 'linux', online: true, user: 'demo', permissions: ALL,
    notes: '/home/demo/Documents/notes.txt', displays: 1,
    colors: ['#3b0764', '#6d28d9', '#9d174d'],
    files: new DemoFiles({
      windows: false,
      home: '/home/demo',
      tree: {
        etc: { hostname: 'atlas\n', 'os-release': 'NAME="Debian GNU/Linux"\nVERSION_ID="13"\n' },
        home: { demo: {
          Documents: { 'notes.txt': WELCOME },
          services: { 'compose.yml': 'services:\n  orbitdesk:\n    image: orbitdesk\n    ports: ["7443:7443"]\n', 'backup.sh': '#!/bin/sh\nrsync -a /srv/photos /mnt/backup\n' },
        } },
        var: { log: { 'orbitdesk.log': '[relay] listening on :7443\n[relay] session opened (ciphertext only)\n[relay] session closed after 412 s\n' } },
      },
    }),
    info: { hostname: 'atlas', os: 'Debian 13', arch: 'x64', cpu: 9, cpuModel: 'Intel N100', cores: 4, memTotal: 16 * GB, memFree: 11.2 * GB, uptime: 61 * 86400 },
  },
  {
    id: 'office', name: 'Office PC', platform: 'win32', online: true, user: 'demo', permissions: ALL, password: 'orbit',
    notes: 'C:\\Users\\demo\\Documents\\notes.txt', displays: 1,
    colors: ['#7c2d12', '#c2410c', '#a16207'],
    files: windowsDisk(),
    info: { hostname: 'OFFICE-14', os: 'Windows 11 Pro', arch: 'x64', cpu: 34, cpuModel: 'Intel Core i5-13500', cores: 20, memTotal: 16 * GB, memFree: 6.1 * GB, uptime: 9 * 3600 },
  },
  {
    id: 'maya', name: "Maya's Laptop", platform: 'win32', online: true, user: 'maya', owner: false, ownerEmail: 'maya@orbitdesk.demo',
    permissions: { ...ALL, terminal: false, power: false }, viewOnly: true,
    notes: 'C:\\Users\\demo\\Documents\\notes.txt', displays: 1,
    colors: ['#14532d', '#15803d', '#0e7490'],
    files: windowsDisk(),
    info: { hostname: 'MAYA-LT', os: 'Windows 11 Home', arch: 'x64', cpu: 17, cpuModel: 'Intel Core Ultra 5', cores: 14, memTotal: 16 * GB, memFree: 7.7 * GB, uptime: 5 * 3600 },
  },
  {
    id: 'attic', name: 'Attic Mac mini', platform: 'darwin', online: false, user: 'demo', permissions: ALL, displays: 1,
    info: { hostname: 'attic', os: 'macOS', arch: 'arm64', memTotal: 8 * GB, memFree: 5 * GB },
  },
];
