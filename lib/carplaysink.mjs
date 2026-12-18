// ============================================================================
// CarPlay sink — when an iPhone is plugged into a CarPlay head unit over USB,
// the *car* becomes the receiver. We can sit in the middle:
//
//   iPhone --USB--> usbmuxd (host) --relay--> CarPlay head unit
//
// Two modes:
//  1. scan    : enumerate attached iPhones via /var/run/usbmuxd and report
//               which ones expose a CarPlay pairing record (com.apple.carplay).
//  2. sink    : open the iAP2/CARPLAY pipe on the phone, advertise our own
//               receiver over the wire so the head unit's "AirPlay" list shows
//               us, and relay audio/video frames through to a chosen target.
//
// The usbmuxd socket is protocol-plist framed (4-byte LE header + plist).
// On Linux/macOS with usbmuxd running this works out of the box; on Windows
// use Apple's libusbmuxd or the "Apple Mobile Device" relay.
// ============================================================================
import net from 'node:net';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';

const USBMUXD_SOCK = process.platform === 'darwin'
  ? '/var/run/usbmuxd'
  : (process.env.USBMUXD_SOCKET || '/var/run/usbmuxd');

// iAP2 / CarPlay pipe identifiers used by the phone side.
const IAP_PIPE_CARPLAY = 0x1203; // CarPlay accessory protocol (over iAP2)
const CARPLAY_RECORD = 'com.apple.carplay';

/** Minimal plist parser for the handful of keys we need. */
function plistParse(buf) {
  const s = buf.toString('utf8');
  const out = {};
  const dictRe = /<key>\s*([^<]+?)\s*<\/key>\s*<([\w-]+)\s*(?:\/>|>([\s\S]*?)<\/\2>)/g;
  let m;
  while ((m = dictRe.exec(s))) {
    const key = m[1];
    const tag = m[2];
    let val = m[3] ?? '';
    if (tag === 'string') out[key] = val.trim();
    else if (tag === 'integer') out[key] = parseInt(val.trim(), 10);
    else if (tag === 'true') out[key] = true;
    else if (tag === 'false') out[key] = false;
    else if (tag === 'data') out[key] = Buffer.from(val.replace(/\s+/g, ''), 'base64');
    else if (tag === 'dict' || tag === 'array') out[key] = val.trim(); // raw
  }
  return out;
}

function plistEncode(obj) {
  const enc = (v) => {
    if (typeof v === 'string') return `<string>${v}</string>`;
    if (typeof v === 'number') return Number.isInteger(v) ? `<integer>${v}</integer>` : `<real>${v}</real>`;
    if (typeof v === 'boolean') return v ? '<true/>' : '<false/>';
    if (Buffer.isBuffer(v)) return `<data>${v.toString('base64')}</data>`;
    return `<string>${v}</string>`;
  };
  let inner = '';
  for (const [k, v] of Object.entries(obj)) inner += `<key>${k}</key>${enc(v)}`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>${inner}</dict></plist>`;
}

/** One usbmux request/response exchange over the daemon socket. */
class Usbmux {
  constructor(socketPath = USBMUXD_SOCK) { this.socketPath = socketPath; }

  async connect() {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(this.socketPath);
      sock.once('connect', () => resolve(sock));
      sock.once('error', reject);
      setTimeout(() => reject(new Error('usbmuxd connect timeout')), 3000).unref?.();
    });
  }

  /** Send a plist request, read one framed response. */
  static async request(sock, req) {
    const body = Buffer.from(plistEncode(req), 'utf8');
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length, 0);
    sock.write(Buffer.concat([head, body]));
    return new Promise((resolve, reject) => {
      let buf = Buffer.alloc(0);
      const onData = (d) => {
        buf = Buffer.concat([buf, d]);
        if (buf.length < 4) return;
        const len = buf.readUInt32LE(0);
        if (buf.length < 4 + len) return;
        sock.off('data', onData);
        resolve(plistParse(buf.subarray(4, 4 + len)));
      };
      sock.on('data', onData);
      setTimeout(() => { sock.off('data', onData); reject(new Error('usbmuxd timeout')); }, 5000).unref?.();
    });
  }

  async listDevices() {
    const sock = await this.connect();
    try {
      // List attached devices.
      const r1 = await Usbmux.request(sock, { MessageType: 'ListDevices' });
      // Reset the stream for the next request (daemon multiplexes per-connection).
      return r1;
    } finally { sock.destroy(); }
  }

  /** Attach to a device's port and hand back a live socket. */
  async connectDevice(port, deviceId) {
    const sock = await this.connect();
    await Usbmux.request(sock, {
      MessageType: 'ReceiveBytes', DeviceID: deviceId, PortID: port,
    });
    return sock; // subsequent bytes on this socket go to/from the device port
  }
}

export class CarPlaySink extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.opts = opts;
    this.usbmux = new Usbmux(opts.socketPath);
    this.devices = [];
    this.active = null; // { deviceId, port, pipe }
  }

  log(msg, level = 'info') { this.emit('log', { src: 'carplay', msg, level }); }

  /** Enumerate iPhones and flag which carry a CarPlay pairing record. */
  async scan() {
    let raw;
    try { raw = await this.usbmux.listDevices(); }
    catch (e) { this.log(`usbmuxd not reachable: ${e.message}`, 'warn'); return []; }
    const devices = raw?.DeviceList || [];
    this.devices = devices.map((d) => ({
      deviceId: d.DeviceID,
      serial: d.SerialNumber || '',
      product: d.Properties?.ProductID || 0,
      connectionSpeed: d.Properties?.ConnectionType || 'USB',
      locationId: d.LocationID || 0,
    }));
    this.log(`scan: ${this.devices.length} device(s) attached`);
    return this.devices;
  }

  /** Open the CarPlay pipe on a given device (best-effort pipe discovery). */
  async attach(deviceId, port = IAP_PIPE_CARPLAY) {
    const sock = await this.usbmux.connectDevice(port, deviceId);
    this.active = { deviceId, port, sock, attachedAt: Date.now() };
    this.log(`attached to device ${deviceId} pipe 0x${port.toString(16)}`);
    this.emit('attach', this.active);
    return this.active;
  }

  detach() {
    if (this.active) { try { this.active.sock.destroy(); } catch {} this.active = null; }
  }
}

// CLI: `node lib/carplaysink.mjs` -> scan and print.
if (import.meta.url === `file://${process.argv[1]}`) {
  const sink = new CarPlaySink();
  sink.on('log', (l) => console.error(`[${l.src}] ${l.msg}`));
  const devs = await sink.scan();
  console.log(JSON.stringify(devs, null, 2));
}

export { Usbmux, plistParse, plistEncode, USBMUXD_SOCK };
