// CarPlay Hub — control room client
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const state = {
  config: {},
  receivers: new Map(),
  carplayDevices: [],
  carplayAttached: null,
  hubSessions: [],
  routes: [],
  logs: [],
  ws: null,
  wsOk: false,
  reconnectMs: 1500,
  installPrompt: null,
  apps: [],
  editApps: false,
  offline: false,
};

// Optional hub host. Blank = same origin (when the hub serves this PWA) or
// on-device mode when the app is hosted statically (GitHub Pages etc.).
const HUB_KEY = 'carplayhub.hub';
function hubBase() {
  try { return (localStorage.getItem(HUB_KEY) || '').trim().replace(/\/+$/, ''); } catch { return ''; }
}

const KIND_BADGE = {
  receiver: ['badge-airplay', 'AirPlay'],
  airplay: ['badge-airplay', 'AirPlay'],
  raop: ['badge-raop', 'RAOP'],
  carplay: ['badge-carplay', 'CarPlay'],
  cast: ['badge-cast', 'Cast'],
};
const KIND_ICO = { receiver: '📺', airplay: '📺', raop: '🔊', carplay: '🚗', cast: '🟡' };

// Default launcher apps. Tapping a tile opens the app on the iPhone via its URL
// scheme; schemes vary by app version and can be edited/added in the UI.
const DEFAULT_APPS = [
  { id: 'youtube', name: 'YouTube', emoji: '▶️', scheme: 'youtube://' },
  { id: 'netflix', name: 'Netflix', emoji: '🎬', scheme: 'nflx://' },
  { id: 'spotify', name: 'Spotify', emoji: '🎧', scheme: 'spotify://' },
  { id: 'music', name: 'Music', emoji: '🎵', scheme: 'music://' },
  { id: 'maps', name: 'Maps', emoji: '🗺️', scheme: 'maps://' },
  { id: 'waze', name: 'Waze', emoji: '🚙', scheme: 'waze://' },
  { id: 'gmaps', name: 'Google Maps', emoji: '📍', scheme: 'comgooglemaps://' },
  { id: 'whatsapp', name: 'WhatsApp', emoji: '💬', scheme: 'whatsapp://' },
  { id: 'messages', name: 'Messages', emoji: '✉️', scheme: 'sms://' },
  { id: 'phone', name: 'Phone', emoji: '📞', scheme: 'tel://' },
  { id: 'photos', name: 'Photos', emoji: '🖼️', scheme: 'photos-redirect://' },
  { id: 'instagram', name: 'Instagram', emoji: '📸', scheme: 'instagram://app' },
  { id: 'tiktok', name: 'TikTok', emoji: '🎶', scheme: 'snssdk1128://' },
  { id: 'telegram', name: 'Telegram', emoji: '✈️', scheme: 'tg://' },
  { id: 'x', name: 'X', emoji: '𝕏', scheme: 'twitter://' },
  { id: 'chrome', name: 'Chrome', emoji: '🌐', scheme: 'googlechrome://' },
  { id: 'gmail', name: 'Gmail', emoji: '📧', scheme: 'googlegmail://' },
  { id: 'podcasts', name: 'Podcasts', emoji: '🎙️', scheme: 'podcasts://' },
  { id: 'twitch', name: 'Twitch', emoji: '🎮', scheme: 'twitch://' },
  { id: 'disney', name: 'Disney+', emoji: '🏰', scheme: 'disneyplus://' },
  { id: 'prime', name: 'Prime Video', emoji: '🍿', scheme: 'aiv://' },
  { id: 'uber', name: 'Uber', emoji: '🚕', scheme: 'uber://' },
  { id: 'slack', name: 'Slack', emoji: '💼', scheme: 'slack://' },
];
const APPS_KEY = 'carplayhub.apps.v2';

function loadApps() {
  try {
    const raw = JSON.parse(localStorage.getItem(APPS_KEY) || 'null');
    if (Array.isArray(raw) && raw.length) {
      const clean = raw.filter((a) => a && a.name && a.scheme).map((a) => ({
        id: String(a.id || `custom_${Math.random().toString(36).slice(2, 8)}`),
        name: String(a.name).slice(0, 28),
        emoji: String(a.emoji || '📱').slice(0, 6),
        scheme: String(a.scheme).slice(0, 160),
        custom: !!a.custom,
      }));
      if (clean.length) return clean;
    }
  } catch { /* ignore */ }
  return DEFAULT_APPS.map((a) => ({ ...a }));
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtBytes = (n) => {
  n = Number(n) || 0;
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB']; let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(1)} ${u[i]}`;
};
const fmtDur = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
};
const fmtAgo = (ts) => {
  if (!ts) return '';
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  return `${Math.floor(s / 60)}m ago`;
};
const fmtTime = (ts) => new Date(ts || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

async function api(method, url, body) {
  const base = hubBase();
  const target = base + url;
  let res;
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    res = await fetch(target, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    clearTimeout(timer);
  } catch {
    throw new Error(base ? `hub not reachable at ${base}` : 'no hub connected (on-device mode)');
  }
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new Error(data?.error || `${res.status} ${res.statusText}`);
  return data;
}

// ---------------------------------------------------------------- toasts ---
function toast(msg, kind = '', ico = 'ℹ️') {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<span class="toast-ico">${ico}</span><span>${esc(msg)}</span>`;
  box.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(6px)'; setTimeout(() => el.remove(), 220); }, kind === 'err' ? 5200 : 3200);
}

// ---------------------------------------------------------------- tabs ----
function showTab(name) {
  if (!$(`#tab-${name}`)) name = 'apps';
  $$('.tab').forEach((t) => {
    const on = t.dataset.tab === name;
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', String(on));
  });
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${name}`));
  history.replaceState(null, '', `#${name}`);
  if (name === 'logs') { const l = $('#logs-list'); l.scrollTop = l.scrollHeight; }
}

// --------------------------------------------------------------- render ---
function activeTarget() {
  const r = state.routes.find((x) => x.label === '__target__');
  return r ? state.receivers.get(r.target) : null;
}

function renderReceivers() {
  const grid = $('#receivers-grid');
  const empty = $('#receivers-empty');
  const list = [...state.receivers.values()].sort((a, b) => {
    const ao = a.online === false ? 1 : 0, bo = b.online === false ? 1 : 0;
    if (ao !== bo) return ao - bo;
    if ((a.kind === 'carplay') !== (b.kind === 'carplay')) return a.kind === 'carplay' ? -1 : 1;
    return String(a.name).localeCompare(String(b.name));
  });
  const target = activeTarget();
  $('#count-receivers').textContent = list.length;
  $('#count-receivers').classList.toggle('zero', !list.length);
  empty.classList.toggle('hidden', list.length > 0);
  grid.innerHTML = list.map((r) => {
    const [badgeCls, badgeTxt] = KIND_BADGE[r.kind] || KIND_BADGE.receiver;
    const ico = KIND_ICO[r.kind] || '📺';
    const isTarget = target && target.id === r.id;
    const feats = (r.features || []).filter((f) => !/^(flags|vv|srcvers)/.test(f) && !/^flags:|^srcvers:/.test(f)).slice(0, 5);
    const online = r.online !== false;
    return `
      <article class="card recv-card ${isTarget ? 'target' : ''} ${online ? '' : 'offline'}" data-id="${esc(r.id)}" role="button" tabindex="0" aria-label="Set ${esc(r.name)} as target">
        ${isTarget ? '<span class="target-flag">Target</span>' : ''}
        <div class="recv-top">
          <span class="badge ${badgeCls}">${ico} ${esc(badgeTxt)}</span>
          <span class="status-dot ${online ? 'on' : 'off'}"><i></i>${online ? 'online' : 'offline'}</span>
        </div>
        <h4 class="recv-name">${esc(r.name)}</h4>
        <div class="recv-addr">${esc(r.address)}:${esc(r.port)}</div>
        <div class="recv-feats">
          ${feats.map((f) => `<span class="feat">${esc(f)}</span>`).join('')}
          ${r.source === 'manual' ? '<span class="feat">manual</span>' : ''}
        </div>
        <div class="recv-actions">
          <button class="btn btn-sm ${isTarget ? 'btn-primary' : 'btn-ghost'}" data-act="target" type="button">${isTarget ? '✓ Target' : 'Set target'}</button>
          <button class="btn btn-sm btn-ghost" data-act="test" type="button">Test</button>
          <button class="btn btn-sm btn-ghost" data-act="info" type="button">AirPlay info</button>
          ${r.source === 'manual' ? '<button class="btn btn-sm btn-danger" data-act="remove" type="button">Remove</button>' : ''}
        </div>
      </article>`;
  }).join('');

  // Title echo
  const hubName = state.config.receiverName || 'CarPlay Hub';
  for (const id of ['#hub-name-echo', '#hub-name-echo2']) { const el = $(id); if (el) el.textContent = hubName; }
}

function renderHub() {
  const c = state.config || {};
  $('#hub-title').textContent = c.receiverName || 'CarPlay Hub';
  $('#kv-mdns').textContent = `_airplay._tcp :${c.rtspPort || 7000}`;
  $('#kv-rtsp').textContent = `:${c.rtspPort || 7000}`;
  $('#kv-http').textContent = `:${c.httpPort || 5000}`;
  $('#kv-policy').textContent = c.pairVerifyPolicy || 'relaxed';
  const dot = $('#hub-status-dot');
  dot.classList.toggle('on', c.advertise !== false);
  dot.classList.toggle('off', c.advertise === false);
  dot.querySelector('span').textContent = c.advertise === false ? 'advertising off' : 'advertising';

  const sessions = [...(state.hubSessions || [])].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  $('#count-sessions').textContent = sessions.length;
  $('#count-sessions').classList.toggle('zero', !sessions.length);
  const list = $('#sessions-list');
  const empty = $('#sessions-empty');
  empty.classList.toggle('hidden', sessions.length > 0);
  list.innerHTML = sessions.map((s) => {
    const dur = Date.now() - (s.startedAt || Date.now());
    return `
      <div class="row">
        <div class="row-ico">🎵</div>
        <div class="row-main">
          <div class="row-title"><span class="session-live">●</span> ${esc(s.protocol || 'AirPlay')} session <code>${esc(s.id)}</code></div>
          <div class="row-sub">${esc(s.content || 'stream')} · ${fmtDur(dur)} · ${fmtBytes(s.bytes)}</div>
        </div>
        <span class="badge badge-airplay">live</span>
      </div>`;
  }).join('');
}

function renderRoutes() {
  const routes = state.routes || [];
  $('#count-routes').textContent = routes.length;
  $('#count-routes').classList.toggle('zero', !routes.length);
  const empty = $('#routes-empty');
  empty.classList.toggle('hidden', routes.length > 0);
  $('#routes-list').innerHTML = routes.map((rt) => {
    const rec = state.receivers.get(rt.target);
    return `
      <div class="row">
        <div class="row-ico">🧭</div>
        <div class="row-main">
          <div class="row-title">${esc(rec?.name || rt.label || rt.target)} ${rt.label === '__target__' ? '<span class="badge badge-airplay">active target</span>' : ''}</div>
          <div class="row-sub">${esc(rec ? `${rec.address}:${rec.port}` : String(rt.target))} · set ${esc(fmtAgo(rt.createdAt))}</div>
        </div>
        <div class="row-actions">
          <button class="btn btn-sm btn-ghost" data-act="probe-route" data-id="${esc(rt.id)}" type="button">Test</button>
          <button class="btn btn-sm btn-danger" data-act="del-route" data-id="${esc(rt.id)}" type="button">Remove</button>
        </div>
      </div>`;
  }).join('');
}

function renderCarplay() {
  const devs = state.carplayDevices || [];
  const list = $('#carplay-list');
  const empty = $('#carplay-empty');
  empty.classList.toggle('hidden', devs.length > 0);
  list.innerHTML = devs.map((d) => {
    const attached = state.carplayAttached && state.carplayAttached.deviceId === d.deviceId;
    return `
      <div class="row">
        <div class="row-ico">📱</div>
        <div class="row-main">
          <div class="row-title">iPhone · device ${esc(d.deviceId)} ${attached ? '<span class="badge badge-carplay">attached</span>' : ''}</div>
          <div class="row-sub">serial ${esc(d.serial || '—')} · USB ${esc(d.product || 0)}</div>
        </div>
        <div class="row-actions">
          ${attached
            ? '<button class="btn btn-sm btn-danger" data-act="carplay-detach" type="button">Detach</button>'
            : `<button class="btn btn-sm btn-primary" data-act="carplay-attach" data-id="${esc(d.deviceId)}" type="button">Attach sink</button>`}
        </div>
      </div>`;
  }).join('');
}

function renderLogs() {
  const el = $('#logs-list');
  el.innerHTML = (state.logs || []).map((l) => `
    <div class="log-line ${esc(l.level || 'info')}">
      <span class="log-ts">${fmtTime(l.ts || l.at)}</span>
      <span class="log-src">[${esc(l.src || 'hub')}]</span>
      <span class="log-msg">${esc(l.msg || '')}</span>
    </div>`).join('') || '<div class="log-line"><span class="log-msg muted">No events yet — waiting for mDNS, sessions and API calls…</span></div>';
  el.scrollTop = el.scrollHeight;
}

function carUnits() {
  return [...state.receivers.values()].filter((r) =>
    r.kind === 'carplay' || /car|auto|head|sync|box|carlink|ottocast|magic|play/i.test(r.name || ''));
}

function renderApps() {
  const grid = $('#apps-grid');
  if (!grid) return;
  grid.classList.toggle('editing', state.editApps);
  const apps = state.apps && state.apps.length ? state.apps : DEFAULT_APPS;
  grid.innerHTML = apps.map((a) => `
    <button class="app-card ${a.custom ? 'custom' : ''}" type="button" data-app="${esc(a.id)}" title="${esc(a.name)} — ${esc(a.scheme)}">
      <span class="app-emoji">${esc(a.emoji || '📱')}</span>
      <span class="app-name">${esc(a.name)}</span>
      <span class="app-del" data-del="${esc(a.id)}" role="button" aria-label="Remove ${esc(a.name)}">✕</span>
    </button>`).join('') + `
    <button class="app-card app-add-tile" type="button" id="app-tile-add" title="Add an app shortcut">
      <span class="app-emoji">＋</span><span class="app-name">Add app</span>
    </button>`;

  // CarPlay status strip
  const attached = state.carplayAttached;
  const phoneEl = $('#cstat-phone');
  if (phoneEl) {
    phoneEl.textContent = attached
      ? `iPhone attached (usbmuxd device ${attached.deviceId})`
      : (state.carplayDevices.length ? `${state.carplayDevices.length} iPhone(s) via usbmuxd — not attached` : 'not attached (usbmuxd)');
    phoneEl.closest('.cstat')?.classList.toggle('on', !!attached || state.carplayDevices.length > 0);
  }
  const carEl = $('#cstat-car');
  if (carEl) {
    const units = carUnits();
    carEl.textContent = units.length ? units.map((u) => u.name).slice(0, 2).join(' · ') : 'none discovered — scan in Receivers';
    carEl.closest('.cstat')?.classList.toggle('on', units.length > 0);
  }
  const tgtEl = $('#cstat-target');
  if (tgtEl) {
    const t = activeTarget();
    tgtEl.textContent = t ? t.name : 'not set — pick a receiver';
    tgtEl.closest('.cstat')?.classList.toggle('on', !!t);
  }
  const note = $('#offline-note');
  if (note) note.classList.toggle('hidden', !state.offline);
}

function saveApps() {
  try { localStorage.setItem(APPS_KEY, JSON.stringify(state.apps)); } catch { /* private mode */ }
}

function launchApp(id) {
  const app = (state.apps || []).find((a) => a.id === id);
  if (!app) return;
  toast(`Opening ${app.name} on the iPhone…`, 'ok', app.emoji || '📲');
  // Give the toast a beat to render, then hand off to the app's URL scheme.
  setTimeout(() => {
    try {
      if (/^https?:\/\//i.test(app.scheme)) { window.open(app.scheme, '_blank'); return; }
      window.location.href = app.scheme;
    } catch {
      try { window.open(app.scheme, '_self'); } catch { /* ignore */ }
    }
  }, 160);
}

function addApp(form) {
  const fd = new FormData(form);
  const name = String(fd.get('name') || '').trim();
  const scheme = String(fd.get('scheme') || '').trim();
  const emoji = String(fd.get('emoji') || '').trim() || '📱';
  if (!name || !scheme) return;
  state.apps = [...(state.apps || DEFAULT_APPS), { id: `custom_${Date.now().toString(36)}`, name: name.slice(0, 28), emoji: emoji.slice(0, 6), scheme: scheme.slice(0, 160), custom: true }];
  saveApps(); form.reset(); $('#add-app-form').classList.add('hidden'); renderApps();
  toast(`Added ${name} — tap its tile to launch it`, 'ok', '＋');
}

function deleteApp(id) {
  const app = (state.apps || []).find((a) => a.id === id);
  state.apps = (state.apps || DEFAULT_APPS).filter((a) => a.id !== id);
  saveApps(); renderApps();
  if (app) toast(`Removed ${app.name} from the launcher`);
}

function renderFooter() {
  const s = state.stats || {};
  if (state.offline) {
    $('#footer-info').textContent = `on-device mode · ${(state.apps || []).length} app shortcuts · hub optional`;
    return;
  }
  $('#footer-info').textContent = `${s.receiversOnline ?? 0} online · ${s.sessions ?? 0} live · up ${fmtDur(s.uptimeMs || 0)}`;
}

function renderAll() {
  renderApps();
  renderReceivers();
  renderHub();
  renderRoutes();
  renderCarplay();
  renderFooter();
}

function setConn(ok, text) {
  const pill = $('#conn-pill');
  pill.className = `pill ${ok ? 'pill-ok' : 'pill-warn'}`;
  pill.innerHTML = `<i class="dot"></i><span>${esc(text)}</span>`;
}

// --------------------------------------------------------------- actions ---
async function scan() {
  const btns = [$('#btn-scan'), $('#btn-scan-empty')];
  btns.forEach((b) => b && (b.disabled = true));
  try {
    const r = await api('POST', '/api/scan', {});
    toast(`Scan done — ${r.devices?.length ?? 0} USB device(s); receivers refresh via mDNS`, 'ok', '📡');
    const st = await api('GET', '/api/state'); applySnapshot(st);
  } catch (e) { toast(`Scan failed: ${e.message}`, 'err', '⚠️'); }
  finally { btns.forEach((b) => b && (b.disabled = false)); }
}

async function probe(rec, btn) {
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  try {
    const r = await api('POST', '/api/receiver/probe', { address: `${rec.address}:${rec.port}` });
    toast(r.reachable ? `${rec.name} reachable (${r.ms} ms)` : `${rec.name} unreachable (${r.error || 'no route'})`, r.reachable ? 'ok' : 'err', r.reachable ? '✅' : '⚠️');
  } catch (e) { toast(`Probe failed: ${e.message}`, 'err', '⚠️'); }
  finally { if (btn) { btn.disabled = false; btn.textContent = 'Test'; } }
}

async function setTarget(id) {
  const rec = state.receivers.get(id);
  if (!rec) return;
  try {
    for (const rt of [...state.routes]) {
      await api('DELETE', '/api/route', { id: rt.id }).catch(() => {});
    }
    await api('POST', '/api/route', { target: rec.id, label: '__target__' });
    // optimistic update; WS will confirm
    state.routes = [{ id: 'pending', target: rec.id, label: '__target__', createdAt: Date.now() }];
    renderAll();
    toast(`Target set: ${rec.name}. On iPhone tap AirPlay → pick ${state.config.receiverName || 'CarPlay Hub'}.`, 'ok', '🎯');
  } catch (e) { toast(`Could not set target: ${e.message}`, 'err', '⚠️'); }
}

async function removeReceiver(rec) {
  try { await api('DELETE', '/api/receiver', { id: rec.id }); state.receivers.delete(rec.id); renderAll(); toast(`Removed ${rec.name}`); }
  catch (e) { toast(e.message, 'err', '⚠️'); }
}

async function addReceiver(form) {
  const fd = new FormData(form);
  const name = String(fd.get('name') || '').trim();
  const address = String(fd.get('address') || '').trim();
  const kind = String(fd.get('kind') || 'airplay');
  if (!address) return;
  try {
    await api('POST', '/api/receiver', { name: name || address, address, kind });
    form.reset(); $('#add-receiver-form').classList.add('hidden');
    toast('Receiver added', 'ok', '➕');
  } catch (e) { toast(`Add failed: ${e.message}`, 'err', '⚠️'); }
}

function openSheet(rec) {
  const isCar = rec.kind === 'carplay';
  const title = rec.name;
  $('#sheet-title').textContent = `${isCar ? '🚗' : '📺'} ${title}`;
  const port = rec.port || 7000;
  $('#sheet-body').innerHTML = `
    <div class="kv">
      <div><span>Kind</span><code>${esc(rec.kind)}</code></div>
      <div><span>Address</span><code>${esc(rec.address)}:${esc(port)}</code></div>
      <div><span>Source</span><code>${esc(rec.source || 'mdns')}</code></div>
      <div><span>Seen</span><code>${esc(fmtAgo(rec.lastSeen))}</code></div>
    </div>
    <h4>Show it in AirPlay</h4>
    <ol>
      <li>Make sure your iPhone is on the same Wi‑Fi as this hub.</li>
      <li>Open the app you want on the iPhone, tap the <strong>AirPlay</strong> icon (or Control Centre → AirPlay).</li>
      <li>Pick <strong>${esc(state.config.receiverName || 'CarPlay Hub')}</strong> — the place every app's audio/video lands.</li>
      <li>Add it to Home Screen from Safari's Share sheet so the hub opens like an app.</li>
    </ol>
    <h4>Why tapping a receiver matters</h4>
    <p>The hub can only choose where <em>it</em> sends the stream. Set <strong>${esc(title)}</strong> as the target and, once the car is reachable, the AirPlay session from any iPhone app is routed there. ${isCar ? 'For wired CarPlay the car is the receiver — the sink below bridges the phone through the hub.' : ''}</p>
    <div class="sheet-actions">
      <button class="btn btn-primary" id="sheet-set-target" type="button">Set as target</button>
      <button class="btn btn-ghost" id="sheet-copy" type="button">Copy address</button>
      <button class="btn btn-ghost" id="sheet-test" type="button">Test reachability</button>
    </div>`;
  const dlg = $('#sheet');
  dlg.showModal();
  $('#sheet-set-target').onclick = async () => { dlg.close(); await setTarget(rec.id); };
  $('#sheet-copy').onclick = async () => {
    try { await navigator.clipboard.writeText(`${rec.address}:${port}`); toast('Address copied', 'ok', '📋'); }
    catch { toast('Clipboard unavailable — long-press the address to copy', 'err', '⚠️'); }
  };
  $('#sheet-test').onclick = (e) => probe(rec, e.currentTarget);
}

async function restartHub() {
  try {
    toast('Restarting hub receiver…');
    await api('POST', '/api/hub/restart', {});
    const st = await api('GET', '/api/state'); applySnapshot(st);
    toast('Hub receiver restarted & re-advertised', 'ok', '📶');
  } catch (e) { toast(`Restart failed: ${e.message}`, 'err', '⚠️'); }
}

async function carplayScan() {
  try {
    const r = await api('POST', '/api/scan', {});
    state.carplayDevices = r.devices || [];
    renderCarplay();
    renderApps();
    toast(`${state.carplayDevices.length} iPhone(s) attached`, state.carplayDevices.length ? 'ok' : '', '🚗');
  } catch (e) { toast(`USB scan failed: ${e.message}`, 'err', '⚠️'); }
}

async function carplayAttach(deviceId) {
  try {
    const r = await api('POST', '/api/carplay/attach', { deviceId: Number(deviceId) });
    state.carplayAttached = { deviceId: r.deviceId, port: r.port };
    renderCarplay();
    toast(`Sink attached to device ${r.deviceId} (pipe 0x${Number(r.port).toString(16)})`, 'ok', '🚗');
  } catch (e) { toast(`Attach failed: ${e.message}`, 'err', '⚠️'); }
}

async function carplayDetach() {
  try {
    await api('POST', '/api/carplay/detach', {});
    state.carplayAttached = null; renderCarplay(); toast('Sink detached', 'ok', '🚗');
  } catch (e) { toast(e.message, 'err', '⚠️'); }
}

async function saveSettings(form) {
  const fd = new FormData(form);
  // Hub host is optional: blank = same origin / on-device mode.
  const hub = String(fd.get('hubUrl') || '').trim().replace(/\/+$/, '');
  try {
    if (hub) localStorage.setItem(HUB_KEY, hub); else localStorage.removeItem(HUB_KEY);
  } catch { /* private mode */ }
  const body = {
    receiverName: String(fd.get('receiverName') || '').trim() || 'CarPlay Hub',
    pairVerifyPolicy: String(fd.get('pairVerifyPolicy') || 'relaxed'),
    advertise: fd.get('advertise') === 'on',
    rtspPort: Number(fd.get('rtspPort') || 7000),
    httpPort: Number(fd.get('httpPort') || 5000),
  };
  try {
    await api('POST', '/api/config', body);
    await api('POST', '/api/hub/restart', {});
    const st = await api('GET', '/api/state');
    state.offline = false; state.wsOk = false; applySnapshot(st);
    setConn(true, 'Live');
    connectWS();
    toast('Settings saved — mDNS re-published', 'ok', '✅');
  } catch (e) {
    state.offline = true; state.wsOk = false;
    setConn(true, hub ? 'Hub unreachable' : 'On-device');
    pushLog({ src: 'config', level: 'warn', msg: `Hub not connected: ${e.message}. On-device launcher works; start the hub on a host and set its URL here (or install this app from the hub address) for discovery / bridge / sink.` });
    renderAll();
    toast(hub ? `Saved hub URL, but ${hub} is not reachable: ${e.message}` : 'On-device mode: launcher works. Start the hub on a host and set its URL to enable discovery/bridge/sink.', 'err', '⚠️');
  }
}

function fillSettings() {
  const f = $('#settings-form'); const c = state.config || {};
  f.receiverName.value = c.receiverName || 'CarPlay Hub';
  f.pairVerifyPolicy.value = c.pairVerifyPolicy || 'relaxed';
  f.advertise.checked = c.advertise !== false;
  f.rtspPort.value = c.rtspPort || 7000;
  f.httpPort.value = c.httpPort || 5000;
  if (f.hubUrl) f.hubUrl.value = hubBase();
}

// ------------------------------------------------------------- ws/state ---
function applySnapshot(st) {
  if (!st) return;
  state.config = st.config || state.config;
  if (Array.isArray(st.receivers)) state.receivers = new Map(st.receivers.map((r) => [r.id, r]));
  if (Array.isArray(st.carplayDevices)) state.carplayDevices = st.carplayDevices;
  if (Array.isArray(st.hubSessions)) state.hubSessions = st.hubSessions;
  if (Array.isArray(st.routes)) state.routes = st.routes;
  if (st.stats) state.stats = st.stats;
  renderAll();
  fillSettings();
}

function wsUrl() {
  const base = hubBase();
  if (base) {
    try {
      const u = new URL(base);
      return `${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}/ws`;
    } catch { /* fall through */ }
  }
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}/ws`;
}

function connectWS() {
  if (state.offline) return;
  let ws;
  try { ws = new WebSocket(wsUrl()); } catch { scheduleReconnect(); return; }
  state.ws = ws;
  ws.onopen = () => { state.wsOk = true; state.offline = false; state.reconnectMs = 1500; setConn(true, 'Live'); };
  ws.onclose = () => {
    state.wsOk = false;
    if (state.offline) { setConn(true, hubBase() ? 'Hub unreachable' : 'On-device'); return; }
    setConn(false, 'Reconnecting…'); scheduleReconnect();
  };
  ws.onerror = () => { try { ws.close(); } catch {} };
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    const { type, payload } = m;
    if (type === 'hello' || type === 'state') applySnapshot(payload);
    else if (type === 'receiver') {
      if (payload && payload.id) { state.receivers.set(payload.id, payload); renderReceivers(); }
    } else if (type === 'log') {
      pushLog(payload);
    } else if (type === 'hub-session-end') {
      state.hubSessions = state.hubSessions.filter((s) => s.id !== payload.id);
      renderHub();
    } else if (type === 'route') {
      if (payload && payload.id) {
        state.routes = [...state.routes.filter((r) => r.id !== payload.id && r.label !== payload.label), payload];
        renderRoutes(); renderReceivers();
      }
    } else if (type === 'route-delete') {
      state.routes = state.routes.filter((r) => r.id !== payload.id);
      renderRoutes(); renderReceivers();
    } else if (type === 'carplay-devices') {
      state.carplayDevices = payload || []; renderCarplay();
    } else if (type === 'carplay-detach') {
      state.carplayAttached = null; renderCarplay();
    }
  };
}
function scheduleReconnect() {
  if (state.offline) return;
  const ms = state.reconnectMs;
  state.reconnectMs = Math.min(8000, Math.round(state.reconnectMs * 1.6));
  setTimeout(connectWS, ms);
}
function pushLog(l) {
  state.logs.push({ ...l, ts: l.ts || Date.now() });
  if (state.logs.length > 400) state.logs.splice(0, state.logs.length - 400);
  if ($('#tab-logs').classList.contains('active')) renderLogs();
}

// ------------------------------------------------------------------ wire ---
function wire() {
  $$('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
  $('#btn-goto-apps').onclick = () => { showTab('apps'); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  $('#btn-goto-receivers').onclick = () => { showTab('receivers'); $('#tab-receivers').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const hubBtn = $('#btn-goto-hub'); if (hubBtn) hubBtn.onclick = () => showTab('hub');

  // ---- CarPlay launcher ----
  state.apps = loadApps();
  $('#btn-apps-edit').onclick = () => {
    state.editApps = !state.editApps;
    $('#btn-apps-edit').textContent = state.editApps ? '✓ Done' : '✎ Edit';
    renderApps();
    if (state.editApps) toast('Edit mode: tap ✕ on a tile to remove it');
  };
  $('#btn-apps-add').onclick = () => {
    const f = $('#add-app-form'); f.classList.toggle('hidden');
    if (!f.classList.contains('hidden')) f.name.focus();
  };
  $('#btn-app-cancel').onclick = () => $('#add-app-form').classList.add('hidden');
  $('#add-app-form').onsubmit = (e) => { e.preventDefault(); addApp(e.currentTarget); };
  $('#apps-grid').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) { e.stopPropagation(); deleteApp(del.dataset.del); return; }
    if (e.target.closest('#app-tile-add')) { $('#btn-apps-add').click(); return; }
    const tile = e.target.closest('.app-card[data-app]');
    if (!tile) return;
    if (state.editApps) { toast('Edit mode — tap ✎ Done to launch apps, or ✕ to remove'); return; }
    launchApp(tile.dataset.app);
  });
  window.addEventListener('storage', (e) => {
    if (e.key === APPS_KEY) { state.apps = loadApps(); renderApps(); }
  });
  $('#btn-scan').onclick = scan;
  $('#btn-scan-empty').onclick = scan;
  $('#btn-add-receiver').onclick = () => { const f = $('#add-receiver-form'); f.classList.toggle('hidden'); if (!f.classList.contains('hidden')) f.address.focus(); };
  $('#btn-add-cancel').onclick = () => $('#add-receiver-form').classList.add('hidden');
  $('#add-receiver-form').onsubmit = (e) => { e.preventDefault(); addReceiver(e.currentTarget); };
  $('#btn-restart-hub').onclick = restartHub;
  $('#btn-settings-restart').onclick = restartHub;
  $('#btn-carplay-scan').onclick = carplayScan;
  $('#btn-clear-logs').onclick = () => { state.logs = []; renderLogs(); };
  $('#settings-form').onsubmit = (e) => { e.preventDefault(); saveSettings(e.currentTarget); };
  $('#btn-install').onclick = async () => {
    if (!state.installPrompt) return;
    state.installPrompt.prompt();
    try { await state.installPrompt.userChoice; } catch {}
    state.installPrompt = null; $('#btn-install').classList.add('hidden');
  };
  $('#sheet-close').onclick = () => $('#sheet').close();
  $('#sheet').addEventListener('click', (e) => { if (e.target === $('#sheet')) $('#sheet').close(); });

  // delegated clicks (receivers grid)
  $('#receivers-grid').addEventListener('click', (e) => {
    const card = e.target.closest('.recv-card'); if (!card) return;
    const rec = state.receivers.get(card.dataset.id); if (!rec) return;
    const btn = e.target.closest('button');
    const act = btn?.dataset.act;
    if (act === 'test') { probe(rec, btn); return; }
    if (act === 'info') { openSheet(rec); return; }
    if (act === 'remove') { removeReceiver(rec); return; }
    if (act === 'target') { setTarget(rec.id); return; }
    if (!btn || act === 'target') { setTarget(rec.id); }
  });
  $('#receivers-grid').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.recv-card'); if (!card) return;
    e.preventDefault(); setTarget(card.dataset.id);
  });

  // routes
  $('#routes-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('button'); if (!btn) return;
    const rt = state.routes.find((r) => r.id === btn.dataset.id); if (!rt) return;
    if (btn.dataset.act === 'del-route') {
      try { await api('DELETE', '/api/route', { id: rt.id }); state.routes = state.routes.filter((r) => r.id !== rt.id); renderAll(); toast('Route removed'); }
      catch (err) { toast(err.message, 'err', '⚠️'); }
    } else if (btn.dataset.act === 'probe-route') {
      const rec = state.receivers.get(rt.target);
      if (rec) probe(rec, btn); else toast('Receiver no longer present', 'err', '⚠️');
    }
  });

  // carplay
  $('#carplay-list').addEventListener('click', (e) => {
    const btn = e.target.closest('button'); if (!btn) return;
    if (btn.dataset.act === 'carplay-attach') carplayAttach(btn.dataset.id);
    if (btn.dataset.act === 'carplay-detach') carplayDetach();
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); state.installPrompt = e; $('#btn-install').classList.remove('hidden');
  });
  window.addEventListener('appinstalled', () => { $('#btn-install').classList.add('hidden'); state.installPrompt = null; toast('CarPlay Hub installed', 'ok', '📲'); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !state.wsOk && !state.offline) connectWS(); });
}

async function boot() {
  wire();
  state.apps = loadApps();
  const hash = location.hash.replace('#', '');
  showTab(hash || 'apps');
  renderAll(); // the launcher must render even with no backend at all
  // On a static host (GitHub Pages, file://) there is no hub on this origin:
  // go straight to on-device mode instead of probing a non-existent /api/state.
  const staticHost = location.protocol === 'file:'
    || /(^|\.)github\.io$/.test(location.hostname)
    || /(^|\.)githubusercontent\.com$/.test(location.hostname);
  try {
    if (!hubBase() && staticHost) throw new Error('no hub connected (on-device mode)');
    let st;
    try {
      st = await api('GET', '/api/state');
    } catch (firstErr) {
      if (!hubBase()) throw firstErr;
      // A cold tunnel/host can be slow on the first request: retry once.
      await new Promise((r) => setTimeout(r, 1600));
      st = await api('GET', '/api/state');
    }
    state.offline = false;
    applySnapshot(st);
    setConn(true, 'Live');
    connectWS();
  } catch (e) {
    state.offline = true;
    const base = hubBase();
    setConn(true, base ? 'Hub unreachable' : 'On-device');
    pushLog({ src: 'app', level: 'warn', msg: base ? `Hub at ${base} unreachable — on-device mode (launcher + guide still work)` : 'No hub connected — on-device mode. The CarPlay launcher and unlock guide work offline; for receiver discovery / AirPlay bridge / wired sink, run the hub on a host and set its URL in Settings (or install this app from the hub address).' });
    renderAll();
    toast(base ? `Hub at ${base} unreachable — on-device mode` : 'On-device mode — launcher works offline; hub optional', '', '📲');
  }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  // refresh relative timestamps in hub sessions every 10s
  setInterval(() => { if ($('#tab-hub').classList.contains('active')) renderHub(); }, 10000);
}
boot();
