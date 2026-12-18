// mDNS/Bonjour discovery for AirPlay receivers, CarPlay head units, and cast devices.
import { Bonjour } from 'bonjour-service';
import dgram from 'node:dgram';

/** Service types we watch and what they mean. */
// bonjour-service formats `type` as `_<type>._<protocol>`; pass bare names.
const WATCH = [
  // Classic AirPlay audio/video receivers (AirTunes / AirPlay Video).
  { type: 'airplay', kind: 'receiver' },
  // RAOP/AirTunes-only receivers (old Airport Express, some TVs/projectors).
  { type: 'raop', kind: 'raop' },
  // CarPlay head units advertising over Wi-Fi / network (wireless CarPlay + some wired units).
  { type: 'carplay', kind: 'carplay' },
  // Google Cast / Chromecast / AirPlay-2-Cast bridges.
  { type: 'googlecast', kind: 'cast' },
];

export class Discovery {
  constructor(bus) {
    this.bus = bus;
    this.bonjour = new Bonjour();
    /** id -> receiver record */
    this.receivers = new Map();
    this.watchers = [];
  }

  start() {
    for (const w of WATCH) {
      try {
        const brw = this.bonjour.find({ type: w.type });
        brw.on('up', (svc) => this._onUp(w, svc));
        brw.on('down', (svc) => this._onDown(w, svc));
        this.watchers.push(brw);
      } catch (e) {
        this.bus.emit('log', { level: 'warn', src: 'discovery', msg: `browse ${w.type} failed: ${e.message}` });
      }
    }
    // NOTE: bonjour-service emits 'up'/'down' on each Browser (brw), not on the
    // Bonjour root instance; the watchers above already cover every service type.
  }

  stop() {
    for (const w of this.watchers) { try { w.stop(); } catch {} }
    try { this.bonjour.destroy(); } catch {}
  }

  _key(svc) {
    return `${svc.type}|${svc.name || svc.host || ''}`.toLowerCase();
  }

  _onUp(w, svc) {
    const rec = this._recordFromSvc(w.kind, svc);
    if (!rec) return;
    const isNew = !this.receivers.has(rec.id);
    this.receivers.set(rec.id, rec);
    this.bus.emit('receiver', rec);
    if (isNew) this.bus.emit('log', { level: 'info', src: 'discovery', msg: `found ${rec.kind} "${rec.name}" at ${rec.address}:${rec.port}` });
  }

  _onDown(w, svc) {
    const key = this._key(svc);
    for (const [rid, rec] of this.receivers) {
      if (rec.mdnsKey === key) {
        rec.online = false;
        rec.lastSeen = Date.now();
        this.bus.emit('receiver', rec);
        this.bus.emit('log', { level: 'warn', src: 'discovery', msg: `lost ${rec.kind} "${rec.name}"` });
      }
    }
  }

  _recordFromSvc(kind, svc) {
    const name = svc.txt?.name || svc.name || '?';
    const address = (svc.referencedAddresses && svc.referencedAddresses[0]) || svc.address || svc.host;
    if (!address) return null;
    const port = svc.port || 7000;
    const key = this._key(svc);
    let rec = this.receivers.get(`${kind}:${name}`);
    if (!rec) {
      // merge with an existing record for the same name (e.g. raop + airplay pair)
      for (const r of this.receivers.values()) {
        if (r.name === name && r.address === address) { rec = r; break; }
      }
    }
    const out = rec || {
      id: `${kind}:${name}:${address}`,
      mdnsKey: key,
      name, kind, address, port,
      online: true,
      firstSeen: Date.now(), lastSeen: Date.now(),
      txt: {}, features: [], source: 'mdns',
    };
    out.mdnsKey = key;
    out.kind = out.kind === 'receiver' && kind !== 'receiver' ? kind : out.kind;
    out.address = address;
    out.port = port;
    out.online = true;
    out.lastSeen = Date.now();
    if (svc.txt) {
      for (const [k, v] of Object.entries(svc.txt)) {
        if (v !== undefined && v !== null) out.txt[k] = String(v);
      }
    }
    // Derive feature flags from TXT.
    const f = out.features;
    const setF = (n) => { if (!f.includes(n)) f.push(n); };
    const t = out.txt;
    if (t.src !== undefined || t.md === 'AirPlay') setF('video');
    if (t.ps === 'false' || t.md === 'AirPort') setF('audio-only');
    if (t.ff) setF(`flags:${t.ff}`);
    if (t.pk) setF('pairing-keys-present');
    if (t.vv) setF(`vv:${t.vv}`);
    if (t.srcvers) setF(`srcvers:${t.srcvers}`);
    if (/carplay/i.test(t.md || '') || /carplay/i.test(name)) setF('carplay-head-unit');
    return out;
  }

  list() {
    const now = Date.now();
    // Drop records not seen for a while (bonjour 'down' can miss).
    for (const [rid, rec] of this.receivers) {
      if (!rec.online && now - rec.lastSeen > 120_000) this.receivers.delete(rid);
    }
    return [...this.receivers.values()];
  }

  get(idv) { return this.receivers.get(idv); }

  /** Register a receiver discovered by other means (usbmux CarPlay sink, manual scan). */
  addManual(rec) {
    if (!rec.id) rec.id = `manual:${rec.name}:${rec.address}`;
    rec.source = rec.source || 'manual';
    rec.online = true;
    rec.lastSeen = Date.now();
    this.receivers.set(rec.id, rec);
    this.bus.emit('receiver', rec);
    return rec;
  }

  remove(idv) { this.receivers.delete(idv); }
}

/** One-shot active probe: send an M-DNS query for _airplay._tcp and collect answers. */
export async function probeAirPlay(timeoutMs = 3000) {
  return new Promise((resolve) => {
    const results = [];
    try {
      const sock = dgram.createSocket('udp4');
      const q = Buffer.concat([
        Buffer.from([0x2a, 0x38, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
        Buffer.from([0x07, 0x5f, 0x61, 0x69, 0x72, 0x70, 0x6c, 0x61, 0x79]), // _airplay
        Buffer.from([0x04, 0x5f, 0x74, 0x63, 0x70]), // _tcp
        Buffer.from([0x07, 0x6c, 0x6f, 0x63, 0x61, 0x6c]), // local
        Buffer.from([0x00, 0x00, 0x21, 0x00, 0x01]),
      ]);
      sock.once('message', (msg, rinfo) => {
        results.push({ address: rinfo.address });
        // naive parse of PTR names is enough for a probe summary
      });
      sock.send(q, 5353, '224.0.0.251');
      setTimeout(() => { try { sock.close(); } catch {} resolve(results); }, timeoutMs);
    } catch { resolve(results); }
  });
}
