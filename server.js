require('dotenv').config();
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const db = require('../db');
const cfg = require('../config');

const { CLIENT_ID, CLIENT_SECRET, BASE_URL, DISCORD_LOG_WEBHOOK, DISCORD_VAULT_WEBHOOK } = process.env;
const redirect = `${BASE_URL}/callback`;
const app = express();

const APP_NAME = 'SACRA CORONA UNITA';
const APP_SUB = 'EMERLAS RP';

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(session({
  secret: process.env.SESSION_SECRET || 'emerals-command-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax' }
}));

db.exec(`
CREATE TABLE IF NOT EXISTS vault_logs(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discord_id TEXT,
  kind TEXT,
  amount INTEGER,
  reason TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS payouts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  discord_id TEXT,
  amount INTEGER,
  paid_by TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => '€ ' + Number(n || 0).toLocaleString('it-IT', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const day = (s) => String(s || '').slice(0, 16).replace('T', ' ');
const getGrade = (g) => (cfg.grades && cfg.grades[g]) ? cfg.grades[g] : `Livello ${g ?? 0}`;

async function sendDiscordLog({ title, description = '', color = 0xf97316, fields = [], channel = 'ops' }) {
  const url = (channel === 'vault' && DISCORD_VAULT_WEBHOOK) ? DISCORD_VAULT_WEBHOOK : DISCORD_LOG_WEBHOOK;
  if (!url) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        embeds: [{
          title,
          description,
          color,
          fields,
          footer: { text: `${APP_NAME} · Sistema Log Automatico` },
          timestamp: new Date().toISOString()
        }]
      })
    });
  } catch (err) {
    console.error('Errore invio webhook Discord:', err.message);
  }
}

try { db.exec('ALTER TABLE activities ADD COLUMN member_share INTEGER'); } catch (e) { /* colonna già presente */ }

// share = quota membri (0.30 = 30%). I valori di Materiali e Furti sono da verificare.
const CATALOG = {
  'Categoria A': [
    { name: 'Marijuana', price: 170, share: 0.30, icon: '🌿' },
    { name: 'Hashish', price: 200, share: 0.30, icon: '🟫' }
  ],
  'Categoria B': [
    { name: 'Funghi', price: 300, share: 0.30, icon: '🍄' },
    { name: 'Bustine Funghi', price: 950, share: 0.30, icon: '🛍️' },
    { name: 'Foglie di Coca', price: 400, share: 0.30, icon: '🍃' },
    { name: 'Cocaina', price: 1250, share: 0.30, icon: '❄️' },
    { name: 'Ecstasy', price: 1100, share: 0.30, icon: '💊' }
  ],
  'Materiali & Risorse': [
    { name: 'Minerale Grezzo', price: 85, share: 1.00, icon: '⛏️' },
    { name: 'Composto Tecnico', price: 150, share: 1.00, icon: '🧪' },
    { name: 'Solvente Base', price: 40, share: 1.00, icon: '🛢️' }
  ],
  'Soldi Sporchi (40%)': [
    { name: 'Soldi Sporchi / Rapine', price: 1, yield: 0.40, rankShare: true, icon: '💰', unit: '€ SPORCHI CONSEGNATI',
      note: 'Resa pulito 40% · quota membri in base al proprio rango sul pulito' }
  ],
  'Furti & Alcol (100%)': [
    { name: 'Furti', price: 600, share: 0.25, icon: '🥷' },
    { name: 'Bottiglie di Alcool', price: 150, share: 1.00, icon: '🍾' }
  ]
};

const css = `
:root {
  --bg: #070402;
  --surface: rgba(22, 13, 8, 0.82);
  --surface-strong: #140c07;
  --border: rgba(249, 115, 22, 0.3);
  --border-subtle: rgba(255, 237, 213, 0.08);
  --orange: #f97316;
  --orange-bright: #fb923c;
  --orange-deep: #ea580c;
  --orange-glow: rgba(249, 115, 22, 0.4);
  --gold: #fbbf24;
  --emerald: #10b981;
  --red: #ef4444;
  --text: #fff7ed;
  --muted: #9a8474;
}

@keyframes pageEnter {
  from { opacity: 0; transform: translateY(18px) scale(0.985); filter: blur(6px); }
  to { opacity: 1; transform: translateY(0) scale(1); filter: blur(0); }
}
@keyframes pulseFlame {
  0%, 100% { transform: scale(1); opacity: 1; box-shadow: 0 0 12px var(--orange); }
  50% { transform: scale(1.45); opacity: 0.5; box-shadow: 0 0 24px var(--gold); }
}
@keyframes moltenFlow {
  0% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
  100% { background-position: 0% 50%; }
}
@keyframes shimmerSweep {
  0% { transform: translateX(-160%) skewX(-25deg); }
  35%, 100% { transform: translateX(260%) skewX(-25deg); }
}
@keyframes drawLine {
  from { stroke-dashoffset: 1000; }
  to { stroke-dashoffset: 0; }
}

* { box-sizing: border-box; }
body {
  margin: 0;
  background-color: var(--bg);
  background-image:
    radial-gradient(circle at 50% -10%, rgba(249, 115, 22, 0.24), transparent 48%),
    radial-gradient(circle at 90% 85%, rgba(251, 191, 36, 0.12), transparent 40%),
    radial-gradient(circle at 10% 80%, rgba(234, 88, 12, 0.14), transparent 42%),
    linear-gradient(rgba(255, 237, 213, 0.022) 1px, transparent 1px),
    linear-gradient(90deg, rgba(255, 237, 213, 0.022) 1px, transparent 1px);
  background-size: 100% 100%, 100% 100%, 100% 100%, 38px 38px, 38px 38px;
  color: var(--text);
  font: 14px/1.55 "Inter", system-ui, -apple-system, sans-serif;
  min-height: 100vh;
  overflow-x: hidden;
}

#bgCanvas { position: fixed; inset: 0; pointer-events: none; z-index: 0; }
h1, h2, h3, .display-font { font-family: "Cinzel", Georgia, serif; letter-spacing: 0.05em; }
a { color: inherit; text-decoration: none; }

/* Floating Top Command Header */
.top-shell {
  position: sticky;
  top: 14px;
  z-index: 20;
  max-width: 1360px;
  margin: 14px auto 0;
  padding: 0 20px;
}
.navbar {
  background: rgba(16, 10, 6, 0.86);
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 10px 18px;
  backdrop-filter: blur(22px);
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.7), inset 0 1px 0 rgba(255, 237, 213, 0.14);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  flex-wrap: wrap;
}
.brand-link { display: flex; align-items: center; gap: 12px; }
.brand-icon {
  width: 42px; height: 42px; border-radius: 12px;
  background: linear-gradient(135deg, #f97316, #b45309);
  border: 1px solid rgba(254, 215, 170, 0.6);
  box-shadow: 0 0 22px var(--orange-glow), inset 0 1px 1px rgba(255,255,255,0.5);
  display: grid; place-items: center; font-size: 19px; color: #fff;
  position: relative; overflow: hidden;
  transition: transform 0.35s cubic-bezier(0.22, 1, 0.36, 1);
}
.brand-icon::after {
  content: ""; position: absolute; top: 0; left: 0; width: 55%; height: 100%;
  background: linear-gradient(90deg, transparent, rgba(255,255,255,0.55), transparent);
  animation: shimmerSweep 4s infinite;
}
.brand-link:hover .brand-icon { transform: rotate(8deg) scale(1.08); }
.brand-title { font-weight: 800; font-size: 15px; letter-spacing: 1.4px; color: #fff; }
.brand-sub { font-size: 9.5px; color: var(--orange-bright); font-weight: 700; letter-spacing: 2px; }

/* Navigazione Orizzontale a Pillole */
.nav-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  background: rgba(8, 5, 3, 0.75);
  padding: 5px;
  border-radius: 13px;
  border: 1px solid var(--border-subtle);
  flex-wrap: wrap;
}
.nav-pill {
  padding: 8px 13px;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 600;
  color: #d6c3b3;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  transition: all 0.22s;
}
.nav-pill:hover { color: #fff; background: rgba(249, 115, 22, 0.12); }
.nav-pill.active {
  background: linear-gradient(135deg, rgba(249, 115, 22, 0.32), rgba(234, 88, 12, 0.16));
  color: #fff;
  border: 1px solid rgba(251, 146, 60, 0.55);
  box-shadow: 0 4px 16px rgba(249, 115, 22, 0.28), inset 0 1px 0 rgba(255,255,255,0.18);
}

.right-tools { display: flex; align-items: center; gap: 10px; }
.cmd-btn {
  background: rgba(255, 237, 213, 0.04);
  border: 1px solid var(--border);
  color: #fed7aa;
  padding: 7px 12px;
  border-radius: 10px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  transition: all 0.2s;
}
.cmd-btn:hover { border-color: var(--gold); background: rgba(249, 115, 22, 0.15); }
.kbd { background: #080503; border: 1px solid var(--border-subtle); padding: 1px 6px; border-radius: 5px; font-size: 10.5px; color: var(--muted); }

.user-pill {
  display: flex; align-items: center; gap: 9px;
  background: rgba(255, 237, 213, 0.04);
  border: 1px solid var(--border-subtle);
  padding: 5px 11px 5px 6px;
  border-radius: 999px;
}
.avatar-circle {
  width: 30px; height: 30px; border-radius: 50%;
  background: linear-gradient(135deg, #f97316, #fbbf24);
  color: #140a04; font-weight: 800; font-size: 12px;
  display: grid; place-items: center;
}

/* Pulsanti luccicanti */
.btn-primary {
  background: linear-gradient(135deg, #fb923c, #ea580c, #c2410c);
  color: #fff;
  border: 1px solid rgba(254, 215, 170, 0.5);
  padding: 9px 18px;
  border-radius: 10px;
  font-weight: 700;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  position: relative;
  overflow: hidden;
  box-shadow: 0 6px 22px var(--orange-glow), inset 0 1px 1px rgba(255,255,255,0.45);
  transition: transform 0.2s, box-shadow 0.2s, filter 0.2s;
}
.btn-primary::after {
  content: ""; position: absolute; top: 0; left: 0; width: 45%; height: 100%;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.45), transparent);
  animation: shimmerSweep 3.8s infinite;
}
.btn-primary:hover { transform: translateY(-2px); box-shadow: 0 10px 28px rgba(249, 115, 22, 0.55); filter: brightness(1.08); }

.btn-sm {
  padding: 6px 11px; border-radius: 8px; font-size: 12px; font-weight: 700;
  border: 1px solid var(--border-subtle); background: var(--surface-strong); color: #fff; cursor: pointer;
  transition: transform 0.15s;
}
.btn-sm:hover { transform: scale(1.08); }
.btn-ok { background: rgba(16, 185, 129, 0.16); border-color: var(--emerald); color: #34d399; }
.btn-no { background: rgba(239, 68, 68, 0.16); border-color: var(--red); color: #f87171; }

/* Contenitore principale */
.content {
  position: relative;
  z-index: 2;
  max-width: 1360px;
  margin: 0 auto;
  padding: 26px 20px 60px;
  animation: pageEnter 0.45s cubic-bezier(0.22, 1, 0.36, 1) both;
}

.hero-bar {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 24px;
}
.page-kicker { color: var(--orange-bright); font-size: 11px; font-weight: 700; letter-spacing: 2.2px; text-transform: uppercase; }
.page-title {
  font-size: 32px;
  margin: 4px 0 0;
  text-transform: uppercase;
  background: linear-gradient(90deg, #ffffff 15%, #fed7aa 55%, #fb923c 100%);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}
.live-badge {
  display: inline-flex; align-items: center; gap: 8px;
  background: rgba(249, 115, 22, 0.12);
  border: 1px solid rgba(249, 115, 22, 0.38);
  padding: 7px 14px; border-radius: 999px;
  font-size: 12px; font-weight: 700; color: #fed7aa;
}
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--orange-bright); animation: pulseFlame 2s infinite; }

/* Bento Grid & Finestre Interattive 3D */
.bento-4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 16px; margin-bottom: 20px; }
.bento-main { display: grid; grid-template-columns: 1.55fr 1fr; gap: 20px; margin-bottom: 20px; }
.grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 18px; margin-bottom: 20px; }
.grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; }

.kpi, .panel {
  background: linear-gradient(155deg, rgba(30, 18, 11, 0.86), rgba(14, 9, 6, 0.94));
  border: 1px solid var(--border);
  border-radius: 16px;
  padding: 22px;
  position: relative;
  overflow: hidden;
  backdrop-filter: blur(16px);
  box-shadow: 0 14px 35px rgba(0, 0, 0, 0.58), inset 0 1px 0 rgba(255, 237, 213, 0.12);
  transition: transform 0.22s ease-out, border-color 0.25s, box-shadow 0.25s;
  transform-style: preserve-3d;
}
.kpi::after, .panel::after {
  content: ""; position: absolute; inset: 0;
  background: radial-gradient(380px circle at var(--mx, -200px) var(--my, -200px), rgba(251, 146, 60, 0.2), transparent 70%);
  pointer-events: none;
}
.kpi::before {
  content: ""; position: absolute; top: 0; left: 0; right: 0; height: 2.5px;
  background: linear-gradient(90deg, #ea580c, #fbbf24, #f97316, #ea580c);
  background-size: 200% 100%;
  animation: moltenFlow 3.5s linear infinite;
}
.kpi.green::before { background: linear-gradient(90deg, #059669, #34d399, #fbbf24); background-size: 200% 100%; }
.kpi.red::before { background: linear-gradient(90deg, #dc2626, #f97316, #dc2626); background-size: 200% 100%; }
.kpi.gold::before { background: linear-gradient(90deg, #d97706, #fde047, #f59e0b); background-size: 200% 100%; }

.kpi .glint {
  position: absolute; top: 0; left: 0; width: 42%; height: 100%;
  background: linear-gradient(90deg, transparent, rgba(255, 237, 213, 0.07), transparent);
  pointer-events: none;
  animation: shimmerSweep 6s infinite;
}
.kpi:hover, a.panel:hover {
  border-color: rgba(251, 146, 60, 0.7);
  box-shadow: 0 20px 42px rgba(0, 0, 0, 0.68), 0 0 26px rgba(249, 115, 22, 0.22);
}
.kpi-label { font-size: 11px; font-weight: 700; color: #fed7aa; letter-spacing: 1px; text-transform: uppercase; }
.kpi-val { font-size: 31px; font-weight: 800; margin: 10px 0 4px; font-family: ui-monospace, monospace; }
.kpi-sub { font-size: 12px; color: var(--muted); }
.panel { margin-bottom: 20px; }

/* Barre Interattive nel Grafico Bento */
.bar-chart { display: flex; align-items: flex-end; gap: 14px; height: 170px; padding-top: 24px; border-bottom: 1px solid var(--border-subtle); }
.bar-col { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 8px; height: 100%; justify-content: flex-end; cursor: pointer; }
.bar-fill {
  width: 100%; max-width: 44px; min-height: 10px;
  border-radius: 8px 8px 3px 3px;
  background: linear-gradient(180deg, #fbbf24, #f97316, #9a3412);
  box-shadow: 0 0 18px rgba(249, 115, 22, 0.35), inset 0 1px 1px rgba(255,255,255,0.45);
  transition: transform 0.25s, filter 0.25s;
}
.bar-col:hover .bar-fill { transform: scaleY(1.06) scaleX(1.06); filter: brightness(1.2); }
.bar-label { font-size: 11px; color: var(--muted); font-weight: 600; }

/* Feed Interattivo */
.feed-item {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 11px 13px; border-radius: 11px;
  background: rgba(8, 5, 3, 0.65);
  border: 1px solid var(--border-subtle);
  margin-bottom: 9px;
  cursor: pointer;
  transition: all 0.2s;
}
.feed-item:hover { border-color: var(--orange-bright); transform: translateX(4px); background: rgba(249, 115, 22, 0.08); }

/* Modale Command Palette & Dettagli */
.modal-backdrop {
  position: fixed; inset: 0; background: rgba(4, 2, 1, 0.78);
  backdrop-filter: blur(8px); z-index: 50;
  display: none; place-items: center; padding: 20px;
}
.modal-backdrop.open { display: grid; }
.modal-box {
  width: 100%; max-width: 520px;
  background: #140c07; border: 1px solid var(--orange);
  border-radius: 16px; padding: 22px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.85), 0 0 35px rgba(249, 115, 22, 0.25);
}
.cmd-item {
  display: flex; justify-content: space-between; align-items: center;
  padding: 11px 14px; border-radius: 10px; margin-top: 6px;
  background: rgba(255, 237, 213, 0.03); border: 1px solid transparent;
  transition: all 0.15s;
}
.cmd-item:hover { border-color: var(--orange-bright); background: rgba(249, 115, 22, 0.14); }

/* Form, Pillole e Tabelle */
.panel-head { display: flex; align-items: center; gap: 13px; margin-bottom: 18px; }
.step-num {
  width: 34px; height: 34px; border-radius: 10px;
  background: linear-gradient(135deg, rgba(249, 115, 22, 0.28), rgba(251, 191, 36, 0.12));
  border: 1px solid rgba(251, 146, 60, 0.55);
  color: #fed7aa; display: grid; place-items: center; font-weight: 800;
}
.cat-pills, .filter-pills { display: flex; flex-wrap: wrap; gap: 9px; margin-bottom: 16px; }
.pill {
  padding: 8px 16px; border-radius: 999px;
  background: rgba(255, 237, 213, 0.04); border: 1px solid var(--border-subtle);
  color: #e7d5c5; cursor: pointer; font-weight: 600; font-size: 13px; transition: all 0.2s;
}
.pill:hover { border-color: var(--orange-bright); color: #fff; }
.pill.active {
  border-color: var(--orange-bright); color: #fff;
  background: linear-gradient(135deg, rgba(249, 115, 22, 0.34), rgba(234, 88, 12, 0.18));
  box-shadow: 0 0 18px rgba(249, 115, 22, 0.3);
}
.prod-card {
  background: rgba(14, 9, 6, 0.92); border: 1px solid var(--border-subtle);
  border-radius: 13px; padding: 16px; cursor: pointer; transition: all 0.22s;
}
.prod-card:hover { transform: translateY(-3px); border-color: rgba(251, 146, 60, 0.55); }
.prod-card.selected {
  border-color: var(--orange-bright);
  background: linear-gradient(145deg, rgba(249, 115, 22, 0.25), rgba(24, 15, 10, 0.96));
  box-shadow: 0 8px 25px rgba(249, 115, 22, 0.28);
}
.prod-badge { display: inline-block; font-size: 11px; padding: 2px 7px; border-radius: 4px; background: rgba(251, 191, 36, 0.18); color: #fde68a; margin-left: 6px; }

input, select {
  width: 100%; background: #0c0705; border: 1px solid var(--border-subtle);
  color: #fff; padding: 11px 14px; border-radius: 10px; font-size: 14px; margin-top: 6px;
}
input:focus, select:focus { outline: none; border-color: var(--orange-bright); box-shadow: 0 0 0 3px rgba(249, 115, 22, 0.22); }

.scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: 13px 14px; border-bottom: 1px solid var(--border-subtle); }
th { font-size: 11px; text-transform: uppercase; letter-spacing: 1.2px; color: var(--orange-bright); }
tbody tr:hover td { background: rgba(249, 115, 22, 0.07); }
.status-ok { color: #34d399; font-weight: 700; }
.status-pending { color: var(--gold); font-weight: 700; }
.status-no { color: #f87171; font-weight: 700; }
.badge-role {
  display: inline-block; font-size: 10px; font-weight: 800; padding: 2px 8px; border-radius: 5px;
  background: rgba(251, 191, 36, 0.16); border: 1px solid rgba(251, 191, 36, 0.45); color: #fde68a; text-transform: uppercase;
}
.chart-line { stroke-dasharray: 1000; stroke-dashoffset: 1000; animation: drawLine 1.4s cubic-bezier(0.22, 1, 0.36, 1) forwards; }
.login-wrap { margin: auto; max-width: 450px; width: 100%; padding: 24px; position: relative; z-index: 2; }

@media (max-width: 960px) { .bento-main { grid-template-columns: 1fr; } }
`;

function layout({ user, isCapo, active, section, title, body }) {
  const m = db.prepare('SELECT * FROM members WHERE discord_id=?').get(user.id) || {};
  const roleName = getGrade(m.grade);
  const initials = String(user.name || 'U').slice(0, 2).toUpperCase();

  return `<!doctype html>
<html lang="it">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${esc(title)} · ${esc(APP_NAME)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@700;800&family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>${css}</style>
</head>
<body>
  <canvas id="bgCanvas"></canvas>

  <div class="top-shell">
    <nav class="navbar">
      <a href="/dashboard" class="brand-link">
        <div class="brand-icon display-font">👑</div>
        <div>
          <div class="brand-title display-font">${esc(APP_NAME)}</div>
          <div class="brand-sub">${esc(APP_SUB)}</div>
        </div>
      </a>

      <div class="nav-pills">
        <a class="nav-pill ${active === 'dashboard' ? 'active' : ''}" href="/dashboard">🏛️ Dashboard</a>
        <a class="nav-pill ${active === 'personale' ? 'active' : ''}" href="/personale">👤 Personale</a>
        <a class="nav-pill ${active === 'nuova' ? 'active' : ''}" href="/nuova-operazione">➕ Registra</a>
        <a class="nav-pill ${active === 'registro' ? 'active' : ''}" href="/registro">📋 Registro</a>
        ${isCapo ? `
          <a class="nav-pill ${active === 'membri' ? 'active' : ''}" href="/membri">👥 Membri</a>
          <a class="nav-pill ${active === 'stipendi' ? 'active' : ''}" href="/stipendi">💼 Compensi</a>
          <a class="nav-pill ${active === 'caveau' ? 'active' : ''}" href="/caveau">👑 Cassa</a>
        ` : ''}
      </div>

      <div class="right-tools">
        <button type="button" class="cmd-btn" onclick="openCmd()">🔍 Navigazione <span class="kbd">Ctrl K</span></button>
        <div class="user-pill" title="${esc(roleName)}">
          <div class="avatar-circle">${esc(initials)}</div>
          <span style="font-weight:700;font-size:12.5px">${esc(user.name)}</span>
          <a href="/logout" title="Disconnetti" style="color:var(--muted);margin-left:4px">↪</a>
        </div>
      </div>
    </nav>
  </div>

  <main class="content">
    <div class="hero-bar">
      <div>
        <div class="page-kicker">// ${esc(section)}</div>
        <h1 class="page-title">${esc(title)}</h1>
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <div class="live-badge"><span class="dot"></span> <span id="liveClock">--:--:--</span> · LIVE SYNC</div>
        <a href="/nuova-operazione" class="btn-primary">+ Nuova Operazione</a>
      </div>
    </div>
    ${body}
  </main>

  <!-- Command Palette Interattiva (Ctrl+K) -->
  <div class="modal-backdrop" id="cmdModal" onclick="if(event.target===this)closeCmd()">
    <div class="modal-box">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <span class="page-kicker">NAVIGAZIONE RAPIDA</span>
        <button class="btn-sm" onclick="closeCmd()">ESC</button>
      </div>
      <input type="text" id="cmdSearch" placeholder="Scrivi dove vuoi andare..." oninput="filterCmd()">
      <div id="cmdList" style="margin-top:10px">
        <a class="cmd-item" href="/dashboard"><span>🏛️ Dashboard Live & Grafici</span><span class="kbd">Home</span></a>
        <a class="cmd-item" href="/personale"><span>👤 Zona Personale & Rendimento</span><span class="kbd">Profilo</span></a>
        <a class="cmd-item" href="/nuova-operazione"><span>➕ Registra Nuova Operazione</span><span class="kbd">Nuovo</span></a>
        <a class="cmd-item" href="/registro"><span>📋 Registro Esiti & Convalide</span><span class="kbd">Audit</span></a>
        ${isCapo ? `
          <a class="cmd-item" href="/membri"><span>👥 Gestione Membri & Ruoli</span><span class="kbd">Staff</span></a>
          <a class="cmd-item" href="/stipendi"><span>💼 Gestione & Liquidazione Compensi</span><span class="kbd">Paghe</span></a>
          <a class="cmd-item" href="/caveau"><span>👑 Amministrazione & Cassaforte</span><span class="kbd">Admin</span></a>
        ` : ''}
      </div>
    </div>
  </div>

  <!-- Finestra Modale Dettaglio Operazione -->
  <div class="modal-backdrop" id="detailModal" onclick="if(event.target===this)this.classList.remove('open')">
    <div class="modal-box">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <span class="page-kicker">SCHEDA OPERAZIONE</span>
        <button class="btn-sm" onclick="document.getElementById('detailModal').classList.remove('open')">✕</button>
      </div>
      <div id="detailBody"></div>
    </div>
  </div>

  <script>
    function tick() {
      const el = document.getElementById('liveClock');
      if (el) el.textContent = new Date().toLocaleTimeString('it-IT');
    }
    tick(); setInterval(tick, 1000);

    // Command Palette Ctrl+K
    function openCmd() {
      document.getElementById('cmdModal').classList.add('open');
      setTimeout(() => document.getElementById('cmdSearch').focus(), 50);
    }
    function closeCmd() { document.getElementById('cmdModal').classList.remove('open'); }
    function filterCmd() {
      const q = document.getElementById('cmdSearch').value.toLowerCase();
      document.querySelectorAll('#cmdList .cmd-item').forEach(el => {
        el.style.display = el.textContent.toLowerCase().includes(q) ? 'flex' : 'none';
      });
    }
    window.addEventListener('keydown', e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmd(); }
      if (e.key === 'Escape') { closeCmd(); document.getElementById('detailModal').classList.remove('open'); }
    });

    // Effetto 3D Tilt + Spotlight dinamico sulle card
    document.querySelectorAll('.kpi, .panel').forEach(card => {
      card.addEventListener('mousemove', e => {
        const r = card.getBoundingClientRect();
        const x = e.clientX - r.left;
        const y = e.clientY - r.top;
        card.style.setProperty('--mx', x + 'px');
        card.style.setProperty('--my', y + 'px');
        if (card.classList.contains('kpi')) {
          const rx = ((y / r.height) - 0.5) * -7;
          const ry = ((x / r.width) - 0.5) * 7;
          card.style.transform = \`perspective(700px) rotateX(\${rx}deg) rotateY(\${ry}deg) translateY(-4px)\`;
        }
      });
      card.addEventListener('mouseleave', () => {
        card.style.setProperty('--mx', '-200px');
        card.style.setProperty('--my', '-200px');
        if (card.classList.contains('kpi')) card.style.transform = '';
      });
    });

    // Contatori numerici animati
    document.querySelectorAll('[data-count]').forEach(el => {
      const target = parseFloat(el.getAttribute('data-count')) || 0;
      const isCurr = el.getAttribute('data-currency') === '1';
      const dur = 950;
      const t0 = performance.now();
      function frame(now) {
        const p = Math.min((now - t0) / dur, 1);
        const ease = 1 - Math.pow(1 - p, 4);
        const val = Math.round(target * ease);
        el.textContent = (isCurr ? '€ ' : '') + val.toLocaleString('it-IT');
        if (p < 1) requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    });

    // Particelle scintillanti arancioni e dorate
    const cvs = document.getElementById('bgCanvas');
    const ctx = cvs.getContext('2d');
    let w, h, pts;
    function initParticles() {
      w = cvs.width = window.innerWidth;
      h = cvs.height = window.innerHeight;
      pts = Array.from({ length: 42 }, () => ({
        x: Math.random() * w, y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.4, vy: -Math.random() * 0.45 - 0.1,
        r: Math.random() * 2 + 0.7, gold: Math.random() > 0.65, phase: Math.random() * Math.PI * 2
      }));
    }
    function drawParticles(t) {
      ctx.clearRect(0, 0, w, h);
      pts.forEach(p => {
        p.x += p.vx; p.y += p.vy;
        if (p.y < -10) { p.y = h + 10; p.x = Math.random() * w; }
        if (p.x < -10) p.x = w + 10;
        if (p.x > w + 10) p.x = -10;
        const alpha = 0.25 + 0.35 * Math.sin(t * 0.003 + p.phase);
        ctx.fillStyle = p.gold ? \`rgba(251, 191, 36, \${alpha})\` : \`rgba(249, 115, 22, \${alpha})\`;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
      });
      requestAnimationFrame(drawParticles);
    }
    window.addEventListener('resize', initParticles);
    initParticles(); requestAnimationFrame(drawParticles);
  </script>
</body>
</html>`;
}

// Legge i ruoli Discord dell'utente e aggiorna il suo grado nel gestionale.
async function syncGrade(userId) {
  const token = process.env.DISCORD_TOKEN || process.env.TOKEN;
  const guildId = process.env.GUILD_ID;
  if (!token || !guildId) return;
  try {
    const r = await fetch(`https://discord.com/api/v10/guilds/${guildId}/members/${userId}`, {
      headers: { Authorization: `Bot ${token}` }
    });
    if (!r.ok) return;
    const member = await r.json();
    const roles = cfg.hierarchyRoles || [];
    const top = roles.findIndex(id => (member.roles || []).includes(id)); // 0 = ruolo più alto
    if (top >= 0) db.prepare('UPDATE members SET grade=? WHERE discord_id=?').run(roles.length - 1 - top, userId);
  } catch (err) {
    console.error('Errore sync ruoli:', err.message);
  }
}

const auth = async (req, res, next) => {
  if (!req.session.user) return res.redirect('/');
  if (!req.session.syncAt || Date.now() - req.session.syncAt > 10 * 60 * 1000) {
    await syncGrade(req.session.user.id);
    req.session.syncAt = Date.now();
  }
  req.isCapo = db.isCapo(req.session.user.id);
  next();
};

// Login
app.get('/', (req, res) => {
  if (req.session.user) return res.redirect('/dashboard');
  res.send(`<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Accesso · ${esc(APP_NAME)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@700;800&family=Inter:wght@400;600;800&display=swap" rel="stylesheet">
  <style>${css}</style></head>
  <body style="display:flex"><div class="login-wrap"><div class="panel" style="text-align:center;padding:44px 32px">
    <div class="brand-icon display-font" style="margin:0 auto 18px;width:64px;height:64px;font-size:26px">👑</div>
    <div class="page-kicker">AREA RISERVATA · ACCESSO DISCORD</div>
    <h1 class="display-font" style="margin:10px 0 12px;font-size:28px">${esc(APP_NAME)}</h1>
    <p style="color:var(--muted);margin-bottom:28px;line-height:1.6">Accedi con il tuo account Discord per entrare nella dashboard operativa e monitorare le attività in tempo reale.</p>
    <a class="btn-primary" style="width:100%;justify-content:center;padding:14px;font-size:15px" href="/login">Accedi con Discord</a>
  </div></div></body></html>`);
});

app.get('/login', (req, res) => {
  req.session.state = crypto.randomUUID();
  res.redirect('https://discord.com/oauth2/authorize?' + new URLSearchParams({
    client_id: CLIENT_ID, response_type: 'code', redirect_uri: redirect, scope: 'identify', state: req.session.state
  }));
});

app.get('/callback', async (req, res) => {
  try {
    if (!req.query.code || req.query.state !== req.session.state) return res.status(400).send('Accesso non valido. Riprova da /login.');
    const tok = await (await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: 'authorization_code',
        code: req.query.code, redirect_uri: redirect
      })
    })).json();
    const u = await (await fetch('https://discord.com/api/users/@me', { headers: { Authorization: `Bearer ${tok.access_token}` } })).json();
    db.ensure(u.id, u.username);
    await syncGrade(u.id);
    req.session.user = { id: u.id, name: u.global_name || u.username };
    res.redirect('/dashboard');
  } catch {
    res.status(500).send('Errore durante il login con Discord.');
  }
});

app.get('/logout', (req, res) => req.session.destroy(() => res.redirect('/')));

// 1. DASHBOARD LIVE (BENTO GRID INTERATTIVA)
app.get('/dashboard', auth, (req, res) => {
  const okSum = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM activities WHERE status='ok'").get().s;
  const pendSum = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM activities WHERE status='pending'").get().s;
  const vaultIn = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM vault_logs WHERE kind='deposit'").get().s;
  const vaultOut = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM vault_logs WHERE kind='withdraw'").get().s;
  const cassa = okSum + vaultIn - vaultOut;
  const activeMembers = db.prepare("SELECT COUNT(DISTINCT discord_id) c FROM activities").get().c;

  const latestOps = db.prepare(`
    SELECT a.*, m.username FROM activities a
    LEFT JOIN members m ON a.discord_id = m.discord_id
    ORDER BY a.id DESC LIMIT 6
  `).all();

  const barsData = latestOps.slice().reverse();
  const maxBar = Math.max(100, ...barsData.map(b => b.amount || 0));

  const body = `
    <div class="bento-4">
      <div class="kpi green">
        <div class="glint"></div>
        <div class="kpi-label">💶 FATTURATO APPROVATO</div>
        <div class="kpi-val" style="color:#34d399" data-count="${okSum}" data-currency="1">${money(okSum)}</div>
        <div class="kpi-sub">Convalidato nel periodo</div>
      </div>
      <div class="kpi red">
        <div class="glint"></div>
        <div class="kpi-label">⏳ IN ATTESA DI VERIFICA</div>
        <div class="kpi-val" style="color:#fb923c" data-count="${pendSum}" data-currency="1">${money(pendSum)}</div>
        <div class="kpi-sub">Da approvare in registro</div>
      </div>
      <div class="kpi">
        <div class="glint"></div>
        <div class="kpi-label">🏛️ FONDO CASSA NETTO</div>
        <div class="kpi-val" style="color:#fed7aa" data-count="${cassa}" data-currency="1">${money(cassa)}</div>
        <div class="kpi-sub">Disponibilità immediata</div>
      </div>
      <div class="kpi gold">
        <div class="glint"></div>
        <div class="kpi-label">👥 OPERATORI ATTIVI</div>
        <div class="kpi-val" style="color:#fbbf24" data-count="${activeMembers}">${activeMembers}</div>
        <div class="kpi-sub">Membri con attività</div>
      </div>
    </div>

    <div class="bento-main">
      <div class="panel" style="margin-bottom:0">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
          <div>
            <div class="page-kicker">ANALISI VOLUMI</div>
            <h3 style="margin:2px 0 0;color:#fed7aa">ULTIME OPERAZIONI REGISTRATE</h3>
          </div>
          <span id="barHoverInfo" style="font-size:12px;color:#fbbf24;font-weight:700">Passa sulle barre</span>
        </div>
        <div class="bar-chart">
          ${barsData.length ? barsData.map(b => {
            const pct = Math.max(12, Math.round(((b.amount || 0) / maxBar) * 100));
            return `<div class="bar-col"
              onmouseenter="document.getElementById('barHoverInfo').textContent='#${b.id} · ${esc(b.item)} (${money(b.amount)})'"
              onclick="showOpDetail(${b.id}, '${esc(b.username || b.discord_id)}', '${esc(b.category)}', '${esc(b.item)}', ${b.qty}, '${money(b.amount)}', '${esc(b.status)}')">
              <div class="bar-fill" style="height:${pct}%"></div>
              <div class="bar-label">#${b.id}</div>
            </div>`;
          }).join('') : '<div style="color:var(--muted);margin:auto">Nessun dato sufficiente per il grafico.</div>'}
        </div>
      </div>

      <div class="panel" style="margin-bottom:0">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
          <h3 style="margin:0;color:#fed7aa">⚡ FEED LIVE</h3>
          <a href="/registro" style="font-size:12px;color:var(--orange-bright);font-weight:700">Vedi tutto →</a>
        </div>
        ${latestOps.length ? latestOps.map(op => `
          <div class="feed-item" onclick="showOpDetail(${op.id}, '${esc(op.username || op.discord_id)}', '${esc(op.category)}', '${esc(op.item)}', ${op.qty}, '${money(op.amount)}', '${esc(op.status)}')">
            <div>
              <div style="font-weight:700;font-size:13px">${esc(op.item)} <span style="color:var(--muted)">x${op.qty}</span></div>
              <div style="font-size:11px;color:var(--muted)">${esc(op.username || op.discord_id)} · ${esc(day(op.created_at))}</div>
            </div>
            <div style="text-align:right">
              <div style="font-weight:800;color:#fdba74;font-family:monospace">${money(op.amount)}</div>
              <div style="font-size:10px" class="${op.status === 'ok' ? 'status-ok' : op.status === 'no' ? 'status-no' : 'status-pending'}">
                ${op.status === 'ok' ? 'APPROVATA' : op.status === 'no' ? 'RIFIUTATA' : 'IN ATTESA'}
              </div>
            </div>
          </div>
        `).join('') : '<div style="color:var(--muted)">Nessuna operazione recente.</div>'}
      </div>
    </div>

    <script>
      function showOpDetail(id, user, cat, item, qty, amount, status) {
        const stMap = { ok: '✅ Approvata', pending: '⏳ In attesa', no: '❌ Rifiutata' };
        document.getElementById('detailBody').innerHTML = \`
          <h2 style="margin:0 0 14px;color:#fed7aa">Operazione #\${id}</h2>
          <div style="display:grid;gap:10px;font-size:14px">
            <div><span style="color:var(--muted)">Operatore:</span> <strong>\${user}</strong></div>
            <div><span style="color:var(--muted)">Categoria:</span> <strong>\${cat}</strong></div>
            <div><span style="color:var(--muted)">Articolo:</span> <strong>\${item} (x\${qty})</strong></div>
            <div><span style="color:var(--muted)">Importo:</span> <strong style="color:#fbbf24">\${amount}</strong></div>
            <div><span style="color:var(--muted)">Stato:</span> <strong>\${stMap[status] || status}</strong></div>
          </div>
        \`;
        document.getElementById('detailModal').classList.add('open');
      }
    </script>
  `;
  res.send(layout({ user: req.session.user, isCapo: req.isCapo, active: 'dashboard', section: 'DASHBOARD ESECUTIVA', title: 'Il Conto della Settimana', body }));
});

// 2. ZONA PERSONALE
app.get('/personale', auth, (req, res) => {
  const uid = req.session.user.id;
  const mine = db.prepare('SELECT * FROM activities WHERE discord_id=? ORDER BY id DESC LIMIT 40').all(uid);
  const san = db.prepare('SELECT * FROM sanctions WHERE discord_id=? ORDER BY id DESC').all(uid);
  const myTotal = db.prepare("SELECT COALESCE(SUM(COALESCE(member_share, amount)),0) s FROM activities WHERE discord_id=? AND status='ok'").get(uid).s;
  const st = { pending: ['In attesa', 'status-pending'], ok: ['Approvata', 'status-ok'], no: ['Rifiutata', 'status-no'] };

  const recent = mine.slice(0, 7).reverse();
  const maxVal = Math.max(100, ...recent.map(r => r.amount || 0));
  const points = Array.from({ length: 7 }, (_, i) => {
    const val = recent[i] ? recent[i].amount : 0;
    const x = 40 + i * 110;
    const y = 130 - Math.round((val / maxVal) * 100);
    return { x, y, val };
  });
  const polyPoints = points.map(p => `${p.x},${p.y}`).join(' ');

  const body = `
    <div class="grid-2">
      <div class="kpi green">
        <div class="glint"></div>
        <div class="kpi-label">MIO IMPORTO APPROVATO</div>
        <div class="kpi-val" style="color:#34d399" data-count="${myTotal}" data-currency="1">${money(myTotal)}</div>
        <div class="kpi-sub">Periodo contabile corrente</div>
      </div>
      <div class="kpi gold">
        <div class="glint"></div>
        <div class="kpi-label">OPERAZIONI PARTECIPATE</div>
        <div class="kpi-val" style="color:#fbbf24" data-count="${mine.length}">${mine.length}</div>
        <div class="kpi-sub">Ultime 40 attività registrate</div>
      </div>
    </div>

    <div class="panel">
      <div class="page-kicker" style="margin-bottom:4px">RENDIMENTO RECENTE</div>
      <h3 style="margin:0 0 16px;color:#fed7aa">ANDAMENTO ATTIVITÀ PERSONALI</h3>
      <div class="scroll">
        <svg viewBox="0 0 740 165" style="width:100%;height:175px;overflow:visible">
          <defs>
            <linearGradient id="orangeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="#ea580c" />
              <stop offset="50%" stop-color="#f97316" />
              <stop offset="100%" stop-color="#fbbf24" />
            </linearGradient>
          </defs>
          <line x1="30" y1="30" x2="710" y2="30" stroke="rgba(255,237,213,0.06)" />
          <line x1="30" y1="80" x2="710" y2="80" stroke="rgba(255,237,213,0.06)" />
          <line x1="30" y1="130" x2="710" y2="130" stroke="rgba(255,237,213,0.14)" />
          <polyline class="chart-line" fill="none" stroke="url(#orangeGrad)" stroke-width="3.5" points="${polyPoints}" />
          ${points.map((p, idx) => `
            <circle cx="${p.x}" cy="${p.y}" r="5.5" fill="#fbbf24" stroke="#080503" stroke-width="2" />
            <text x="${p.x}" y="152" fill="#9a8474" font-size="11" text-anchor="middle">Op ${idx + 1}</text>
          `).join('')}
        </svg>
      </div>
    </div>

    <div class="grid-2">
      <div class="panel" style="margin-bottom:0">
        <h3 style="margin-top:0;color:#fed7aa">LE TUE REGISTRAZIONI</h3>
        <div class="scroll"><table>
          <thead><tr><th>Data</th><th>Articolo</th><th>Qtà</th><th>Importo</th><th>Stato</th></tr></thead>
          <tbody>
            ${mine.length ? mine.map(a => `<tr>
              <td>${esc(day(a.created_at))}</td>
              <td>${esc(a.item)}</td>
              <td>${esc(a.qty)}</td>
              <td style="color:#fdba74;font-weight:700">${money(a.amount)}</td>
              <td class="${(st[a.status] || [])[1] || ''}">${(st[a.status] || [a.status])[0]}</td>
            </tr>`).join('') : '<tr><td colspan="5" style="color:var(--muted)">Nessuna registrazione trovata.</td></tr>'}
          </tbody>
        </table></div>
      </div>

      <div class="panel" style="margin-bottom:0">
        <h3 style="margin-top:0;color:#fed7aa">SEGNALAZIONI & NOTE</h3>
        <div class="scroll"><table>
          <thead><tr><th>Data</th><th>Tipo</th><th>Motivo</th></tr></thead>
          <tbody>
            ${san.length ? san.map(s => `<tr><td>${esc(day(s.created_at))}</td><td>${esc(s.kind)}</td><td>${esc(s.reason)}</td></tr>`).join('')
              : '<tr><td colspan="3" style="color:var(--muted)">Nessuna nota presente.</td></tr>'}
          </tbody>
        </table></div>
      </div>
    </div>
  `;
  res.send(layout({ user: req.session.user, isCapo: req.isCapo, active: 'personale', section: 'AREA RISERVATA MEMBRO', title: 'Zona Personale', body }));
});

// 3. NUOVA OPERAZIONE (DISPOSIZIONE AFFIANCATA INTERATTIVA)
app.get('/nuova-operazione', auth, (req, res) => {
  const cats = Object.keys(CATALOG);
  const me = db.prepare('SELECT grade FROM members WHERE discord_id=?').get(req.session.user.id) || {};
  const rankPct = (cfg.rankShare || [])[me.grade ?? 0] ?? 30;
  const body = `
    <form method="POST" action="/nuova-operazione" id="opForm" class="bento-main">
      <div class="panel" style="margin-bottom:0">
        <div class="panel-head"><div class="step-num">01</div><div><h3 style="margin:0;color:#fed7aa">SELEZIONA MERCE</h3><div style="font-size:12px;color:var(--muted)">Scegli la categoria e il prodotto da registrare</div></div></div>
        <div class="cat-pills" id="catPills">
          ${cats.map((c, i) => `<button type="button" class="pill ${i === 0 ? 'active' : ''}" onclick="selectCat('${esc(c)}', this)">${esc(c)}</button>`).join('')}
        </div>
        <div class="grid-2" id="prodGrid" style="margin-bottom:0"></div>
      </div>

      <div class="panel" style="margin-bottom:0;display:flex;flex-direction:column;justify-content:space-between">
        <div>
          <div class="panel-head"><div class="step-num">02</div><div><h3 style="margin:0;color:#fed7aa">QUANTITÀ & RIEPILOGO</h3><div style="font-size:12px;color:var(--muted)">Calcolo automatico in tempo reale</div></div></div>
          <input type="hidden" name="category" id="fCat">
          <input type="hidden" name="item" id="fItem">

          <div style="margin-bottom:14px">
            <label style="font-size:11px;font-weight:700;color:var(--orange-bright);letter-spacing:1px">ARTICOLO SELEZIONATO</label>
            <input type="text" id="dispProd" readonly value="Nessuno">
          </div>
          <div>
            <label id="qtyLabel" style="font-size:11px;font-weight:700;color:var(--orange-bright);letter-spacing:1px">QUANTITÀ (PEZZI)</label>
            <div class="cat-pills" style="margin:8px 0 0">
              ${[5, 10, 15, 25, 50, 75, 100, 150].map(n => `<button type="button" class="pill" onclick="setQty(${n})">${n}</button>`).join('')}
            </div>
            <input type="number" name="qty" id="fQty" min="1" value="1" required oninput="recalc()" placeholder="Oppure inserisci quantità personalizzata...">
          </div>
        </div>

        <div style="margin-top:24px;padding:18px;background:#0c0705;border:1px solid var(--border);border-radius:13px">
          <div style="display:flex;justify-content:space-between;font-size:13px;color:var(--muted)"><span>Importo totale lordo</span><strong id="totDisplay" style="color:#fbbf24;font-family:monospace;font-size:20px">€ 0</strong></div>
          <div style="display:flex;justify-content:space-between;font-size:13px;color:var(--muted);margin-top:8px"><span>Quota membro</span><strong id="sumMember" style="color:#34d399;font-family:monospace">€ 0</strong></div>
          <div style="display:flex;justify-content:space-between;font-size:13px;color:var(--muted);margin:8px 0 14px"><span>Quota cassa famiglia</span><strong id="sumFamily" style="color:#fed7aa;font-family:monospace">€ 0</strong></div>
          <button type="submit" class="btn-primary" style="width:100%;justify-content:center;padding:13px;font-size:14px">Conferma Operazione →</button>
        </div>
      </div>
    </form>

    <script>
      const CATALOG = ${JSON.stringify(CATALOG)};
      const RANK_PCT = ${Number(rankPct)};
      let currentCat = ${JSON.stringify(cats[0])};
      let currentItem = CATALOG[currentCat][0];
      const eur = n => '€ ' + Math.round(n).toLocaleString('it-IT');

      function selectCat(cat, btn) {
        currentCat = cat;
        document.querySelectorAll('#catPills .pill').forEach(p => p.classList.remove('active'));
        if (btn) btn.classList.add('active');
        renderProds();
      }
      function selectProd(idx) { currentItem = CATALOG[currentCat][idx]; renderProds(); }
      function setQty(n) { document.getElementById('fQty').value = n; recalc(); }

      function renderProds() {
        const list = CATALOG[currentCat] || [];
        if (!list.includes(currentItem)) currentItem = list[0];
        document.getElementById('prodGrid').innerHTML = list.map(function (p, i) {
          const sub = p.note
            ? '<div style="font-size:11.5px;color:var(--muted);margin-top:6px">' + p.note + ' (il tuo: ' + RANK_PCT + '%)</div>'
            : '<div style="color:#fdba74;font-size:12.5px;margin-top:4px;font-family:monospace">€ ' + p.price + ' / pz <span class="prod-badge">' + Math.round(p.share * 100) + '% Membri</span></div>';
          return '<div class="prod-card ' + (p === currentItem ? 'selected' : '') + '" onclick="selectProd(' + i + ')">' +
            '<div style="font-size:24px;margin-bottom:6px">' + p.icon + '</div>' +
            '<div style="font-weight:700;font-size:14px">' + p.name + '</div>' + sub + '</div>';
        }).join('');
        recalc();
      }

      function recalc() {
        const qty = Math.max(1, parseInt(document.getElementById('fQty').value || '1', 10));
        let gross = 0, pct = 0;
        if (currentItem) {
          gross = Math.round(currentItem.price * qty * (currentItem.yield || 1));
          pct = currentItem.rankShare ? RANK_PCT / 100 : currentItem.share;
        }
        const member = Math.round(gross * pct);
        document.getElementById('fCat').value = currentCat;
        document.getElementById('fItem').value = currentItem ? currentItem.name : '';
        document.getElementById('dispProd').value = currentItem ? currentItem.name : '';
        document.getElementById('qtyLabel').textContent = (currentItem && currentItem.unit) || 'QUANTITÀ (PEZZI)';
        document.getElementById('totDisplay').textContent = eur(gross);
        document.getElementById('sumMember').textContent = eur(member) + ' (' + Math.round(pct * 100) + '%)';
        document.getElementById('sumFamily').textContent = eur(gross - member);
      }
      renderProds();
    </script>
  `;
  res.send(layout({ user: req.session.user, isCapo: req.isCapo, active: 'nuova', section: 'CASSA OPERATIVA', title: 'Nuova Operazione', body }));
});

app.post('/nuova-operazione', auth, async (req, res) => {
  const { category, item, qty } = req.body;
  const q = Math.max(1, parseInt(qty, 10) || 1);
  const def = (CATALOG[category] || []).find(x => x.name === item);
  if (!def) return res.redirect('/nuova-operazione');

  const me = db.prepare('SELECT grade FROM members WHERE discord_id=?').get(req.session.user.id) || {};
  const rankPct = (cfg.rankShare || [])[me.grade ?? 0] ?? 30;
  const a = Math.round(def.price * q * (def.yield || 1));
  const share = Math.round(a * (def.rankShare ? rankPct / 100 : def.share));
  const status = req.isCapo ? 'ok' : 'pending';

  const info = db.prepare('INSERT INTO activities(discord_id, category, item, qty, amount, status, member_share) VALUES(?, ?, ?, ?, ?, ?, ?)')
    .run(req.session.user.id, String(category), String(item), q, a, status, share);

  await sendDiscordLog({
    title: `🔥 Nuova Operazione #${info.lastInsertRowid}`,
    color: status === 'ok' ? 0xf97316 : 0xfbbf24,
    channel: 'ops',
    fields: [
      { name: 'Operatore', value: `<@${req.session.user.id}> (${req.session.user.name})`, inline: true },
      { name: 'Stato', value: status === 'ok' ? '✅ Approvata' : '⏳ In attesa', inline: true },
      { name: 'Categoria', value: String(category), inline: true },
      { name: 'Articolo', value: `${item} (x${q})`, inline: true },
      { name: 'Importo', value: money(a), inline: true },
      { name: 'Quota membro', value: money(share), inline: true }
    ]
  });
  res.redirect('/registro');
});

// 4. REGISTRO ESITI CON FILTRI INTERATTIVI DI STATO + RICERCA
app.get('/registro', auth, (req, res) => {
  const rows = db.prepare(`
    SELECT a.*, m.username FROM activities a
    LEFT JOIN members m ON a.discord_id = m.discord_id
    ORDER BY a.id DESC LIMIT 100
  `).all();
  const st = { pending: ['In attesa', 'status-pending'], ok: ['Approvata', 'status-ok'], no: ['Rifiutata', 'status-no'] };

  const body = `
    <div class="panel">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:16px">
        <div class="filter-pills" style="margin-bottom:0">
          <button type="button" class="pill active" onclick="setStatusFilter('all', this)">Tutte</button>
          <button type="button" class="pill" onclick="setStatusFilter('ok', this)">✅ Approvate</button>
          <button type="button" class="pill" onclick="setStatusFilter('pending', this)">⏳ In Attesa</button>
          <button type="button" class="pill" onclick="setStatusFilter('no', this)">❌ Rifiutate</button>
        </div>
        <input type="text" id="searchReg" style="max-width:320px;margin-top:0" placeholder="🔍 Cerca operatore o articolo..." oninput="filterReg()">
      </div>

      <div class="scroll"><table id="regTable">
        <thead><tr><th>#</th><th>Data</th><th>Operatore</th><th>Categoria</th><th>Articolo</th><th>Qtà</th><th>Importo</th><th>Stato</th>${req.isCapo ? '<th>Azioni</th>' : ''}</tr></thead>
        <tbody>
          ${rows.length ? rows.map(a => `<tr data-status="${esc(a.status)}">
            <td style="color:var(--muted)">#${a.id}</td>
            <td>${esc(day(a.created_at))}</td>
            <td><strong>${esc(a.username || a.discord_id)}</strong></td>
            <td>${esc(a.category)}</td>
            <td>${esc(a.item)}</td>
            <td>${esc(a.qty)}</td>
            <td style="color:#fdba74;font-weight:700">${money(a.amount)}</td>
            <td class="${(st[a.status] || [])[1] || ''}">${(st[a.status] || [a.status])[0]}</td>
            ${req.isCapo ? `<td>
              ${a.status === 'pending' ? `
                <form method="POST" action="/activity/${a.id}/ok" style="display:inline"><button class="btn-sm btn-ok" title="Approva">✓</button></form>
                <form method="POST" action="/activity/${a.id}/no" style="display:inline"><button class="btn-sm btn-no" title="Rifiuta">✕</button></form>
              ` : '<span style="color:var(--muted)">—</span>'}
            </td>` : ''}
          </tr>`).join('') : '<tr><td colspan="9" style="color:var(--muted)">Nessuna operazione registrata.</td></tr>'}
        </tbody>
      </table></div>
    </div>
    <script>
      let statusFilter = 'all';
      function setStatusFilter(st, btn) {
        statusFilter = st;
        document.querySelectorAll('.filter-pills .pill').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        filterReg();
      }
      function filterReg() {
        const q = document.getElementById('searchReg').value.toLowerCase();
        document.querySelectorAll('#regTable tbody tr').forEach(tr => {
          const matchText = tr.textContent.toLowerCase().includes(q);
          const matchStatus = statusFilter === 'all' || tr.getAttribute('data-status') === statusFilter;
          tr.style.display = (matchText && matchStatus) ? '' : 'none';
        });
      }
    </script>
  `;
  res.send(layout({ user: req.session.user, isCapo: req.isCapo, active: 'registro', section: 'AUDIT LEDGER PUBBLICO', title: 'Registro Esiti Operazioni', body }));
});

app.post('/activity/:id/:status', auth, async (req, res) => {
  if (!req.isCapo) return res.status(403).send('Non autorizzato');
  const { id, status } = req.params;
  if (['ok', 'no'].includes(status)) {
    const act = db.prepare('SELECT * FROM activities WHERE id=?').get(Number(id));
    db.prepare('UPDATE activities SET status=? WHERE id=?').run(status, Number(id));
    if (act) {
      await sendDiscordLog({
        title: status === 'ok' ? `✅ Operazione #${act.id} Approvata` : `❌ Operazione #${act.id} Rifiutata`,
        color: status === 'ok' ? 0x10b981 : 0xef4444,
        channel: 'ops',
        fields: [
          { name: 'Membro', value: `<@${act.discord_id}>`, inline: true },
          { name: 'Verificato da', value: `<@${req.session.user.id}>`, inline: true },
          { name: 'Dettaglio', value: `${act.item} (x${act.qty}) — **${money(act.amount)}**` }
        ]
      });
    }
  }
  res.redirect('/registro');
});

// 5. GESTIONE MEMBRI (DISPOSIZIONE A CARD INTERATTIVE)
app.get('/membri', auth, (req, res) => {
  if (!req.isCapo) return res.redirect('/dashboard');
  const mem = db.prepare('SELECT * FROM members ORDER BY grade DESC, username').all();
  const body = `
    <div class="grid-3">
      ${mem.map(m => `
        <div class="kpi gold">
          <div class="glint"></div>
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:10px">
            <div class="avatar-circle" style="width:40px;height:40px;font-size:15px">${esc(String(m.username || 'U').slice(0, 2).toUpperCase())}</div>
            <div>
              <div style="font-weight:800;font-size:15px">${esc(m.username)}</div>
              <span class="badge-role">${esc(getGrade(m.grade))}</span>
            </div>
          </div>
          <div style="font-size:11.5px;color:var(--muted);font-family:monospace">ID: ${esc(m.discord_id)}</div>
          <div style="font-size:11.5px;color:var(--muted);margin-top:3px">Ingresso: ${esc(day(m.joined_at))}</div>
        </div>
      `).join('')}
    </div>
  `;
  res.send(layout({ user: req.session.user, isCapo: req.isCapo, active: 'membri', section: 'DIREZIONE & FINANZE', title: 'Gestione Membri', body }));
});

// 6. GESTIONE COMPENSI / STIPENDI
app.get('/stipendi', auth, (req, res) => {
  if (!req.isCapo) return res.redirect('/dashboard');
  const rows = db.prepare(`
    SELECT m.discord_id, m.username, m.grade,
      COALESCE((SELECT SUM(COALESCE(member_share, amount)) FROM activities a WHERE a.discord_id=m.discord_id AND a.status='ok'), 0) AS maturato,
      COALESCE((SELECT SUM(amount) FROM payouts p WHERE p.discord_id=m.discord_id), 0) AS saldato
    FROM members m ORDER BY maturato DESC
  `).all();

  const totMaturato = rows.reduce((s, r) => s + r.maturato, 0);
  const totSaldato = rows.reduce((s, r) => s + r.saldato, 0);
  const totAttesa = Math.max(0, totMaturato - totSaldato);

  const body = `
    <div class="grid-3" style="margin-bottom:20px">
      <div class="kpi gold">
        <div class="glint"></div>
        <div class="kpi-label">💰 TOTALE MATURATO</div>
        <div class="kpi-val" style="color:#fbbf24" data-count="${totMaturato}" data-currency="1">${money(totMaturato)}</div>
        <div class="kpi-sub">Volume attività approvate</div>
      </div>
      <div class="kpi red">
        <div class="glint"></div>
        <div class="kpi-label">⏳ IN ATTESA DI LIQUIDAZIONE</div>
        <div class="kpi-val" style="color:#fb923c" data-count="${totAttesa}" data-currency="1">${money(totAttesa)}</div>
        <div class="kpi-sub">Compensi ancora da saldare</div>
      </div>
      <div class="kpi green">
        <div class="glint"></div>
        <div class="kpi-label">💳 GIÀ SALDATI</div>
        <div class="kpi-val" style="color:#34d399" data-count="${totSaldato}" data-currency="1">${money(totSaldato)}</div>
        <div class="kpi-sub">Importi regolarmente erogati</div>
      </div>
    </div>

    <div class="panel">
      <h3 style="margin-top:0;color:#fed7aa">RIEPILOGO COMPENSI MEMBRI</h3>
      <div class="scroll"><table>
        <thead><tr><th>Membro</th><th>Ruolo</th><th>Maturato</th><th>Saldato</th><th>Da Liquidare</th><th>Azione</th></tr></thead>
        <tbody>
          ${rows.map(r => {
            const diff = Math.max(0, r.maturato - r.saldato);
            return `<tr>
              <td><strong>${esc(r.username)}</strong></td>
              <td><span class="badge-role">${esc(getGrade(r.grade))}</span></td>
              <td>${money(r.maturato)}</td>
              <td style="color:#34d399">${money(r.saldato)}</td>
              <td style="color:${diff > 0 ? '#fb923c' : 'var(--muted)'};font-weight:700">${money(diff)}</td>
              <td>
                ${diff > 0 ? `<form method="POST" action="/stipendi/salda" style="display:inline">
                  <input type="hidden" name="discord_id" value="${esc(r.discord_id)}">
                  <input type="hidden" name="amount" value="${diff}">
                  <button class="btn-sm btn-ok">Salda Tutto</button>
                </form>` : '<span style="color:var(--muted)">In pari</span>'}
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table></div>
    </div>
  `;
  res.send(layout({ user: req.session.user, isCapo: req.isCapo, active: 'stipendi', section: 'DIREZIONE FINANZIARIA', title: 'Gestione Compensi', body }));
});

app.post('/stipendi/salda', auth, async (req, res) => {
  if (!req.isCapo) return res.status(403).send('Non autorizzato');
  const { discord_id, amount } = req.body;
  const val = Math.max(1, parseInt(amount, 10) || 0);
  if (discord_id && val > 0) {
    db.prepare('INSERT INTO payouts(discord_id, amount, paid_by) VALUES(?, ?, ?)').run(String(discord_id), val, req.session.user.id);
    await sendDiscordLog({
      title: '💳 Compenso Liquidato',
      color: 0xf97316,
      channel: 'vault',
      fields: [
        { name: 'Beneficiario', value: `<@${discord_id}>`, inline: true },
        { name: 'Importo Saldato', value: money(val), inline: true },
        { name: 'Erogato da', value: `<@${req.session.user.id}>`, inline: true }
      ]
    });
  }
  res.redirect('/stipendi');
});

// 7. AMMINISTRAZIONE & CASSA (DISPOSIZIONE AFFIANCATA)
app.get('/caveau', auth, (req, res) => {
  if (!req.isCapo) return res.redirect('/dashboard');
  const okSum = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM activities WHERE status='ok'").get().s;
  const vaultIn = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM vault_logs WHERE kind='deposit'").get().s;
  const vaultOut = db.prepare("SELECT COALESCE(SUM(amount),0) s FROM vault_logs WHERE kind='withdraw'").get().s;
  const cassa = okSum + vaultIn - vaultOut;
  const logs = db.prepare('SELECT v.*, m.username FROM vault_logs v LEFT JOIN members m ON v.discord_id=m.discord_id ORDER BY v.id DESC LIMIT 30').all();

  const body = `
    <div class="bento-main">
      <div>
        <div class="kpi gold" style="margin-bottom:20px">
          <div class="glint"></div>
          <div class="kpi-label">🏛️ CASSAFORTE UFFICIALE · FONDO DISPONIBILE</div>
          <div class="kpi-val" style="color:#fbbf24;font-size:40px" data-count="${cassa}" data-currency="1">${money(cassa)}</div>
          <div class="kpi-sub">Saldo verificato in tempo reale</div>
        </div>

        <div class="panel" style="margin-bottom:0">
          <h3 style="margin-top:0;color:#fed7aa">REGISTRA MOVIMENTO CASSA</h3>
          <form method="POST" action="/caveau" style="display:grid;gap:14px">
            <div>
              <label style="font-size:11px;font-weight:700;color:var(--orange-bright);letter-spacing:1px">TIPO MOVIMENTO</label>
              <select name="kind">
                <option value="deposit">↑ Deposito in Cassa</option>
                <option value="withdraw">↓ Prelievo da Cassa</option>
              </select>
            </div>
            <div>
              <label style="font-size:11px;font-weight:700;color:var(--orange-bright);letter-spacing:1px">IMPORTO (€)</label>
              <input type="number" name="amount" min="1" required placeholder="0">
            </div>
            <div>
              <label style="font-size:11px;font-weight:700;color:var(--orange-bright);letter-spacing:1px">CAUSALE</label>
              <input type="text" name="reason" placeholder="Causale operazione">
            </div>
            <button type="submit" class="btn-primary" style="justify-content:center;padding:12px">Conferma Movimento</button>
          </form>
        </div>
      </div>

      <div class="panel" style="margin-bottom:0">
        <h3 style="margin-top:0;color:#fed7aa">STORICO MOVIMENTI CASSA</h3>
        <div class="scroll"><table>
          <thead><tr><th>Data</th><th>Operatore</th><th>Tipo</th><th>Importo</th><th>Causale</th></tr></thead>
          <tbody>
            ${logs.length ? logs.map(l => `<tr>
              <td>${esc(day(l.created_at))}</td>
              <td>${esc(l.username || l.discord_id)}</td>
              <td class="${l.kind === 'deposit' ? 'status-ok' : 'status-no'}">${l.kind === 'deposit' ? 'Deposito' : 'Prelievo'}</td>
              <td style="font-weight:700;color:#fdba74">${money(l.amount)}</td>
              <td>${esc(l.reason || '—')}</td>
            </tr>`).join('') : '<tr><td colspan="5" style="color:var(--muted)">Nessun movimento registrato.</td></tr>'}
          </tbody>
        </table></div>
      </div>
    </div>
  `;
  res.send(layout({ user: req.session.user, isCapo: req.isCapo, active: 'caveau', section: 'ACCESSO RISERVATO', title: 'Amministrazione & Cassa', body }));
});

app.post('/caveau', auth, async (req, res) => {
  if (!req.isCapo) return res.status(403).send('Non autorizzato');
  const { kind, amount, reason } = req.body;
  const val = Math.max(1, parseInt(amount, 10) || 0);
  if (['deposit', 'withdraw'].includes(kind) && val > 0) {
    db.prepare('INSERT INTO vault_logs(discord_id, kind, amount, reason) VALUES(?, ?, ?, ?)')
      .run(req.session.user.id, kind, val, String(reason || ''));
    await sendDiscordLog({
      title: kind === 'deposit' ? '📈 Deposito in Cassa' : '📉 Prelievo da Cassa',
      color: kind === 'deposit' ? 0x10b981 : 0xef4444,
      channel: 'vault',
      fields: [
        { name: 'Responsabile', value: `<@${req.session.user.id}>`, inline: true },
        { name: 'Importo', value: money(val), inline: true },
        { name: 'Causale', value: String(reason || 'Nessuna causale') }
      ]
    });
  }
  res.redirect('/caveau');
});

app.listen(process.env.PORT || 3000, () => console.log('Dashboard Interattiva Arancione attiva su ' + (BASE_URL || 'http://localhost:3000')));