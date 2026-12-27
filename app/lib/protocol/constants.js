export const PROTOCOL_VERSION = 1;
export const APP_NAME = 'OrbitDesk';

// Logical channels multiplexed over a session (relay pipe or WebRTC data channel).
export const CH = Object.freeze({
  CTRL: 0,    // JSON: session control, WebRTC signaling, clipboard, power, sysinfo
  INPUT: 1,   // JSON arrays: mouse / keyboard / text
  TERM: 2,    // JSON + binary streams: PTY shells
  FILES: 3,   // JSON + binary streams: file manager & transfers
  TUNNEL: 4,  // JSON + binary streams: TCP port forwarding (ssh, sftp, rdp, …)
  SCREEN: 5,  // binary: JPEG frames when WebRTC video is unavailable
  SOUND: 6,   // binary: 16-bit samples when WebRTC sound is unavailable; the stream id is their rate
});

export const FRAME_JSON = 0;
export const FRAME_BIN = 1;

// What a computer lets others do.
export const DEFAULT_PERMISSIONS = Object.freeze({
  view: true, control: true, clipboard: true, terminal: true,
  files: true, tunnels: true, power: true, audio: false,
});

export const DEFAULT_TUNNEL_TARGETS = ['127.0.0.1:22', '127.0.0.1:21', '127.0.0.1:3389', '127.0.0.1:5900'];

export const CHUNK_SIZE = 64 * 1024;
export const HIGH_WATER = 4 * 1024 * 1024;
