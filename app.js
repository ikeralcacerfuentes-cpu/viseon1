/* ═══════════════════════════════════════
   VISEON — app.js
   Panel de Control de Vigilancia
   ═══════════════════════════════════════ */

'use strict';

// ── STATE ──────────────────────────────
const state = {
  cameras: [
    { id: 1, label: 'CÁMARA 01', active: true,  url: null, stream: null },
    { id: 2, label: 'CÁMARA 02', active: false, url: null, stream: null },
    { id: 3, label: 'CÁMARA 03', active: false, url: null, stream: null },
    { id: 4, label: 'CÁMARA 04', active: false, url: null, stream: null },
  ],
  alerts: [],
  events: [],
  settings: {
    sound: false,
    push: true,
    clips: true,
    thresholdH: 15,
    thresholdV: 20,
    thresholdF: 2,
  },
  uptime: 0,
  uptimeInterval: null,
  hourlyEvents: new Array(24).fill(0),
  counts: { punch: 0, fight: 0, proximity: 0, theft: 0 },
  totalAlerts: 0,
  pollIntervals: {},
};

// ── DETECTION SIMULATION ───────────────
// En producción este endpoint lo expone el backend Python
// que corre en el ordenador del operador.
// Por defecto: ws://localhost:5678  o  http://localhost:5678/status
const BACKEND_URL = 'http://localhost:5678/status';

// ── INIT ───────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  buildSplash();
  buildCameraGrids();
  startClock();
  startUptime();
  buildBarChart();
  requestPushPermission();

  // Intenta conectar al backend Python cada 3s
  setInterval(pollBackend, 3000);
});

function buildSplash() {
  const splash = document.createElement('div');
  splash.className = 'splash';
  splash.innerHTML = `
    <div class="splash-logo">
      <span class="v">V</span>ISEON
    </div>
    <div class="splash-tagline">Sistema de Vigilancia Inteligente</div>
    <div class="splash-line"></div>
  `;
  document.body.appendChild(splash);
  setTimeout(() => splash.classList.add('hidden'), 1400);
  setTimeout(() => splash.remove(), 1900);
}

// ── CAMERA GRIDS ──────────────────────
function buildCameraGrids() {
  const gridIds = ['camera-grid-dashboard', 'camera-grid-cameras'];
  gridIds.forEach(id => {
    const grid = document.getElementById(id);
    if (!grid) return;
    grid.innerHTML = '';
    state.cameras.forEach(cam => {
      grid.appendChild(createCameraSlot(cam, id));
    });
  });
}

function createCameraSlot(cam, gridId) {
  const slot = document.createElement('div');
  slot.className = 'camera-slot' + (cam.active ? ' active-cam' : '');
  slot.id = `slot-${gridId}-cam${cam.id}`;

  slot.innerHTML = `
    <div class="cam-offline" id="offline-${gridId}-cam${cam.id}">
      <svg class="cam-offline-icon" viewBox="0 0 24 24">
        <path d="M23 7l-7 5 7 5V7z"/>
        <rect x="1" y="5" width="15" height="14" rx="2"/>
        ${!cam.active ? '<line x1="1" y1="1" x2="23" y2="23" stroke-width="2"/>' : ''}
      </svg>
      <div class="cam-offline-text">${cam.active ? 'Sin señal' : 'Sin cámara'}</div>
    </div>
    <img class="cam-feed" id="feed-${gridId}-cam${cam.id}" style="display:none" alt="Feed cámara ${cam.id}" />
    <div class="detection-tag" id="tag-${gridId}-cam${cam.id}">DETECCIÓN</div>
    <div class="cam-overlay">
      <span class="cam-label">${cam.label}</span>
      <div style="display:flex;align-items:center;gap:8px">
        <span class="cam-rec-dot" id="rec-${gridId}-cam${cam.id}"></span>
        <span class="cam-status" id="status-${gridId}-cam${cam.id}">${cam.active ? 'CONECTANDO' : 'OFFLINE'}</span>
      </div>
    </div>
  `;

  return slot;
}

// ── CONNECT CAMERA ────────────────────
function connectCamera(camId) {
  const input = document.getElementById(`cam${camId}-url`);
  const protocol = document.getElementById(`cam${camId}-protocol`);
  if (!input || !input.value.trim()) {
    showToast('Introduce la URL del stream primero');
    return;
  }

  const url = input.value.trim();
  const cam = state.cameras.find(c => c.id === camId);
  if (!cam) return;

  cam.url = url;
  cam.active = true;

  // Intentar mostrar el feed como imagen (compatible con IP Webcam / DroidCam)
  const feedIds = ['camera-grid-dashboard', 'camera-grid-cameras'];
  feedIds.forEach(gridId => {
    const feed = document.getElementById(`feed-${gridId}-cam${camId}`);
    const offline = document.getElementById(`offline-${gridId}-cam${camId}`);
    const statusEl = document.getElementById(`status-${gridId}-cam${camId}`);
    const recDot = document.getElementById(`rec-${gridId}-cam${camId}`);
    const slot = document.getElementById(`slot-${gridId}-cam${camId}`);

    if (feed) {
      feed.src = url;
      feed.style.display = 'block';
      feed.onload = () => {
        if (offline) offline.style.display = 'none';
        if (statusEl) { statusEl.textContent = 'EN VIVO'; statusEl.className = 'cam-status live'; }
        if (recDot) recDot.classList.add('visible');
        if (slot) slot.classList.add('active-cam');
      };
      feed.onerror = () => {
        feed.style.display = 'none';
        if (statusEl) { statusEl.textContent = 'ERROR'; statusEl.className = 'cam-status'; }
        showToast(`No se puede conectar a Cámara ${camId}. Verifica la URL.`);
      };
    }
  });

  updateStats();
  showToast(`Conectando Cámara ${camId}…`);
}

// ── POLL PYTHON BACKEND ───────────────
// El script Python puede exponer un endpoint simple:
// GET /status → { "punch_detected": true/false, "type": "horizontal"|"vertical_down"|"vertical_up" }
// Si no está disponible simplemente no pasa nada.
async function pollBackend() {
  try {
    const res = await fetch(BACKEND_URL, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return;
    const data = await res.json();

    if (data.punch_detected) {
      const typeMap = {
        'horizontal':      'PUÑETAZO HORIZONTAL',
        'vertical_down':   'GOLPE — ARRIBA A ABAJO',
        'vertical_up':     'GOLPE — ABAJO A ARRIBA',
      };
      const typeLabel = typeMap[data.type] || 'PUÑETAZO DETECTADO';
      triggerAlert(typeLabel, 1);
    }
  } catch (_) {
    // Backend no disponible — modo standalone
  }
}

// ── TRIGGER ALERT ─────────────────────
function triggerAlert(type, camId) {
  const cam = state.cameras.find(c => c.id === camId);
  const camLabel = cam ? cam.label : `CÁMARA ${camId}`;
  const now = new Date();
  const timeStr = formatTime(now);

  // Incrementar contadores
  state.totalAlerts++;
  state.counts.punch++;
  state.hourlyEvents[now.getHours()]++;

  const alert = { type, camLabel, time: timeStr, timestamp: now };
  state.alerts.unshift(alert);
  state.events.unshift(alert);

  // UI: bounding flash en cámara
  flashCamera(camId);

  // UI: detection tag
  showDetectionTag(camId, type);

  // UI: overlay modal
  showAlertOverlay(type, camLabel, timeStr);

  // UI: log
  addLogEntry(type, camLabel, timeStr, true);

  // UI: stats
  updateStats();
  updateAlertsList();
  updateEventCounts();
  updateBarChart();

  // Sonido
  if (state.settings.sound) playBeep();

  // Badge
  updateBadge();
}

function flashCamera(camId) {
  const gridIds = ['camera-grid-dashboard', 'camera-grid-cameras'];
  gridIds.forEach(gridId => {
    const slot = document.getElementById(`slot-${gridId}-cam${camId}`);
    const statusEl = document.getElementById(`status-${gridId}-cam${camId}`);
    if (slot) {
      slot.classList.add('alert-cam');
      setTimeout(() => slot.classList.remove('alert-cam'), 5000);
    }
    if (statusEl) {
      statusEl.textContent = 'ALERTA';
      statusEl.className = 'cam-status alert';
      setTimeout(() => {
        statusEl.textContent = 'EN VIVO';
        statusEl.className = 'cam-status live';
      }, 5000);
    }
  });
}

function showDetectionTag(camId, type) {
  const gridIds = ['camera-grid-dashboard', 'camera-grid-cameras'];
  gridIds.forEach(gridId => {
    const tag = document.getElementById(`tag-${gridId}-cam${camId}`);
    if (tag) {
      tag.textContent = type;
      tag.classList.add('visible');
      setTimeout(() => tag.classList.remove('visible'), 4000);
    }
  });
}

function showAlertOverlay(type, camLabel, timeStr) {
  document.getElementById('overlay-type').textContent = type;
  document.getElementById('overlay-cam').textContent = camLabel;
  document.getElementById('overlay-time').textContent = timeStr;
  document.getElementById('alert-overlay').classList.add('show');
}

function dismissAlert() {
  document.getElementById('alert-overlay').classList.remove('show');
}

// ── LOG ───────────────────────────────
function addLogEntry(type, cam, time, isAlert) {
  const log = document.getElementById('event-log');
  const empty = log.querySelector('.log-empty');
  if (empty) empty.remove();

  const entry = document.createElement('div');
  entry.className = 'log-entry' + (isAlert ? ' alert-entry' : '');
  entry.innerHTML = `
    <span class="log-time">${time}</span>
    <span class="log-type">${type}</span>
    <span class="log-cam">${cam}</span>
  `;
  log.insertBefore(entry, log.firstChild);

  // Mantener máx 50 entradas
  const entries = log.querySelectorAll('.log-entry');
  if (entries.length > 50) entries[entries.length - 1].remove();
}

function clearLog() {
  const log = document.getElementById('event-log');
  log.innerHTML = '<div class="log-empty">Sin eventos recientes</div>';
}

// ── ALERTS LIST ───────────────────────
function updateAlertsList() {
  const list = document.getElementById('alerts-list');
  list.innerHTML = '';

  if (state.alerts.length === 0) {
    list.innerHTML = '<div class="log-empty">Sin alertas registradas</div>';
    return;
  }

  state.alerts.slice(0, 100).forEach(a => {
    const item = document.createElement('div');
    item.className = 'alert-item';
    item.innerHTML = `
      <span class="alert-item-type">${a.type}</span>
      <span class="alert-item-cam">${a.camLabel}</span>
      <span class="alert-item-time">${a.time}</span>
    `;
    list.appendChild(item);
  });
}

function clearAlerts() {
  state.alerts = [];
  state.totalAlerts = 0;
  updateAlertsList();
  updateStats();
  updateBadge();
}

// ── STATS ─────────────────────────────
function updateStats() {
  const activeCams = state.cameras.filter(c => c.active && c.url).length;
  document.getElementById('stat-cameras').textContent = `${activeCams}/4`;
  document.getElementById('stat-alerts').textContent = state.totalAlerts;
  document.getElementById('stat-events').textContent = state.events.length;

  const alertCard = document.getElementById('stat-alert-card');
  if (state.totalAlerts > 0) {
    alertCard.classList.add('has-alerts');
  } else {
    alertCard.classList.remove('has-alerts');
  }
}

function updateBadge() {
  const badge = document.getElementById('alert-badge');
  badge.textContent = state.totalAlerts;
  if (state.totalAlerts > 0) {
    badge.classList.add('visible');
  } else {
    badge.classList.remove('visible');
  }
}

function updateEventCounts() {
  document.getElementById('count-punch').textContent = state.counts.punch;
  document.getElementById('count-fight').textContent = state.counts.fight;
  document.getElementById('count-proximity').textContent = state.counts.proximity;
  document.getElementById('count-theft').textContent = state.counts.theft;
}

// ── BAR CHART ─────────────────────────
function buildBarChart() {
  const chart = document.getElementById('bar-chart');
  chart.innerHTML = '';
  for (let i = 0; i < 24; i++) {
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.id = `bar-${i}`;
    bar.title = `${String(i).padStart(2,'0')}:00`;
    chart.appendChild(bar);
  }
}

function updateBarChart() {
  const max = Math.max(1, ...state.hourlyEvents);
  for (let i = 0; i < 24; i++) {
    const bar = document.getElementById(`bar-${i}`);
    if (!bar) continue;
    const h = Math.round((state.hourlyEvents[i] / max) * 76) + 4;
    bar.style.height = h + 'px';
    if (state.hourlyEvents[i] > 0) bar.classList.add('has-events');
    else bar.classList.remove('has-events');
  }
}

// ── CLOCK & UPTIME ────────────────────
function startClock() {
  const el = document.getElementById('clock');
  const update = () => { el.textContent = formatTime(new Date()); };
  update();
  setInterval(update, 1000);
}

function startUptime() {
  const el = document.getElementById('stat-uptime');
  state.uptimeInterval = setInterval(() => {
    state.uptime++;
    const h = String(Math.floor(state.uptime / 3600)).padStart(2,'0');
    const m = String(Math.floor((state.uptime % 3600) / 60)).padStart(2,'0');
    const s = String(state.uptime % 60).padStart(2,'0');
    el.textContent = `${h}:${m}:${s}`;
  }, 1000);
}

function formatTime(date) {
  return date.toLocaleTimeString('es-ES', { hour12: false });
}

// ── VIEW SWITCHING ─────────────────────
const VIEW_TITLES = {
  dashboard: 'PANEL DE CONTROL',
  cameras:   'CÁMARAS EN VIVO',
  alerts:    'HISTORIAL DE ALERTAS',
  events:    'ANÁLISIS DE EVENTOS',
  settings:  'CONFIGURACIÓN',
};

function switchView(name, btn) {
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  const view = document.getElementById(`view-${name}`);
  if (view) view.classList.add('active');
  if (btn) btn.classList.add('active');

  document.getElementById('view-title').textContent = VIEW_TITLES[name] || name.toUpperCase();

  // Close sidebar on mobile
  if (window.innerWidth <= 768) {
    document.getElementById('sidebar').classList.remove('open');
  }
}

function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
}

// ── SETTINGS ──────────────────────────
function updateThreshold(key, val) {
  document.getElementById(`val-${key}`).textContent = val;
  if (key === 'h') state.settings.thresholdH = +val;
  if (key === 'v') state.settings.thresholdV = +val;
  if (key === 'f') state.settings.thresholdF = +val;
}

function toggleSetting(key) {
  state.settings[key] = !state.settings[key];
  const el = document.getElementById(`toggle-${key}`);
  if (el) el.classList.toggle('active', state.settings[key]);
}

// ── NOTIFICATIONS ─────────────────────
async function requestPushPermission() {
  if ('Notification' in window && Notification.permission === 'default') {
    await Notification.requestPermission();
  }
}

function sendPushNotification(title, body) {
  if (!state.settings.push) return;
  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification(title, { body, icon: 'icons/icon-192.png' });
  }
}

// ── BEEP ──────────────────────────────
function playBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 880;
    osc.type = 'square';
    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.4);
  } catch (_) {}
}

// ── TOAST ─────────────────────────────
function showToast(msg) {
  let toast = document.getElementById('toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'toast';
    toast.style.cssText = `
      position:fixed; bottom:24px; left:50%; transform:translateX(-50%);
      background:#1a1a1a; border:1px solid #333; color:#ccc;
      font-family:'Tenor Sans',serif; font-size:11px; letter-spacing:1.5px;
      text-transform:uppercase; padding:10px 20px; z-index:2000;
      opacity:0; transition:opacity 200ms ease; pointer-events:none;
    `;
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.style.opacity = '1';
  clearTimeout(toast._timeout);
  toast._timeout = setTimeout(() => { toast.style.opacity = '0'; }, 2500);
}

// ── SIMULATE (DEMO) ───────────────────
// Botón oculto para probar sin el backend
// Llama desde consola: simulateDetection()
window.simulateDetection = function(type = 'PUÑETAZO HORIZONTAL', camId = 1) {
  triggerAlert(type, camId);
};

// ── SERVICE WORKER ────────────────────
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
