// End-to-end crypto for OrbitDesk sessions (WebCrypto only — no dependencies).
//
//  * Every host has a long-lived ECDSA P-256 identity key. The public half is
//    registered with the server at enrollment and pinned by clients (TOFU).
//  * Each session does an ephemeral ECDH P-256 exchange. The host signs the
//    handshake transcript with its identity key, so a malicious or compromised
//    relay server cannot man-in-the-middle the session.
//  * Traffic keys are derived with HKDF-SHA256, one per direction, and frames are
//    sealed with AES-256-GCM using an implicit 96-bit counter nonce. A frame that
//    is dropped, replayed or reordered fails authentication and kills the pipe.

import { utf8, concat, b64, unb64, hex, toU8 } from './bytes.js';

const subtle = globalThis.crypto.subtle;
const EC = { name: 'ECDSA', namedCurve: 'P-256' };
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const SIG = { name: 'ECDSA', hash: 'SHA-256' };

export async function sha256(data) {
  return new Uint8Array(await subtle.digest('SHA-256', typeof data === 'string' ? utf8(data) : toU8(data)));
}

/** Create a new host identity. Returns base64url raw public key + private JWK. */
export async function generateIdentity() {
  const kp = await subtle.generateKey(EC, true, ['sign', 'verify']);
  const publicKey = b64(new Uint8Array(await subtle.exportKey('raw', kp.publicKey)));
  const privateJwk = await subtle.exportKey('jwk', kp.privateKey);
  return { publicKey, privateJwk };
}

export async function importIdentityPrivate(jwk) {
  return subtle.importKey('jwk', jwk, EC, false, ['sign']);
}

export async function importIdentityPublic(publicKeyB64) {
  return subtle.importKey('raw', unb64(publicKeyB64), EC, false, ['verify']);
}

/** Human-comparable fingerprint of an identity public key, e.g. "3F2A-91C0-…". */
export async function fingerprint(publicKeyB64) {
  const h = hex((await sha256(unb64(publicKeyB64))).subarray(0, 12)).toUpperCase();
  return h.match(/.{4}/g).join('-');
}

export async function sign(privateKey, data) {
  return new Uint8Array(await subtle.sign(SIG, privateKey, toU8(data)));
}

export async function verify(publicKey, signature, data) {
  return subtle.verify(SIG, publicKey, toU8(signature), toU8(data));
}

export async function ephemeral() {
  const kp = await subtle.generateKey(ECDH, false, ['deriveBits']);
  const pub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  return { privateKey: kp.privateKey, publicRaw: pub };
}

export function transcript(sid, clientEph, hostEph) {
  return concat(utf8('orbitdesk/v1|' + sid + '|'), clientEph, utf8('|'), hostEph);
}

/** Derive the two directional AES-GCM keys for a session. */
export async function deriveSessionKeys(myEphPrivate, peerEphRaw, transcriptBytes) {
  const peer = await subtle.importKey('raw', toU8(peerEphRaw), ECDH, false, []);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: peer }, myEphPrivate, 256);
  const ikm = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const salt = await sha256(transcriptBytes);
  const mk = (info) => subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: utf8(info) },
    ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { c2h: await mk('orbitdesk c2h'), h2c: await mk('orbitdesk h2c') };
}

/** One direction of an AES-GCM stream with an implicit counter nonce. */
export class FrameCipher {
  constructor(key) { this.key = key; this.counter = 0n; }
  _nonce() {
    const iv = new Uint8Array(12);
    new DataView(iv.buffer).setBigUint64(4, this.counter);
    this.counter++;
    return iv;
  }
  async seal(plain) {
    return new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: this._nonce() }, this.key, toU8(plain)));
  }
  async open(sealed) {
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: this._nonce() }, this.key, toU8(sealed)));
  }
}
