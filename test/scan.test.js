// The QR code with a PC's address, from OrbitDesk's own page to the phone's camera.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import QRCode from 'qrcode';
import { addressIn } from '../web/scan.js';

const jsQR = createRequire(import.meta.url)('jsqr');

test('it takes the address of a server and nothing else', () => {
  assert.equal(addressIn('https://my-pc.tail1234.ts.net/app'), 'https://my-pc.tail1234.ts.net');
  assert.equal(addressIn(' https://desk.example.com:8443/ '), 'https://desk.example.com:8443');
  assert.equal(addressIn('http://127.0.0.1:7443'), 'http://127.0.0.1:7443');
  for (const other of ['', 'hello', 'desk.example.com', 'javascript:alert(1)', 'https://example.com/menu.pdf', 'https://example.com/?a=1',
    'https://you@example.com/', 'WIFI:S:home;T:WPA;P:secret;;', 'https://a b.com', 'orbitdesk://connect?server=https://x.y']) assert.equal(addressIn(other), null, other);
});

test('a code on a screen can be read from an angle, small, and in poor light', () => {
  const text = 'https://desktop-4f7k2l.tail93ab1c.ts.net/app';
  const { data: dots, size } = QRCode.create(text).modules;
  const side = 400; // as in scan.js
  const dark = (u, v) => { // u and v over the code and the white around it
    const [x, y] = [Math.floor(u * (size + 8)) - 4, Math.floor(v * (size + 8)) - 4];
    return x >= 0 && y >= 0 && x < size && y < size && dots[y * size + x];
  };
  const photo = ({ turn, tilt, scale, noise }) => {
    const pixels = new Uint8ClampedArray(side * side * 4);
    let seed = 7;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      let light = 0;
      for (const [ox, oy] of [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]]) { // the camera has four dots for one of these, each with its own noise
        const [px, py] = [(x + ox - side / 2) / scale, (y + oy - side / 2) / scale];
        const depth = 1 + tilt * px;
        const [u, v] = [(px * Math.cos(turn) - py * Math.sin(turn)) / depth + 0.5, (px * Math.sin(turn) + py * Math.cos(turn)) / depth + 0.5];
        light += (u < 0 || v < 0 || u > 1 || v > 1 ? 60 : dark(u, v) ? 45 : 170) + noise * random();
      }
      const at = (y * side + x) * 4;
      pixels[at] = pixels[at + 1] = pixels[at + 2] = light / 4 + 40 * (x / side);
      pixels[at + 3] = 255;
    }
    return jsQR(pixels, side, side, { inversionAttempts: 'dontInvert' })?.data;
  };
  assert.equal(photo({ turn: 0, tilt: 0, scale: 300, noise: 0 }), text);
  assert.equal(photo({ turn: 0.3, tilt: 0.25, scale: 240, noise: 20 }), text);
  assert.equal(photo({ turn: -1.2, tilt: -0.2, scale: 170, noise: 20 }), text);
  assert.equal(photo({ turn: 3, tilt: 0.1, scale: 340, noise: 20 }), text);
});
