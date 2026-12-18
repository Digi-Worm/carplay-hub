#!/usr/bin/env node
// ============================================================================
// CarPlay Hub — server entry point.
//
//   http://<host>:8799  -> CarPlay control room UI (web app, installable on iOS)
//   /api/*              -> REST control API
//   /ws                 -> live events (receivers found/sessions/feedback)
//
// Wires together:
//   Discovery      — mDNS receivers on the LAN (TVs, CarPlay units, cast)
//   AirPlayServer  — our own receiver (the app's "AirPlay me" destination)
//   CarPlaySink    — wired-iPhone -> CarPlay head unit pipe relay
// ============================================================================
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';

import { Discovery } from './lib/discovery.mjs';
import { AirPlayServer } from './lib/airplay-server.mjs';
import { CarPlaySink } from './lib/carplaysink.mjs';
import { Bus, id as mkid } from './lib/util.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 8799);
const HOST = process.env.HOST || '0.0.0.0';

// ---------------------------------------------------------------- state ----
const bus = new Bus();
const config = {
  receiverName: process.env.RECEIVER_NAME || 'CarPlay Hub',
  pairVerifyPolicy: process.env.PAIR_VERIFY_POLICY || 'relaxed', // strict|relaxed|spoof
  advertise: process.env.ADVERTISE !== '0',
  rtspPort: Number(process.env.RTSP_PORT || 7000),
  httpPort: Number(process.env.HTTP_PORT || 5000),
};

const discovery = new Discovery(bus);
const airplay = new AirPlayServer({
  name: config.receiverName,
  pairVerifyPolicy: config.pairVerifyPolicy,
  advertise: config.advertise,
  rtspPort: config.rtspPort,
  httpPort: config.httpPort,
});
const carplay = new CarPlaySink();

// Active routes: which receiver a session is being sent to (fan-out map).
// routeId -> { receiverId | 'hub', label, createdAt }
const routes = new Map();

/** Sessions currently live on our own receiver. */
function hubSessions() {
  return [...airplay.sessions.values()].map((s) => ({
    id: s.id, protocol: s.protocol, content: s.content,
    startedAt: s.startedAt, bytes: s.bytes, clientId: s.clientId,
  }));
}

// ------------------------------------------------------------ broadcast ----
const wss = new WebSocketServer({ noServer: true });
function broadcast(type, payload) {
  const msg = JSON.stringify({ type, payload, ts: Date.now() });
  for (const c of wss.clients) if (c.readyState === WebSocket.OPEN) c.send(msg);
}

bus.on('receiver', (rec) => broadcast('receiver', rec));
bus.on('log', (l) => { console.log(`[${l.src}] ${l.msg}`); broadcast('log', l); });
airplay.on('log', (l) => bus.emit('log', l));
airplay.on('session-end', (s) => broadcast('hub-session-end', s));

setInterval(() => {
  broadcast('state', snapshot());
}, 5000).unref?.();

// ------------------------------------------------------------- snapshots ---
// Hide our own advertised hub (_airplay / _raop self-discovery) from the
// Receivers list — it is managed in "My hub" instead.
function isSelfHub(r) {
  const name = config.receiverName || 'CarPlay Hub';
  return r.kind !== 'carplay' && r.kind !== 'cast' && r.port === config.rtspPort &&
    (r.name === name || r.name.endsWith('@' + name));
}
function visibleReceivers() { return discovery.list().filter((r) => !isSelfHub(r)); }

function snapshot() {
  const recs = visibleReceivers();
  return {
    config: { ...config },
    receivers: recs,
    carplayDevices: carplay.devices,
    hubSessions: hubSessions(),
    routes: [...routes.values()],
    stats: {
      receiversOnline: recs.filter((r) => r.online).length,
      sessions: airplay.sessions.size,
      uptimeMs: Date.now() - startedAt,
    },
  };
}
const startedAt = Date.now();

// ------------------------------------------------------------------ API ----
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

async function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

const api = {
  'GET /api/state': async () => snapshot(),

  'GET /api/receivers': async () => ({ receivers: visibleReceivers() }),

  'POST /api/scan': async () => {
    // Force a fresh mDNS pass + CarPlay USB scan.
    const devs = await carplay.scan().catch(() => []);
    broadcast('carplay-devices', devs);
    return { scanned: true, devices: devs };
  },

  'POST /api/receiver': async (req) => {
    // Manually add a receiver by ip:port (for units that don't answer mDNS).
    const b = JSON.parse((await readBody(req)).toString() || '{}');
    if (!b.address) return [{ code: 400, body: { error: 'address required' } }];
    const rec = discovery.addManual({
      name: b.name || `Receiver ${b.address}`,
      kind: b.kind || 'receiver',
      address: b.address.split(':')[0],
      port: Number(String(b.address).split(':')[1] || 7000),
      features: [], txt: {}, source: 'manual',
    });
    return [{ code: 200, body: rec }];
  },

  'DELETE /api/receiver': async (req) => {
    const b = JSON.parse((await readBody(req)).toString() || '{}');
    discovery.remove(b.id);
    return [{ code: 200, body: { removed: b.id } }];
  },

  'POST /api/receiver/probe': async (req) => {
    // Server-side TCP reachability check for a discovered receiver (no CORS issue).
    const b = JSON.parse((await readBody(req)).toString() || '{}');
    if (!b.address) return { code: 400, body: { error: 'address required' } };
    const [host, port] = String(b.address).includes(':') ? String(b.address).split(':') : [b.address, 7000];
    const t0 = Date.now();
    const result = await new Promise((resolve) => {
      const sock = net.createConnection({ host, port: Number(port) || 7000 });
      const done = (ok, err) => { try { sock.destroy(); } catch {} resolve({ reachable: ok, ms: Date.now() - t0, error: err || null }); };
      sock.setTimeout(2500, () => done(false, 'timeout'));
      sock.once('connect', () => done(true));
      sock.once('error', (e) => done(false, e.code || e.message));
    });
    return { code: 200, body: { address: host, port: Number(port) || 7000, ...result } };
  },

  'POST /api/route': async (req) => {
    // Route a hub session to a receiver (fan-out), or record intent.
    const b = JSON.parse((await readBody(req)).toString() || '{}');
    const route = { id: mkid('rt'), sessionId: b.sessionId, target: b.target, label: b.label || '', createdAt: Date.now() };
    routes.set(route.id, route);
    broadcast('route', route);
    return [{ code: 200, body: route }];
  },

  'DELETE /api/route': async (req) => {
    const b = JSON.parse((await readBody(req)).toString() || '{}');
    routes.delete(b.id);
    broadcast('route-delete', { id: b.id });
    return [{ code: 200, body: { removed: b.id } }];
  },

  'POST /api/carplay/attach': async (req) => {
    const b = JSON.parse((await readBody(req)).toString() || '{}');
    if (!b.deviceId) return [{ code: 400, body: { error: 'deviceId required' } }];
    const a = await carplay.attach(b.deviceId, b.port);
    return [{ code: 200, body: { deviceId: a.deviceId, port: a.port, attachedAt: a.attachedAt } }];
  },

  'POST /api/carplay/detach': async () => {
    carplay.detach();
    broadcast('carplay-detach', {});
    return [{ code: 200, body: { ok: true } }];
  },

  'GET /api/config': async () => [{ code: 200, body: config }],

  'POST /api/config': async (req) => {
    const b = JSON.parse((await readBody(req)).toString() || '{}');
    for (const k of ['receiverName', 'pairVerifyPolicy', 'advertise']) if (k in b) config[k] = b[k];
    if ('rtspPort' in b) config.rtspPort = Number(b.rtspPort);
    if ('httpPort' in b) config.httpPort = Number(b.httpPort);
    airplay.opts.name = config.receiverName;
    airplay.opts.pairVerifyPolicy = config.pairVerifyPolicy;
    airplay.opts.advertise = config.advertise !== false;
    airplay.opts.rtspPort = config.rtspPort;
    airplay.opts.httpPort = config.httpPort;
    bus.emit('log', { src: 'config', msg: `config updated: ${JSON.stringify(b)}` });
    return [{ code: 200, body: config }];
  },

  'POST /api/hub/restart': async () => {
    // Restart our own receiver (e.g. after policy/name change).
    await airplay.stop().catch(() => {});
    airplay.sessions.clear();
    await airplay.start();
    bus.emit('log', { src: 'config', msg: 'hub receiver restarted' });
    return [{ code: 200, body: snapshot() }];
  },

  'GET /api/hub/sessions': async () => [{ code: 200, body: { sessions: hubSessions() } }],
};

// ---------------------------------------------------------------- server ---
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  // CORS preflight: lets an HTTPS-installed PWA call a cross-origin hub host.
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600',
    });
    return res.end();
  }
  const key = `${req.method} ${url.pathname}`;

  // API routes (exact match first).
  if (api[key]) {
    try {
      const r = await api[key](req, res, url);
      let status = 200;
      let body = r ?? {};
      if (Array.isArray(r)) {
        status = r[0]?.code || 200;
        body = r[0]?.body ?? r;
      } else if (r && typeof r.code === 'number' && 'body' in r) {
        status = r.code;
        body = r.body;
      }
      return json(res, status, body);
    } catch (e) {
      bus.emit('log', { src: 'api', msg: `${key} error: ${e.message}`, level: 'error' });
      return json(res, 500, { error: e.message });
    }
  }
  // Unknown API path -> JSON 404 (do not fall through to the SPA).
  if (url.pathname.startsWith('/api/')) {
    return json(res, 404, { error: 'not found', path: url.pathname });
  }

  // /api/receiver/<id> style (DELETE handled above via body; keep GET alias).
  const mApi = url.pathname.match(/^\/api\/receiver\/([^/]+)$/);
  if (mApi && req.method === 'GET') {
    const rec = discovery.get(decodeURIComponent(mApi[1]));
    return json(res, rec ? 200 : 404, rec || { error: 'not found' });
  }

  // Static files.
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  file = path.normalize(file).replace(/^\.\./g, '');
  const abs = path.join(PUBLIC_DIR, file);
  if (abs.startsWith(PUBLIC_DIR) && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
    const ext = path.extname(abs).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    return res.end(fs.readFileSync(abs));
  }

  // SPA fallback.
  const idx = path.join(PUBLIC_DIR, 'index.html');
  if (fs.existsSync(idx)) {
    res.writeHead(200, { 'Content-Type': MIME['.html'] });
    return res.end(fs.readFileSync(idx));
  }
  res.writeHead(404); res.end('not found');
});

server.on('upgrade', (req, sock, head) => {
  if ((req.url || '').split('?')[0] === '/ws') wss.handleUpgrade(req, sock, head, (ws) => wss.emit('connection', ws, req));
});
wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'hello', payload: snapshot(), ts: Date.now() }));
});

// ----------------------------------------------------------------- boot ----
bus.on('log', () => {}); // ensure emitter exists even before listeners attach

(async function boot() {
  bus.emit('log', { src: 'boot', msg: `CarPlay Hub starting — AirPlay receiver "${config.receiverName}" policy=${config.pairVerifyPolicy}` });
  discovery.start();
  await airplay.start().catch((e) => bus.emit('log', { src: 'airplay', msg: `start error: ${e.message}`, level: 'error' }));
  carplay.on('log', (l) => bus.emit('log', l));
  await carplay.scan().catch(() => {});

  server.listen(PORT, HOST, () => {
    const nets = os.networkInterfaces();
    const ips = [];
    for (const list of Object.values(nets)) for (const n of list || []) if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
    bus.emit('log', { src: 'boot', msg: `listening on http://${ips[0] || HOST}:${PORT}  (control room)` });
    console.log(`\n  CarPlay Hub\n  ─────────────\n  UI/API : http://localhost:${PORT}\n  mDNS   : _airplay._tcp "${config.receiverName}" :${config.rtspPort}\n`);
  });

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, async () => {
      bus.emit('log', { src: 'boot', msg: `shutting down (${sig})` });
      await airplay.stop().catch(() => {});
      discovery.stop();
      carplay.detach();
      server.close();
      wss.clients.forEach((c) => c.close());
      process.exit(0);
    });
  }
})();

export { server, api, snapshot };
