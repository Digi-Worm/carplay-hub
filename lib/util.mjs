// Shared helpers: ids, base32 decode (pair-verify keys), fp pairs.
import { randomBytes } from 'node:crypto';

export function id(prefix = 'id') {
  return `${prefix}_${randomBytes(4).toString('hex')}`;
}

/** Decode an RFC 6070-style base32 string (AirPlay pair-verify keys are hex-ish base32). */
export function b32decode(s) {
  const D = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  s = String(s || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const c of s) {
    const idx = D.indexOf(c);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Parse "name=hex" pair-verify / record pairs from RTSP headers. */
export function parsePairs(str) {
  const out = {};
  for (const part of String(str || '').split(',')) {
    const m = part.match(/^\s*([A-Za-z0-9_\-]+)\s*=\s*([0-9a-fA-F]+)\s*$/);
    if (m) out[m[1].toLowerCase()] = Buffer.from(m[2], 'hex');
  }
  return out;
}

export function pairsToHex(obj) {
  const parts = [];
  for (const [k, v] of Object.entries(obj)) {
    parts.push(`${k}=${Buffer.isBuffer(v) ? v.toString('hex') : String(v)}`);
  }
  return parts.join(',');
}

/** Split "ip:port" or host into pieces. */
export function splitHostPort(host, port) {
  if (host.startsWith('[')) {
    const m = host.match(/^\[([^\]]+)\]:(\d+)$/);
    if (m) return [m[1], Number(m[2])];
    return [host.slice(1, -1), port];
  }
  const i = host.lastIndexOf(':');
  if (i > -1 && /^\d+$/.test(host.slice(i + 1))) return [host.slice(0, i), Number(host.slice(i + 1))];
  return [host, port];
}

export function fmtBytes(n) {
  if (!n || n < 0) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${i === 0 ? n : n.toFixed(1)} ${u[i]}`;
}

export function nowMs() { return Date.now(); }

/** Simple event emitter with .on/.emit (node EventEmitter is fine too but keep light). */
export class Bus {
  constructor() { this._l = new Map(); }
  on(ev, fn) { (this._l.get(ev) || this._l.set(ev, []).get(ev)).push(fn); return () => this.off(ev, fn); }
  off(ev, fn) { const a = this._l.get(ev); if (a) { const i = a.indexOf(fn); if (i > -1) a.splice(i, 1); } }
  emit(ev, ...args) { for (const fn of (this._l.get(ev) || []).slice()) { try { fn(...args); } catch {} } }
}
