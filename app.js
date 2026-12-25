'use strict';

/* ---------- state ---------- */

const KEY = 'wealth.v1';
const GROUPS = {
  cash:        { label: 'Cash',             color: 'var(--s-cash)' },
  investments: { label: 'Investments',      color: 'var(--s-inv)' },
  cpf:         { label: 'CPF',              color: 'var(--s-cpf)' },
  other:       { label: 'Property & other', color: 'var(--s-other)' },
};
const BUDGET_COLORS = ['var(--s-cash)', 'var(--s-inv)', 'var(--s-cpf)', 'var(--s-other)'];
const PRIORITIES = ['Highest', 'Higher', 'Middle', 'Lowest'];

let S = null;
const ui = { tab: 'home', page: null, range: 'all', span: {}, open: {}, stack: [] };

function blank() {
  return {
    version: 1, updated: today(),
    profile: { name: '', birthYear: new Date().getFullYear() - 30, usdSgd: 1.3 },
    accounts: [], liabilities: [], insurance: [], income: [], goals: [], snapshots: [],
    budget: { takeHome: 0, note: '', buckets: [] },
    forecast: { includeCpf: false, monthlyInvest: 500, monthlySave: 500, investReturn: 7, saveRate: 0.5,
      cpfMonthly: 0, cpfRate: 3.5, target: 1000000, retireAge: 60, spend: 4000, inflation: 2.5, realTerms: false },
    cpf: { ...CPF_DEFAULTS },
    notes: '', prefs: {},
  };
}

// CPF rules for members under 55 (cpf.gov.sg, Q4 2026). Caps change yearly — editable on the Growth page.
const CPF_DEFAULTS = {
  salary: 0, startMonth: '', owCeiling: 8000, bhs: 79000, frs: 220400,
  oaRate: 2.5, saRate: 4, maRate: 4, extraRate: 1, extraCap: 60000, extraOaCap: 20000,
};
// CIMB FastSaver base tiers (Oct 2026), excluding fresh-funds promotions.
const CIMB_TIERS = '25000 @ 0.5\n25000 @ 1.08\n25000 @ 1.58\nrest @ 0.5';

// One-time defaults for data saved before per-account rates existed.
function migrate(d) {
  // The Platinum look is designed dark; anyone who prefers light can switch in Settings.
  if (!d.prefs.platinum) { d.prefs.theme = 'dark'; d.prefs.platinum = true; }
  if (d.prefs.ratesV2) return;
  for (const a of d.accounts) {
    if (a.rate != null || a.tiers) continue;
    const n = `${a.institution || ''} ${a.name}`.toLowerCase();
    if (/posb/.test(n)) a.rate = 0.05;
    else if (/cimb/.test(n)) a.tiers = CIMB_TIERS;
  }
  d.prefs.ratesV2 = true;
}

function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('Could not save on this device'); }
  queueBackup();
}
function touch() { S.updated = today(); save(); }

/* ---------- helpers ---------- */

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9);
const sum = (arr, f = x => x) => arr.reduce((a, x) => a + (+f(x) || 0), 0);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function today() { return new Date().toLocaleDateString('en-CA'); }
function parseDate(s) { return new Date(s + 'T00:00:00'); }
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtDate(s, short) {
  if (!s) return '';
  const d = parseDate(s);
  return short ? `${MONTHS[d.getMonth()]} ${d.getFullYear()}` : `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
function monthsBetween(a, b) { return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()); }

const nf0 = new Intl.NumberFormat('en-SG', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function moneyText(n, dp = 0) {
  const v = +n || 0;
  return `${v < 0 ? '−' : ''}S$${(dp ? nf2 : nf0).format(Math.abs(v))}`;
}
function money(n, dp = 0) { return `<span class="amt num">${moneyText(n, dp)}</span>`; }
function compact(n) {
  const a = Math.abs(n), s = n < 0 ? '−' : '';
  if (a >= 1e6) return `${s}${+(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `${s}${Math.round(a / 1e3)}k`;
  return `${s}${Math.round(a)}`;
}
function pct(n, dp = 1) { return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n * 100).toFixed(dp)}%`; }
function signed(n) {
  const cls = n > 0 ? 'pos' : n < 0 ? 'neg' : '';
  return `<span class="${cls}">${n > 0 ? '+' : ''}${money(n)}</span>`;
}

const fxRate = cur => cur === 'USD' ? (+S.profile.usdSgd || 1) : 1;
const valSgd = a => (+a.value || 0) * fxRate(a.currency);
const capSgd = a => (+a.capital || 0) * fxRate(a.currency);
const ageNow = () => new Date().getFullYear() - (+S.profile.birthYear || 1996);

function totals() {
  const g = { cash: 0, investments: 0, cpf: 0, other: 0 };
  for (const a of S.accounts) g[a.group in g ? a.group : 'other'] += valSgd(a);
  const assets = g.cash + g.investments + g.cpf + g.other;
  const liab = sum(S.liabilities, l => l.value);
  const invested = S.accounts.filter(a => a.group === 'investments' && +a.capital > 0);
  const capital = sum(invested, capSgd), invValue = sum(invested, valSgd);
  return { ...g, assets, liab, nw: assets - liab, liquid: g.cash + g.investments, capital, invValue };
}
/* ---------- interest & growth engine ---------- */

function parseTiers(text) {
  return String(text || '').split('\n').map(l => l.match(/^\s*(rest|[\d,.]+)\s*@\s*([\d.]+)/i)).filter(Boolean)
    .map(m => ({ size: /rest/i.test(m[1]) ? Infinity : parseFloat(m[1].replace(/,/g, '')), rate: parseFloat(m[2]) }));
}
// Annual interest on a cash balance, honouring tiered bands if set.
function annualInterest(a, bal) {
  const tiers = parseTiers(a.tiers);
  if (!tiers.length) return bal * (+a.rate || 0) / 100;
  let left = bal, out = 0;
  for (const t of tiers) { const part = Math.min(left, t.size); out += part * t.rate / 100; left -= part; if (left <= 0) break; }
  return out;
}
function cpfKind(a) {
  if (a.group !== 'cpf') return null;
  if (a.cpfKind) return a.cpfKind;
  const n = ` ${a.name} `.toLowerCase();
  if (/ordinary|\boa\b/.test(n)) return 'oa';
  if (/medi|\bma\b/.test(n)) return 'ma';
  return 'sa';
}
function rateLabel(a) {
  if (a.group === 'cpf') { const k = cpfKind(a); return `${S.cpf[k + 'Rate']}% + extra`; }
  if (a.group === 'investments') return `${a.rate ?? S.forecast.investReturn}% exp.`;
  const v = valSgd(a);
  if (parseTiers(a.tiers).length) return `Tiered, ${(v ? annualInterest(a, v) / v * 100 : parseTiers(a.tiers)[0].rate).toFixed(2)}%`;
  return +a.rate ? `${a.rate}% p.a.` : '';
}
// CPF allocation of total contributions by age (OA, SA, MA), 2026 tables.
const cpfShare = age => age <= 35 ? [.6217, .1621, .2162] : age <= 45 ? [.5677, .1891, .2432] : age <= 50 ? [.5136, .2162, .2702] : [.4055, .3108, .2837];

// Month-by-month projection of the selected account groups.
// Cash: monthly interest (tiered); investments: expected return; CPF: monthly accrual
// credited each January, extra interest, salary contributions, MA→SA→OA overflow.
function simulate(months, { groups = ['cash', 'cpf'], stopAge = 999 } = {}) {
  const c = S.cpf, a0 = ageNow(), start = new Date(); start.setDate(1);
  const accts = S.accounts.filter(a => groups.includes(a.group in GROUPS ? a.group : 'other'));
  const bal = {}, dep = {}, int = {}, pend = {};
  accts.forEach(a => { bal[a.id] = valSgd(a); dep[a.id] = 0; int[a.id] = 0; pend[a.id] = 0; });
  const cid = {};
  accts.forEach(a => { const k = cpfKind(a); if (k && !cid[k]) cid[k] = a.id; });
  const any = cid.oa || cid.sa || cid.ma;
  const into = (k, amt, kind = 'dep') => { const id = cid[k] || cid.sa || cid.oa || cid.ma; if (!id) return; bal[id] += amt; (kind === 'dep' ? dep : int)[id] += amt; };
  const work = c.startMonth ? parseDate(c.startMonth + '-01') : null;
  const total = () => accts.reduce((s, a) => s + bal[a.id] + pend[a.id], 0);
  const series = [{ x: +start, y: total() }];
  for (let m = 1; m <= months; m++) {
    const d = new Date(start); d.setMonth(start.getMonth() + m);
    const age = a0 + m / 12;
    for (const a of accts) {
      if (a.group === 'cpf') continue;
      const i = a.group === 'investments' ? bal[a.id] * (+(a.rate ?? S.forecast.investReturn) || 0) / 1200 : annualInterest(a, bal[a.id]) / 12;
      bal[a.id] += i; int[a.id] += i;
      const p = +a.monthly || 0; bal[a.id] += p; dep[a.id] += p;
    }
    if (any) {
      const g = k => cid[k] ? bal[cid[k]] : 0;
      const oa = g('oa'), sa = g('sa'), ma = g('ma');
      if (cid.oa) pend[cid.oa] += oa * c.oaRate / 1200;
      if (cid.sa) pend[cid.sa] += sa * c.saRate / 1200;
      if (cid.ma) pend[cid.ma] += ma * c.maRate / 1200;
      let room = c.extraCap;
      const eOa = Math.min(oa, c.extraOaCap, room); room -= eOa;
      const eSa = Math.min(sa, room); room -= eSa;
      const eMa = Math.min(ma, room);
      const x = c.extraRate / 1200;
      pend[cid.sa || cid.oa] += eOa * x;   // OA's extra interest goes to SA
      if (cid.sa) pend[cid.sa] += eSa * x;
      if (cid.ma) pend[cid.ma] += eMa * x;
      if (d.getMonth() === 0 || m === months) {   // credited at the start of each year
        for (const k of ['oa', 'sa', 'ma']) if (cid[k]) { into(k, pend[cid[k]], 'int'); pend[cid[k]] = 0; }
      }
      if (+c.salary > 0 && work && d >= work && age < stopAge) {
        const amt = 0.37 * Math.min(+c.salary, +c.owCeiling || Infinity);
        const [so, ss, sm] = cpfShare(age);
        into('oa', amt * so); into('sa', amt * ss); into('ma', amt * sm);
      }
      if (cid.ma && bal[cid.ma] > c.bhs) { const over = bal[cid.ma] - c.bhs; bal[cid.ma] -= over; dep[cid.ma] -= over; into(g('sa') < c.frs ? 'sa' : 'oa', over); }
      if (cid.sa && cid.oa && bal[cid.sa] > c.frs) { const over = bal[cid.sa] - c.frs; bal[cid.sa] -= over; dep[cid.sa] -= over; into('oa', over); }
    }
    series.push({ x: +d, y: total(), m });
  }
  return { series, accts, bal, dep, int };
}

const snapNw = s => (+s.cash || 0) + (+s.investments || 0) + (+s.cpf || 0) + (+s.other || 0) - (+s.liabilities || 0);
const snapsAsc = () => [...S.snapshots].sort((a, b) => a.date.localeCompare(b.date));

/* ---------- icons ---------- */

const ICON = {
  eye: '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7c1.8 0 3.4-.5 4.7-1.3M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  chev: '<svg class="chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
};
const header = (title, sub, right = '') => `
  <div class="top"><div><h1 data-swap="title">${title}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>${right}</div>`;
const hideBtn = () => `<button class="icon-btn" data-act="toggleHide" aria-label="${S.prefs?.hide ? 'Show' : 'Hide'} amounts">${S.prefs?.hide ? ICON.eyeOff : ICON.eye}</button>`;
const backBtn = (right = '') => `<div class="nav"><button class="back" data-act="back">${ICON.back}Back</button>${right}</div>`;
// A fold-away section that stays open while you edit inside it.
const fold = (id, title, body) => `<details data-fold="${id}" ${ui.open[id] ? 'open' : ''}><summary><span>${title}</span>${ICON.chev}</summary>${body}</details>`;

/* ---------- charts ---------- */

const CH = {};
function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
function lineChart(id, pts, o = {}) {
  if (pts.length < 2) return `<div class="empty small">Add more snapshots to see a trend</div>`;
  const W = 340, H = o.h || 170, pt = 6, pb = 20;
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = Math.min(0, ...ys), y1 = Math.max(...ys, o.ref || 0);
  if (y1 === y0) y1 = y0 + 1;
  const step = niceStep((y1 - y0) / 3);
  y1 = Math.ceil(y1 / step) * step; y0 = Math.floor(y0 / step) * step;
  const X = x => (x - x0) / (x1 - x0 || 1) * W;
  const Y = y => pt + (1 - (y - y0) / (y1 - y0)) * (H - pt - pb);
  let grid = '';
  for (let v = y0; v <= y1 + step / 2; v += step) {
    grid += `<line x1="0" x2="${W}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)" stroke-width="1"/>`;
    if (v || y0 < 0) grid += `<text class="axis-text amt" x="0" y="${Y(v) - 4}">${compact(v)}</text>`;
  }
  const P = pts.map(p => ({ ...p, px: X(p.x), py: Y(p.y) }));
  const d = P.map((p, i) => `${i ? 'L' : 'M'}${p.px.toFixed(1)},${p.py.toFixed(1)}`).join('');
  const area = `${d}L${W},${Y(Math.max(y0, 0))}L0,${Y(Math.max(y0, 0))}Z`;
  const ref = o.ref ? `<line x1="0" x2="${W}" y1="${Y(o.ref)}" y2="${Y(o.ref)}" stroke="var(--text-3)" stroke-width="1" stroke-dasharray="4 4"/>
    <text class="axis-text" x="${W}" y="${Y(o.ref) - 5}" text-anchor="end">${o.refLabel || ''}</text>` : '';
  const xl = o.xl || (p => String(new Date(p.x).getFullYear()));
  const ticks = (o.xticks || [P[0], P[P.length - 1]]).map((p, i, arr) => {
    const q = P.find(z => z.x === p.x) || p;
    const anchor = i === 0 ? 'start' : i === arr.length - 1 ? 'end' : 'middle';
    return `<text class="axis-text" x="${q.px ?? X(p.x)}" y="${H - 4}" text-anchor="${anchor}">${xl(p)}</text>`;
  }).join('');
  const last = P[P.length - 1];
  CH[id] = { pts: P, W, tip: o.tip, at: o.at || (() => '') };
  return `<div class="chart" data-ch="${id}"><div class="tip"></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.label || 'Chart')}">
      <defs><linearGradient id="fill-${id}" x2="0" y2="1"><stop stop-color="var(--chart-line)" stop-opacity=".24"/><stop offset=".3" stop-color="var(--chart-line)" stop-opacity=".14"/><stop offset=".65" stop-color="var(--chart-line)" stop-opacity=".045"/><stop offset="1" stop-color="var(--chart-line)" stop-opacity="0"/></linearGradient></defs>
      ${grid}${ref}
      <path d="${area}" fill="url(#fill-${id})"/>
      <path d="${d}" fill="none" stroke="var(--chart-line)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${last.px}" cy="${last.py}" r="4.5" fill="var(--chart-line)" stroke="var(--bg)" stroke-width="2"/>
      <rect class="sel" x="0" y="${pt}" width="0" height="${H - pt - pb}"/>
      <path class="seg" d="" fill="none" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      <line class="hl" x1="0" x2="0" y1="${pt}" y2="${H - pb}"/><line class="hl hl2" x1="0" x2="0" y1="${pt}" y2="${H - pb}"/>
      <circle class="hd" r="4.5" cx="-20" cy="-20" fill="var(--chart-line)" stroke="var(--bg)" stroke-width="2"/>
      <circle class="hd hd2" r="4.5" cx="-20" cy="-20" fill="var(--chart-line)" stroke="var(--bg)" stroke-width="2"/>
      ${ticks}
    </svg></div>`;
}
// One finger / hover: value at a point. Two fingers (or mouse drag): change between two points.
function bindCharts() {
  document.querySelectorAll('.chart[data-ch]').forEach(el => {
    const c = CH[el.dataset.ch]; if (!c) return;
    const svg = $('svg', el), tip = $('.tip', el);
    const [hl, hl2] = svg.querySelectorAll('.hl'), [hd, hd2] = svg.querySelectorAll('.hd');
    const sel = $('.sel', svg), seg = $('.seg', svg);
    const idx = clientX => {
      const r = svg.getBoundingClientRect(), vx = (clientX - r.left) / r.width * c.W;
      let bi = 0;
      c.pts.forEach((p, i) => { if (Math.abs(p.px - vx) < Math.abs(c.pts[bi].px - vx)) bi = i; });
      return bi;
    };
    const mark = (line, dot, p) => {
      line.setAttribute('x1', p.px); line.setAttribute('x2', p.px);
      dot.setAttribute('cx', p.px); dot.setAttribute('cy', p.py);
    };
    const place = px => { const w = svg.getBoundingClientRect().width; tip.style.left = clamp(px / c.W * w, 80, w - 80) + 'px'; };
    const point = i => {
      const p = c.pts[i];
      el.classList.remove('ranging', 'up', 'down'); el.classList.add('active');
      tip.className = 'tip'; mark(hl, hd, p); tip.innerHTML = c.tip(p); place(p.px);
    };
    const range = (i, j) => {
      if (i > j) [i, j] = [j, i];
      if (i === j) return point(i);
      const p = c.pts[i], q = c.pts[j], diff = q.y - p.y, up = diff >= 0;
      const rel = p.y ? diff / Math.abs(p.y) : null;
      el.classList.add('active', 'ranging'); el.classList.toggle('up', up); el.classList.toggle('down', !up);
      mark(hl, hd, p); mark(hl2, hd2, q);
      sel.setAttribute('x', p.px); sel.setAttribute('width', q.px - p.px);
      seg.setAttribute('d', c.pts.slice(i, j + 1).map((z, k) => `${k ? 'L' : 'M'}${z.px},${z.py}`).join(''));
      tip.className = `tip range ${up ? 'up' : 'down'}`;
      tip.innerHTML = `${up ? '▲' : '▼'} <span class="amt">${up ? '+' : '−'}${moneyText(Math.abs(diff))}</span>${rel !== null ? ` · ${pct(rel)}` : ''}
        <div class="sub">${esc(c.at(p))} → ${esc(c.at(q))}</div>`;
      place((p.px + q.px) / 2);
    };
    let pinned = false;
    const clear = () => { pinned = false; el.classList.remove('active', 'ranging', 'up', 'down'); };
    el._clear = clear;

    // touch: preventDefault on two fingers so the page doesn't pinch-zoom
    const onTouch = e => {
      const t = e.touches;
      if (t.length >= 2) { e.preventDefault(); pinned = true; range(idx(t[0].clientX), idx(t[1].clientX)); }
      else if (t.length === 1 && !pinned) point(idx(t[0].clientX));
    };
    el.addEventListener('touchstart', e => { if (e.touches.length === 1) pinned = false; onTouch(e); }, { passive: false });
    el.addEventListener('touchmove', onTouch, { passive: false });
    el.addEventListener('touchend', e => { if (!e.touches.length && !pinned) setTimeout(clear, 1500); });
    el.addEventListener('gesturestart', e => e.preventDefault());

    // mouse: hover shows a point, drag selects a range
    let from = null;
    el.addEventListener('mousedown', e => { from = idx(e.clientX); point(from); e.preventDefault(); });
    el.addEventListener('mousemove', e => { if (from !== null) range(from, idx(e.clientX)); else if (!pinned) point(idx(e.clientX)); });
    const endDrag = () => { if (from !== null) { pinned = el.classList.contains('ranging'); from = null; } };
    el.addEventListener('mouseup', endDrag);
    el.addEventListener('mouseleave', () => { endDrag(); if (!pinned) clear(); });
  });
}
// A tap outside a chart dismisses any pinned range.
document.addEventListener('pointerdown', e => {
  document.querySelectorAll('.chart.active').forEach(el => { if (!el.contains(e.target)) el._clear?.(); });
}, true);
function stackBar(parts) {
  const total = sum(parts, p => Math.max(0, p.v)) || 1;
  return `<div class="stack">${parts.filter(p => p.v > 0).map(p =>
    `<span style="width:${p.v / total * 100}%;background:${p.c}" title="${esc(p.l)}"></span>`).join('')}</div>`;
}

/* ---------- pages ---------- */

const CARDS = ['cash', 'cpf', 'investments', 'other', 'debt'];
const cardLabel = k => k === 'debt' ? 'Owed' : GROUPS[k].label;
const cardValue = (k, t) => k === 'debt' ? t.liab : t[k];

function greeting() {
  const h = new Date().getHours(), name = String(S.profile.name || '').trim().split(/\s+/)[0];
  return `Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}${name ? `, ${esc(name)}` : ''}`;
}
function metalCard(t) {
  const first = snapsAsc()[0], name = String(S.profile.name || '').trim(), text = moneyText(t.nw);
  return `<div class="metal" data-act="page" data-id="networth" data-morph="networth" role="button" tabindex="0" aria-label="Net worth, see details"><div class="in">
    <span>Net worth</span>
    <span class="big amt ${text.length > 10 ? 'long' : ''}" data-num="nw">${text}</span>
    <span class="foot">${name ? `<span>${esc(name)}</span>` : '<span data-act="page" data-id="settings">Add your name</span>'}<span>${first ? `Since ${first.date.slice(0, 4)}` : ''}</span></span>
  </div></div>`;
}

function pageHome() {
  const t = totals(), snaps = snapsAsc();
  if (!S.accounts.length && !S.snapshots.length) {
    return header('Welcome', 'Your figures are kept on this phone. Nothing leaves it unless you turn on online backup, and then it is locked first.') + `
      <div class="btns"><button class="btn primary" data-act="importData">Import backup</button>
        <button class="btn" data-act="addAccount" data-id="cash">Start fresh</button></div>
      <div class="btns" style="margin-top:0"><button class="btn" data-act="cloudJoin">Use a recovery code</button></div>`;
  }
  // compare with the last snapshot that differs, so saving one doesn't leave this at S$0
  const past = [...snaps].reverse().filter(s => s.date < today());
  const prev = past.find(s => Math.abs(t.nw - snapNw(s)) >= 1) || past[0];
  const delta = prev ? t.nw - snapNw(prev) : null;
  const latest = snaps[snaps.length - 1];
  const stale = latest ? monthsBetween(parseDate(latest.date), new Date()) : 0;
  const cards = CARDS.filter(k => k !== 'other' || t.other > 0).filter(k => k !== 'debt' || S.liabilities.length);
  return header(greeting(), '', hideBtn()) + metalCard(t) + `
    <div class="delta">${delta === null ? 'Save a snapshot to start your history'
      : `${delta >= 0 ? 'Up' : 'Down'} <span class="${delta >= 0 ? 'pos' : 'neg'}">${money(Math.abs(delta))}</span> since ${fmtDate(prev.date, true)}`}</div>
    <div class="wallet">${cards.map(k => `<button class="wcard k-${k}" data-act="page" data-id="w-${k}" data-morph="w-${k}">
      <span class="line"><span>${cardLabel(k)}</span>${money(cardValue(k, t))}</span></button>`).join('')}</div>
    ${stale >= 6 ? `<div class="nudge"><span>${stale} months since your last snapshot</span><button class="link" data-act="snapshot">Save one</button></div>` : ''}${cloudNudge()}`;
}

// Recorded history of one figure plus a live "now" point.
function historyPts(get, now) {
  const pts = snapsAsc().map(s => ({ x: +parseDate(s.date), y: get(s), date: s.date }));
  if (pts.length && pts[pts.length - 1].date === today()) Object.assign(pts[pts.length - 1], { y: now, now: true });
  else pts.push({ x: Date.now(), y: now, date: today(), now: true });
  return pts;
}
const histOpts = label => ({
  label, xl: p => p.now ? 'Now' : fmtDate(p.date, true), at: p => p.now ? 'Now' : fmtDate(p.date, true),
  tip: p => `<span class="amt">${moneyText(p.y)}</span> <span class="muted">${p.now ? 'Now' : fmtDate(p.date)}</span>`,
});
const isoOf = x => new Date(x).toLocaleDateString('en-CA');
const futureOpts = label => ({
  label, xl: p => p.m ? fmtDate(isoOf(p.x), true) : 'Now', at: p => p.m ? fmtDate(isoOf(p.x), true) : 'Now',
  tip: p => `<span class="amt">${moneyText(p.y)}</span> <span class="muted">${p.m ? fmtDate(isoOf(p.x), true) : 'Now'}</span>`,
});

function pageNetworth() {
  const t = totals(), first = snapsAsc()[0];
  let pts = historyPts(snapNw, t.nw);
  const cut = { '1y': 1, '3y': 3 }[ui.range];
  if (cut) {
    const from = new Date(); from.setFullYear(from.getFullYear() - cut);
    const keep = pts.filter(p => p.x >= +from);
    pts = keep.length >= 2 ? keep : pts.slice(-2);
  }
  const comp = Object.entries(GROUPS).map(([k, g]) => ({ l: g.label, c: g.color, v: t[k] })).filter(p => p.v > 0);
  const debtOrig = sum(S.liabilities, l => l.original || l.value);
  const expenses = S.budget?.buckets?.find(b => /expense/i.test(b.name))?.amount;
  const fact = (l, m, v) => `<div class="row"><div class="main"><div class="title">${l}</div><div class="meta">${m}</div></div><div class="val">${v}</div></div>`;
  return backBtn(hideBtn()) + metalCard(t) + `
    <div class="card" style="margin-top:26px">
      <div class="split"><span class="seg">${[['1y', '1 year'], ['3y', '3 years'], ['all', 'All']].map(([r, l]) =>
        `<button class="${ui.range === r ? 'on' : ''}" data-act="range" data-id="${r}">${l}</button>`).join('')}</span></div>
      ${lineChart('nw', pts, histOpts('Net worth over time'))}
      ${first ? `<div class="small muted" style="margin-top:12px">${signed(t.nw - snapNw(first))} since ${fmtDate(first.date, true)}. Use two fingers to compare dates.</div>` : ''}
    </div>
    ${comp.length ? `<div class="card"><h3>What you own <span class="aside">${money(t.assets)}</span></h3>
      ${stackBar(comp)}
      <div class="legend">${comp.map(p => `<div class="row"><span class="dot" style="background:${p.c}"></span><div class="main">${p.l}</div><div class="val">${Math.round(p.v / (t.assets || 1) * 100)}%</div></div>`).join('')}</div></div>` : ''}
    <div class="card">
      ${fact('Ready to use', 'Cash and investments', money(t.liquid))}
      ${expenses ? fact('Emergency runway', `At ${money(expenses)} a month`, `${(t.cash / expenses).toFixed(1)} months`) : ''}
      ${t.capital ? fact('Investment return', `${signed(t.invValue - t.capital)} on what you put in`, `<span class="${t.invValue >= t.capital ? 'pos' : 'neg'}">${pct(t.invValue / t.capital - 1)}</span>`) : ''}
      ${debtOrig > 0 ? fact('Debt paid off', `${money(t.liab)} left`, `${Math.round((1 - t.liab / debtOrig) * 100)}%`) : ''}
      <button class="row" data-act="page" data-id="history"><div class="main">Every snapshot</div><div class="val muted">${S.snapshots.length}</div>${ICON.chev}</button>
    </div>
    <div class="btns"><button class="btn primary" data-act="snapshot">Save snapshot</button></div>`;
}

// One wallet card, opened.
function pageCard(k) {
  const t = totals(), debt = k === 'debt', v = cardValue(k, t);
  const list = debt ? S.liabilities : S.accounts.filter(a => (a.group in GROUPS ? a.group : 'other') === k);
  const canGrow = !debt && k !== 'other' && v > 0;
  const span = canGrow ? ui.span[k] || (k === 'investments' ? 'past' : 'next') : 'past';
  const sim = canGrow ? simulate(120, { groups: [k] }) : null;
  const end = sim?.series[120].y, dep = sim ? sum(sim.accts, a => sim.dep[a.id]) : 0;
  let cap = '';
  if (debt) { const o = sum(S.liabilities, l => l.original || l.value); if (o > 0) cap = `${Math.round((1 - v / o) * 100)}% paid off`; }
  else if (k === 'investments' && t.capital) cap = `${pct(t.invValue / t.capital - 1)} on what you put in`;
  else if (sim) cap = `${money(end)} in 10 years${dep > 1 ? '' : ', from interest alone'}`;
  // Debt is charted below zero, so paying it down reads as a gain.
  const chart = span === 'next' ? lineChart('w' + k, sim.series.filter((p, i) => i % 3 === 0), futureOpts(`${cardLabel(k)}, next 10 years`))
    : lineChart('w' + k, historyPts(s => debt ? -(+s.liabilities || 0) : +s[k] || 0, debt ? -v : v), histOpts(`${cardLabel(k)} so far`));
  return backBtn(hideBtn()) + `
    <div class="wcard open k-${k}" data-morph="w-${k}"><span>${cardLabel(k)}</span><div><div class="big" data-num="${k}">${money(v)}</div><div class="cap" data-swap="cap">${cap || '&nbsp;'}</div></div></div>
    <div class="card" ${canGrow ? '' : 'style="margin-top:-14px"'}>
      ${canGrow ? `<span class="seg">${[['past', 'So far'], ['next', 'Next 10 years']].map(([id, l]) => `<button class="${span === id ? 'on' : ''}" data-act="cardSpan" data-id="${k}:${id}">${l}</button>`).join('')}</span>` : ''}
      ${chart}
    </div>
    ${list.map(debt ? debtRow : acctRow).join('') || '<div class="empty">Nothing here yet</div>'}
    <div class="btns"><button class="btn" data-act="${debt ? 'addDebt' : 'addAccount'}" data-id="${k}">${debt ? 'Add a debt' : 'Add an account'}</button></div>`;
}

function acctRow(a) {
  const roi = a.group === 'investments' && +a.capital > 0 ? +a.value / +a.capital - 1 : null;
  const meta = [a.institution && a.institution !== 'CPF' ? esc(a.institution) : '', a.group !== 'investments' ? esc(rateLabel(a)) : '', a.currency === 'USD' ? `<span class="amt">US$${nf2.format(+a.value || 0)}</span>` : '', roi !== null ? `<span class="${roi >= 0 ? 'pos' : 'neg'}">${pct(roi)}</span>` : '', a.note && !+a.value ? 'Needs an update' : '']
    .filter(Boolean).join(', ');
  return `<button class="row" data-act="editAccount" data-id="${a.id}">
    <div class="main"><div class="title">${esc(a.name)}</div>${meta ? `<div class="meta">${meta}</div>` : ''}</div>
    <div class="val">${money(valSgd(a))}</div></button>`;
}
function debtRow(l) {
  const paid = +l.original ? 1 - l.value / l.original : null;
  const meta = [esc(l.institution), l.rate ? `${l.rate}% a year` : '', paid !== null ? `${Math.round(paid * 100)}% paid` : ''].filter(Boolean).join(', ');
  return `<button class="row" data-act="editDebt" data-id="${l.id}"><div class="main"><div class="title">${esc(l.name)}</div>${meta ? `<div class="meta">${meta}</div>` : ''}</div>
    <div class="val">${money(l.value)}${payoffText(l)}</div></button>`;
}

function pageAccounts() {
  const t = totals();
  let html = header('Accounts', 'Tap a balance to update it', hideBtn());
  for (const [k, g] of Object.entries(GROUPS)) {
    const list = S.accounts.filter(a => (a.group in GROUPS ? a.group : 'other') === k);
    if (list.length) html += `<div class="section-title"><span>${g.label}</span><span class="aside">${money(t[k])}</span></div>${list.map(acctRow).join('')}`;
  }
  if (S.liabilities.length) html += `<div class="section-title"><span>Owed</span><span class="aside">${money(t.liab)}</span></div>${S.liabilities.map(debtRow).join('')}`;
  return html + `<div class="btns" style="margin-top:34px"><button class="btn primary" data-act="snapshot">Save snapshot</button></div>
    <div class="btns" style="margin-top:0"><button class="btn" data-act="addAccount" data-id="cash">Add account</button><button class="btn" data-act="addDebt">Add debt</button></div>`;
}

function payoffMonths(l) {
  const P = +l.value, m = +l.monthly, r = (+l.rate || 0) / 1200;
  if (!P || !m) return null;
  if (r === 0) return Math.ceil(P / m);
  if (m <= P * r) return Infinity;
  return Math.ceil(-Math.log(1 - r * P / m) / Math.log(1 + r));
}
function payoffText(l) {
  const n = payoffMonths(l);
  if (n === null) return '';
  if (n === Infinity) return '<div class="meta neg">Payment too low</div>';
  const d = new Date(); d.setMonth(d.getMonth() + n);
  return `<div class="meta">Clear by ${MONTHS[d.getMonth()]} ${d.getFullYear()}</div>`;
}

function goalCurrent(g) {
  const t = totals();
  if (g.link === 'manual' || !g.link) return +g.saved || 0;
  if (g.link === 'networth') return t.nw;
  if (g.link === 'liquid') return t.liquid;
  if (g.link in t) return t[g.link];
  if (g.link.startsWith('acct:')) { const a = S.accounts.find(x => x.id === g.link.slice(5)); return a ? valSgd(a) : 0; }
  return 0;
}
function linkLabel(link) {
  if (!link || link === 'manual') return 'Tracked manually';
  if (link === 'networth') return 'Tracks net worth';
  if (link === 'liquid') return 'Tracks cash + investments';
  if (GROUPS[link]) return `Tracks ${GROUPS[link].label.toLowerCase()}`;
  const a = S.accounts.find(x => x.id === link.slice(5));
  return a ? `Tracks ${a.institution ? a.institution + ' ' : ''}${a.name}` : 'Tracked manually';
}

function goalInfo(g) {
  const nowY = new Date().getFullYear(), cur = goalCurrent(g), p = g.target ? clamp(cur / g.target, 0, 1) : 0;
  const year = (+S.profile.birthYear) + (+g.age);
  const months = Math.max(0, (year - nowY) * 12 + (11 - new Date().getMonth()));
  const left = Math.max(0, g.target - cur);
  // 5+ years out: assume what's already there and new money both grow at the forecast return.
  const r = months >= 60 ? (+S.forecast.investReturn || 0) / 1200 : 0;
  const gap = r ? g.target - cur * Math.pow(1 + r, months) : left;
  const perMonth = r ? gap * r / (Math.pow(1 + r, months) - 1) : gap / months;
  const need = left <= 0 ? 'You have reached this goal' : months <= 0 ? 'The target date has passed'
    : gap <= 0 ? 'On track from growth alone'
    : `Set aside ${money(perMonth)} a month${r ? `, growing at ${S.forecast.investReturn}% a year,` : ''} to get there`;
  return { cur, p, year, need };
}
function pageGoals() {
  const by = PRIORITIES.map(p => S.goals.filter(g => g.priority === p)).flat()
    .concat(S.goals.filter(g => !PRIORITIES.includes(g.priority)));
  return header('Goals', '', hideBtn()) + (by.map(g => {
    const { p, year } = goalInfo(g);
    return `<button class="goal" data-act="viewGoal" data-id="${g.id}">
      <div class="head"><span>${esc(g.name)}</span><span class="${p >= 1 ? 'pos' : ''}">${p >= 1 ? 'Reached' : `${Math.round(p * 100)}%`}</span></div>
      <div class="bar ${p >= 1 ? 'done' : ''}"><span style="width:${p * 100}%"></span></div>
      <div class="foot"><span>${money(g.target)}</span><span>by ${year}</span></div></button>`;
  }).join('') || '<div class="empty">No goals yet</div>') + `<div class="btns"><button class="btn" data-act="addGoal">Add goal</button></div>`;
}
function viewGoal(id) {
  const g = S.goals.find(x => x.id === id); if (!g) return;
  const { cur, p, year, need } = goalInfo(g);
  openSheet(g.name, `<div class="huge">${money(g.target)}</div>
    <div class="bar ${p >= 1 ? 'done' : ''}"><span style="width:${p * 100}%"></span></div>
    <p class="answer mid" style="margin:22px 0 24px">${need}</p>
    <div class="row"><div class="main">So far</div><div class="val">${money(cur)}</div></div>
    <div class="row"><div class="main">By</div><div class="val">${year}, at ${g.age}</div></div>
    <div class="row"><div class="main">Priority</div><div class="val">${esc(g.priority || 'Not set')}</div></div>
    <div class="row"><div class="main">Progress</div><div class="val">${linkLabel(g.link)}</div></div>
    ${g.note ? `<p class="muted">${esc(g.note)}</p>` : ''}
    <div class="btns"><button class="btn primary" data-act="editGoal" data-id="${g.id}">Edit goal</button></div>`);
}

/* forecast */
let cpfPathCache = null;
// CPF balance by month to 85 using the real CPF rules (no withdrawals modelled).
function cpfPath(f) {
  const key = JSON.stringify([S.cpf, f.retireAge, S.accounts.filter(a => a.group === 'cpf'), S.profile.birthYear]);
  if (cpfPathCache?.key !== key) cpfPathCache = { key, ys: simulate((85 - ageNow()) * 12, { groups: ['cpf'], stopAge: f.retireAge }).series.map(p => p.y) };
  return cpfPathCache.ys;
}

function project(f, override = {}) {
  f = { ...f, ...override };
  const t = totals(), a0 = ageNow(), endAge = 85;
  const cp = f.includeCpf ? cpfPath(f) : null;
  let inv = t.investments, sav = t.cash, cpf = cp ? cp[0] : 0;
  const r = (+f.investReturn || 0) / 1200, s = (+f.saveRate || 0) / 1200, i = (+f.inflation || 0) / 100;
  const rows = [{ age: a0, inv, sav, cpf, total: inv + sav + cpf }];
  let runOut = null;
  for (let m = 1; m <= (endAge - a0) * 12; m++) {
    const age = a0 + m / 12, working = age <= f.retireAge;
    inv = inv * (1 + r) + (working ? +f.monthlyInvest || 0 : 0);
    sav = sav * (1 + s) + (working ? +f.monthlySave || 0 : 0);
    cpf = cp ? cp[m] ?? cpf : 0;
    if (!working) {
      let w = (+f.spend || 0) * Math.pow(1 + i, age - a0);
      const fromSav = Math.min(sav, w); sav -= fromSav; w -= fromSav;
      inv -= w;
      if (inv < 0) { if (runOut === null) runOut = Math.floor(age); inv = 0; }
    }
    if (m % 12 === 0) rows.push({ age: a0 + m / 12, inv, sav, cpf, total: inv + sav + cpf });
  }
  const real = row => f.realTerms ? row.total / Math.pow(1 + i, row.age - a0) : row.total;
  rows.forEach(row => { row.shown = real(row); });
  return { rows, runOut };
}
function requiredInvest(f) {
  const atRetire = inv => project(f, { monthlyInvest: inv }).rows.find(r => r.age >= f.retireAge)?.shown ?? 0;
  if (atRetire(0) >= f.target) return 0;
  let lo = 0, hi = 100000;
  if (atRetire(hi) < f.target) return null;
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; atRetire(mid) >= f.target ? hi = mid : lo = mid; }
  return Math.ceil(hi / 10) * 10;
}

const fcSwitch = () => `<div class="switch"><span class="seg">${[['retire', 'Retirement'], ['growth', 'Account growth']].map(([k, l]) =>
  `<button class="${(S.prefs.fcView || 'retire') === k ? 'on' : ''}" data-act="fcView" data-id="${k}">${l}</button>`).join('')}</span></div>`;

function pageForecast() { return S.prefs.fcView === 'growth' ? pageGrowth() : pageRetire(); }

function pageGrowth() {
  const g = S.prefs.growth || (S.prefs.growth = { years: 10, groups: ['cash', 'cpf'] });
  const sim = simulate(g.years * 12, { groups: g.groups });
  const y0 = new Date().getFullYear();
  const end = sim.series[sim.series.length - 1].y;
  const interest = sum(sim.accts, a => sim.int[a.id]), deposits = sum(sim.accts, a => sim.dep[a.id]);
  const c = S.cpf;
  const step = g.years <= 1 ? 1 : g.years <= 5 ? 3 : 6;
  const pts = sim.series.filter((p, i, arr) => i % step === 0 || i === arr.length - 1).map(p => ({ ...p }));
  const cfield = (k, label, unit, type = 'number') => `<div class="field"><label for="c-${k}">${label}</label>
    <input id="c-${k}" type="${type}" ${type === 'number' ? 'inputmode="decimal" step="any"' : ''} data-cpf="${k}" value="${esc(c[k])}"><span class="unit">${unit}</span></div>`;
  const chip = (k, l) => `<button class="${g.groups.includes(k) ? 'on' : ''}" data-act="growthGroup" data-id="${k}">${l}</button>`;

  return header('Forecast', '', hideBtn()) + fcSwitch() + `
    <div class="card">
      <div class="answer" data-swap="answer">${g.groups.length ? `<em>${money(end)}</em> in ${g.years} year${g.years > 1 ? 's' : ''}, by ${y0 + g.years}` : 'Choose what to include'}</div>
      ${g.groups.length ? `<div class="muted">${signed(interest)} in interest${deposits > 0.5 ? ` and ${signed(deposits)} paid in` : ''}</div>` : ''}
      <div style="margin:14px 0">${lineChart('gr', pts, futureOpts('Projected account balances'))}</div>
      <div class="split"><span class="seg">${[1, 5, 10, 20].map(y => `<button class="${g.years === y ? 'on' : ''}" data-act="growthYears" data-id="${y}">${y}Y</button>`).join('')}</span>
        <span class="seg">${chip('cash', 'Cash')}${chip('cpf', 'CPF')}${chip('investments', 'Invest')}</span></div>
    </div>

    <div class="card">${sim.accts.map(a => `<button class="row" data-act="editAccount" data-id="${a.id}"><div class="main"><div class="title">${esc(a.institution && a.institution !== 'CPF' ? a.institution + ' ' : '')}${esc(a.name)}</div>
        <div class="meta">${money(valSgd(a))} now, ${esc(rateLabel(a) || 'no rate set')}</div></div>
        <div class="val">${money(sim.bal[a.id])}<div class="meta">${signed(sim.int[a.id])}${sim.dep[a.id] > 0.5 ? `, ${money(sim.dep[a.id])} in` : ''}</div></div></button>`).join('')}</div>

    ${fold('cpf', 'CPF assumptions', `
      ${cfield('salary', 'Monthly salary (0 if not working)', 'S$')}
      ${cfield('startMonth', 'Contributions start', '', 'month')}
      ${cfield('oaRate', 'OA interest', '%')}${cfield('saRate', 'SA interest', '%')}${cfield('maRate', 'MA interest', '%')}
      ${cfield('extraRate', 'Extra interest', '%')}${cfield('extraCap', 'Extra on first', 'S$')}${cfield('extraOaCap', 'Of which OA up to', 'S$')}
      ${cfield('owCeiling', 'Wage ceiling', 'S$')}${cfield('bhs', 'Basic Healthcare Sum', 'S$')}${cfield('frs', 'Full Retirement Sum', 'S$')}
      <div class="small muted fine">Check the rates and limits on cpf.gov.sg each year. 37% of salary, up to the ceiling, is split into OA, SA and MA by age. CPF interest builds up monthly and is credited each January, and extra interest on OA goes to SA. MA above the Basic Healthcare Sum overflows to SA. Rules after 55 are simplified.</div>`)}`;
}

function pageRetire() {
  const f = S.forecast, a0 = ageNow(), y0 = new Date().getFullYear();
  const { rows, runOut } = project(f);
  const hit = rows.find(r => r.shown >= f.target);
  const need = requiredInvest(f);
  const t = totals();
  const pts = rows.map(r => ({ x: r.age, y: r.shown, age: r.age }));
  const ticks = [pts[0], pts.find(p => p.age === f.retireAge), pts[pts.length - 1]].filter(Boolean);
  const ages = [...new Set([35, 40, 45, 50, 55, 60, 65, 70, 80, +f.retireAge])].filter(a => a > a0 && a <= 85).sort((a, b) => a - b);
  const num = (k, label, unit = '', step = 'any') => `<div class="field"><label for="f-${k}">${label}</label>
    <input id="f-${k}" type="number" inputmode="decimal" step="${step}" data-f="${k}" value="${esc(f[k])}"><span class="unit">${unit}</span></div>`;
  const chk = (k, label) => `<div class="field"><label for="f-${k}">${label}</label><input id="f-${k}" type="checkbox" data-f="${k}" ${f[k] ? 'checked' : ''}></div>`;

  return header('Forecast', '', hideBtn()) + fcSwitch() + `
    <div class="card">
      <div class="answer" data-swap="answer">${hit
        ? `You reach <em>${money(f.target)}</em> at <em>${hit.age}</em>, in ${y0 + hit.age - a0}`
        : `You don't reach <em>${money(f.target)}</em> by 85 on this plan`}</div>
      <div class="muted">${need === null ? 'Investing alone won\'t get there. Try a different target or age.'
        : need === 0 ? `On track for ${f.retireAge} with no extra investing`
        : need <= +f.monthlyInvest ? `On track for ${f.retireAge}. You need about ${money(need)} a month.`
        : `To get there by ${f.retireAge}, invest ${money(need)} a month, ${money(need - f.monthlyInvest)} more than now`}</div>
      <div style="margin-top:14px">${lineChart('fc', pts, {
        h: 190, ref: +f.target, refLabel: `Target ${compact(+f.target)}`, xticks: ticks,
        label: 'Projected wealth by age', xl: p => `Age ${p.age}`, at: p => `age ${p.age}`,
        tip: p => `<span class="amt">${moneyText(p.y)}</span> <span class="muted">age ${p.age}, ${y0 + p.age - a0}</span>`,
      })}</div>
      <div class="small muted" style="margin-top:12px">${f.realTerms ? "In today's dollars" : 'In future dollars, before inflation'}. ${runOut ? `Money runs out at ${runOut}` : 'It lasts past 85'}, spending ${money(f.spend)} a month.</div>
    </div>

    <div class="card" style="margin-bottom:0"><h3>Your plan</h3>
      ${num('target', 'Target', 'S$', 1000)}
      ${num('retireAge', 'Retire at', 'yrs', 1)}
      ${num('monthlyInvest', 'Invest each month', 'S$', 10)}
      ${num('investReturn', 'Return a year', '%', .5)}
    </div>
    ${fold('plan', 'Savings, spending and inflation', `
      ${num('monthlySave', 'Save each month', 'S$', 10)}
      ${num('saveRate', 'Savings interest', '%', .1)}
      ${num('spend', 'Spend a month, retired', 'S$', 100)}
      ${num('inflation', 'Inflation', '%', .1)}
      ${chk('realTerms', "Show in today's dollars")}
      ${chk('includeCpf', 'Include CPF')}
      <div class="small muted fine">Starts from today's ${money(t.cash)} cash and ${money(t.investments)} investments${f.includeCpf ? ` and ${money(t.cpf)} CPF, which uses your <button class="link inline" data-act="fcView" data-id="growth">CPF assumptions</button>` : ''}. Contributions stop when you retire. Spending then rises with inflation and comes from savings first, then investments.</div>`)}
    ${fold('miles', 'Milestones', `<table class="tbl"><tbody>
      ${ages.map(a => { const r = rows.find(x => x.age === a); return r ? `<tr class="${a === +f.retireAge ? 'hit' : ''}"><td>At ${a}</td><td>${y0 + a - a0}</td><td>${money(r.shown)}</td></tr>` : ''; }).join('')}
      </tbody></table>`)}`;
}

/* more */
function pageMore() {
  const items = [
    ['insurance', 'Insurance', S.insurance.length || ''],
    ['income', 'Income', ''], ['budget', 'Budget', ''],
    ['history', 'History', S.snapshots.length || ''],
    ['notes', 'Notes', ''], ['settings', 'Settings and backup', ''],
  ];
  return header('More') + items.map(([id, l, m]) =>
    `<button class="row" data-act="page" data-id="${id}"><div class="main">${l}</div><div class="val muted">${m}</div>${ICON.chev}</button>`).join('') + `
    <p class="small muted" style="margin-top:24px">${C ? 'Your data is on this phone, with a locked copy saved online.' : 'Your data lives only on this phone. Turn on online backup in Settings to protect it.'}</p>`;
}

const annualPremium = p => (+p.premium || 0) * ({ monthly: 12, quarterly: 4, 'half-yearly': 2, yearly: 1, single: 0 }[p.freq] ?? 12);

function pageInsurance() {
  const prem = sum(S.insurance, annualPremium);
  const life = sum(S.insurance, p => p.cover);
  return backBtn(hideBtn()) + header('Insurance') + `
    <div class="pairs"><div><div class="v">${money(life)}</div><div class="k">Life cover</div></div>
      <div><div class="v">${money(prem)}</div><div class="k">Premiums a year</div></div></div>
    ${S.insurance.map(p => `<button class="row" data-act="viewPolicy" data-id="${p.id}"><div class="main"><div class="title">${esc(p.name)}</div>
      <div class="meta">${esc([p.type, p.provider].filter(Boolean).join(', ') || 'Details not set')}</div></div>
      <div class="val">${p.cover ? money(p.cover) : ''}</div>${ICON.chev}</button>`).join('') || '<div class="empty">No policies yet</div>'}
    <div class="btns"><button class="btn" data-act="addPolicy">Add policy</button></div>`;
}
function viewPolicy(id) {
  const p = S.insurance.find(x => x.id === id); if (!p) return;
  const row = (l, v) => `<div class="row"><div class="main">${l}</div><div class="val">${v}</div></div>`;
  openSheet(p.name, `<div class="huge">${p.cover ? money(p.cover) : '<span class="muted" style="font-size:24px">Cover not set</span>'}</div>
    <div style="margin:18px 0 28px">${row('Insurer', esc(p.provider || 'Not set'))}${p.type ? row('Type', esc(p.type)) : ''}
      ${row('Premium', p.premium ? `${money(p.premium)} ${esc(p.freq)}` : 'Not set')}</div>
    ${p.riders?.length ? `<div class="card"><h3>Riders</h3>${p.riders.map(r => `<div class="rider"><span>${esc(r.name)}</span><span>${r.cover ? money(r.cover) : ''}</span></div>`).join('')}</div>` : ''}
    ${p.note ? `<p class="muted">${esc(p.note)}</p>` : ''}
    <div class="btns"><button class="btn primary" data-act="editPolicy" data-id="${p.id}">Edit policy</button></div>`);
}

function pageHistory() {
  const snaps = [...S.snapshots].sort((a, b) => b.date.localeCompare(a.date));
  return backBtn(hideBtn()) + header('History') + (snaps.map((s, i) => {
    const prev = snaps[i + 1], d = prev ? snapNw(s) - snapNw(prev) : null, n = s.comments?.length;
    return `<button class="row" data-act="viewSnap" data-id="${s.id}"><div class="main"><div class="title">${fmtDate(s.date)}</div>
      ${n ? `<div class="meta">${n} note${n > 1 ? 's' : ''}</div>` : ''}</div>
      <div class="val">${money(snapNw(s))}${d !== null ? `<div class="meta">${signed(d)}</div>` : ''}</div></button>`;
  }).join('') || '<div class="empty">No snapshots yet</div>');
}

function pageIncome() {
  const list = [...S.income].sort((a, b) => b.date.localeCompare(a.date));
  const paid = [...S.income].filter(x => +x.monthly > 0).sort((a, b) => a.date.localeCompare(b.date));
  const growth = paid.length > 1 ? paid[paid.length - 1].monthly / paid[0].monthly - 1 : null;
  const yrs = paid.length > 1 ? (parseDate(paid[paid.length - 1].date) - parseDate(paid[0].date)) / 3.156e10 : 0;
  return backBtn(hideBtn()) + header('Income', 'Gross monthly salary') + `
    ${growth !== null ? `<div class="pairs"><div><div class="v">${pct(growth)}</div><div class="k">Over ${yrs.toFixed(1)} years</div></div>
      <div><div class="v">${pct(Math.pow(1 + growth, 1 / (yrs || 1)) - 1)}</div><div class="k">A year</div></div></div>` : ''}
    ${list.map(x => `<button class="row wrap" data-act="editIncome" data-id="${x.id}"><div class="main"><div class="title">${esc(x.source)}</div>
      <div class="meta">${esc([fmtDate(x.date, true), x.note].filter(Boolean).join(', '))}</div></div><div class="val">${+x.monthly ? money(x.monthly) : ''}</div></button>`).join('') || '<div class="empty">No income records</div>'}
    <div class="btns"><button class="btn" data-act="addIncome">Add income</button></div>`;
}

function pageBudget() {
  const b = S.budget, th = +b.takeHome || 0;
  const used = sum(b.buckets, x => x.amount);
  const parts = b.buckets.map((x, i) => ({ l: x.name, v: +x.amount, c: BUDGET_COLORS[i % 4] }));
  return backBtn(hideBtn()) + header('Budget') + `
    <div class="card"><div class="field" style="border-top:0"><label for="th">Take-home pay a month</label><input id="th" type="number" inputmode="decimal" data-b="takeHome" value="${esc(th)}"><span class="unit">S$</span></div>
      <div style="margin:18px 0 22px">${stackBar(parts)}</div>
      ${b.buckets.map((x, i) => `<button class="row" data-act="editBucket" data-id="${i}"><span class="dot" style="background:${BUDGET_COLORS[i % 4]}"></span>
        <div class="main"><div class="title">${esc(x.name)}</div><div class="meta">${th ? Math.round(x.amount / th * 100) : 0}%</div></div><div class="val">${money(x.amount)}</div></button>`).join('')}
      <div class="row muted"><span class="dot" style="background:var(--line)"></span><div class="main">Not allocated</div><div class="val">${money(th - used)}</div></div>
      ${b.note ? `<p class="small muted">${esc(b.note)}</p>` : ''}</div>
    <div class="btns"><button class="btn" data-act="addBucket">Add category</button></div>`;
}

function pageNotes() {
  return backBtn() + header('Notes', 'Saved as you type') + `<textarea class="notes" data-notes aria-label="Notes">${esc(S.notes)}</textarea>`;
}

function pageSettings() {
  const p = S.profile;
  const fld = (k, label, type = 'text') => `<div class="field"><label for="p-${k}">${label}</label><input id="p-${k}" type="${type}" ${type === 'number' ? 'inputmode="decimal" step="any"' : ''} data-p="${k}" value="${esc(p[k])}"></div>`;
  const theme = S.prefs?.theme || 'auto';
  return backBtn() + header('Settings') + `
    <div class="card">${fld('name', 'Name')}${fld('birthYear', 'Birth year', 'number')}${fld('usdSgd', '1 USD in SGD', 'number')}
      <div class="field"><label>Look</label><span class="seg">${['dark', 'light', 'auto'].map(x => `<button class="${theme === x ? 'on' : ''}" data-act="theme" data-id="${x}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}</span></div>
      ${window.DeviceOrientationEvent && navigator.maxTouchPoints ? `<div class="field"><label for="tilt">Metal card moves with your phone</label><input id="tilt" type="checkbox" ${S.prefs.tilt ? 'checked' : ''}></div>` : ''}
    </div>
    ${cloudCard()}
    <div class="card"><h3>Backup file</h3>
      <button class="row" data-act="exportData"><div class="main"><div class="title">Export backup</div><div class="meta">Save a file to iCloud Drive or Files</div></div>${ICON.chev}</button>
      <button class="row" data-act="importData"><div class="main"><div class="title">Import backup</div><div class="meta">Replaces everything on this phone</div></div>${ICON.chev}</button>
      <button class="row" data-act="resetAll"><div class="main neg">Erase all data</div></button>
    </div>`;
}

const PAGES = { networth: pageNetworth, ...Object.fromEntries(CARDS.map(k => ['w-' + k, () => pageCard(k)])),
  home: pageHome, accounts: pageAccounts, goals: pageGoals, forecast: pageForecast, more: pageMore,
  insurance: pageInsurance, history: pageHistory, income: pageIncome, budget: pageBudget, notes: pageNotes, settings: pageSettings };

function render(keepScroll) {
  const y = window.scrollY, was = keepScroll ? swapState() : null;
  $('#view').innerHTML = PAGES[ui.page || ui.tab]();
  bindCharts(); bindMetal();
  document.querySelectorAll('#tabbar button').forEach(b => { const on = b.dataset.tab === ui.tab; b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
  document.body.classList.toggle('hide', !!S.prefs?.hide);
  window.scrollTo(0, keepScroll ? y : 0);
  if (was) playSwaps(was);
}

/* ---------- motion ---------- */

const still = matchMedia('(prefers-reduced-motion: reduce)');
const EASE = 'cubic-bezier(.22,.8,.24,1)';
const morphRect = key => document.querySelector(`[data-morph="${key}"]`)?.getBoundingClientRect();
// When a figure or line changes in place, the new one settles in instead of blinking over.
const swapState = () => Object.fromEntries([...document.querySelectorAll('#view [data-swap], #view [data-num]')].map(e => [e.dataset.swap || e.dataset.num, e.textContent]));
function playSwaps(was) {
  if (still.matches) return;
  document.querySelectorAll('#view [data-swap], #view [data-num]').forEach(e => {
    const k = e.dataset.swap || e.dataset.num;
    if (!(k in was) || was[k] === e.textContent) return;
    if (e.dataset.num) popDigits(e); else e.animate([{ opacity: 0, filter: 'blur(6px)', transform: 'translateY(6px)' }, {}], { duration: 320, easing: EASE });
  });
}
function popDigits(e, delay = 0) {
  if (still.matches || S.prefs.hide) return;
  const box = e.querySelector('.amt') || e, text = box.textContent;
  box.setAttribute('aria-label', text);
  box.innerHTML = [...text].map(ch => `<span class="dg" aria-hidden="true">${ch}</span>`).join('');
  [...box.children].forEach((d, i) => d.animate([{ opacity: 0, filter: 'blur(5px)', transform: 'translateY(.45em)' }, {}], { duration: 420, delay: delay + i * 32, easing: EASE, fill: 'backwards' }));
  setTimeout(() => { if (box.isConnected) box.textContent = text; }, delay + 520 + text.length * 32);
}
// The tapped card travels to its new place while the rest of the page settles in.
function morph(key, from) {
  if (still.matches) return;
  const el = key && document.querySelector(`[data-morph="${key}"]`);
  if (el && from) {
    const to = el.getBoundingClientRect();
    el.style.zIndex = 2;
    el.animate([{ transform: `translateY(${from.top - to.top}px)`, height: from.height + 'px', marginBottom: (parseFloat(getComputedStyle(el).marginBottom) + to.height - from.height) + 'px' }, {}], { duration: 460, easing: EASE })
      .onfinish = () => { el.style.zIndex = ''; };
  }
  // Cards overlap, so they only move: fading each one would show the card behind it.
  const inWallet = el?.closest('.wallet');
  if (inWallet) [...inWallet.children].forEach((n, i) => { if (n !== el) n.animate([{ transform: `translateY(${18 + i * 8}px)` }, {}], { duration: 460, easing: EASE }); });
  const rest = [...$('#view').children].filter(n => n !== el && !n.contains(el));
  rest.forEach(n => n.animate([{ opacity: 0, transform: 'translateY(14px)' }, {}], { duration: 420, delay: el ? 90 : 0, easing: EASE, fill: 'backwards' }));
}
function go(change, key) {
  const from = key && morphRect(key);
  change(); render(); morph(key, from);
}
// First sight of the day: the card settles, light crosses the metal, the wallet deals in.
function entrance() {
  if (still.matches) return;
  const m = $('.metal'); if (!m) return;
  m.animate([{ opacity: 0, transform: 'perspective(800px) translateY(36px) rotateX(-16deg)' }, {}], { duration: 900, easing: EASE });
  m.animate([{ backgroundPosition: '0 0, 100% 0' }, { backgroundPosition: '0 0, 50% 0' }], { duration: 1500, easing: 'ease-out' });
  popDigits($('.metal .big'), 380);
  const h1 = $('.top h1');
  h1.innerHTML = h1.textContent.split(' ').map(w => `<span class="dg">${esc(w)}</span>`).join(' ');
  h1.querySelectorAll('span').forEach((w, i) => w.animate([{ opacity: 0, filter: 'blur(8px)', transform: 'translateY(10px)' }, {}], { duration: 620, delay: i * 110, easing: EASE, fill: 'backwards' }));
  $('.wallet')?.animate([{ opacity: 0 }, {}], { duration: 500, delay: 160, easing: 'ease-out', fill: 'backwards' });
  document.querySelectorAll('.wcard').forEach((c, i) => c.animate([{ transform: `translateY(${60 + i * 34}px)` }, {}], { duration: 800, delay: 160, easing: EASE, fill: 'backwards' }));
}
// "Welcome Danish" for about two and a half seconds each time the app starts afresh. Tap to skip.
function welcome() {
  const w = $('#welcome');
  if (!S.accounts.length && !S.snapshots.length) { w.remove(); return entrance(); }
  const name = String(S.profile.name || '').trim().split(/\s+/)[0];
  const letters = s => [...s].map(ch => `<span class="dg">${esc(ch)}</span>`).join('');
  w.innerHTML = `<div class="ros"></div><div class="words"><div>${letters('Welcome')}</div>${name ? `<div class="who">${letters(name)}</div>` : ''}</div>`;
  w.setAttribute('aria-label', `Welcome${name ? ' ' + name : ''}. Tap to continue.`);
  if (!still.matches) {
    w.querySelectorAll('.dg').forEach((d, i) => d.animate([{ opacity: 0, filter: 'blur(10px)', transform: 'translateY(.3em)' }, {}], { duration: 800, delay: 120 + i * 48, easing: EASE, fill: 'backwards' }));
    $('.ros', w).animate([{ opacity: 0, transform: 'rotate(-24deg) scale(.9)' }, {}], { duration: 2600, easing: 'cubic-bezier(.2,.6,.3,1)' });
  }
  const done = () => { clearTimeout(timer); w.onclick = null; w.classList.add('out'); entrance(); setTimeout(() => w.remove(), 460); };
  const timer = setTimeout(done, 2200); w.onclick = done;
}
function lean(x, y) {   // x, y from -1 to 1
  const m = $('.metal'); if (!m) return;
  m.style.setProperty('--ry', x * 6 + 'deg'); m.style.setProperty('--rx', -y * 5 + 'deg'); m.style.setProperty('--mx', 50 - x * 50 + '%');
  m.style.setProperty('--gx', 50 + x * 50 + '%'); m.style.setProperty('--gy', 50 + y * 50 + '%'); m.style.setProperty('--gl', x || y ? 1 : 0);
}
function bindMetal() {
  const m = $('.metal'); if (!m || still.matches) return;
  m.addEventListener('pointermove', e => { const r = m.getBoundingClientRect(); lean(clamp((e.clientX - r.left) / r.width * 2 - 1, -1, 1), clamp((e.clientY - r.top) / r.height * 2 - 1, -1, 1)); });
  for (const ev of ['pointerleave', 'pointercancel', 'pointerup']) m.addEventListener(ev, () => lean(0, 0));
}
// Optional: follow the phone's tilt. iPhones ask for permission, and only after a tap.
let tilting = false;
function onTilt(e) {
  if (!S.prefs.tilt || e.gamma == null || still.matches) return;
  lean(clamp(e.gamma / 28, -1, 1), clamp((e.beta - 45) / 40, -1, 1));
}
async function startTilt() {
  if (tilting || !window.DeviceOrientationEvent) return true;
  if (DeviceOrientationEvent.requestPermission) {
    try { if (await DeviceOrientationEvent.requestPermission() !== 'granted') return false; } catch { return false; }
  }
  tilting = true; addEventListener('deviceorientation', onTilt); return true;
}
// Fine engraved rosette, drawn once and used as a texture.
function engrave() {
  const s = 990, R = s / 2, c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d'); g.strokeStyle = '#27302c'; g.lineWidth = 1.35;
  for (const [base, amp, n, lines] of [[.84, .13, 18, 14], [.62, .14, 12, 14], [.37, .15, 9, 12]]) for (let k = 0; k < lines; k++) {
    g.beginPath();
    for (let i = 0; i <= 720; i++) {
      const a = i / 720 * 2 * Math.PI, r = R * (base + amp * Math.sin(n * a + k / lines * 2 * Math.PI) * (.75 + .25 * Math.cos(3 * n * a)));
      g.lineTo(R + r * Math.cos(a), R + r * Math.sin(a));
    }
    g.stroke();
  }
  document.documentElement.style.setProperty('--rosette', `url(${c.toDataURL()})`);
}
// Some iPhones draw a Home Screen app under the clock without reporting it (same fix as my other apps).
function fitStatusBar() {
  const root = document.documentElement; root.style.removeProperty('--sb'); root.style.removeProperty('--full');
  if (!/iPhone|iPod/.test(navigator.userAgent) || !(navigator.standalone || matchMedia('(display-mode: standalone)').matches)) return;
  // iPhones lift bottom bars by the height of the clock on pages too short to scroll, so every page is made a touch taller than the screen.
  if (innerHeight > innerWidth) root.style.setProperty('--full', Math.max(screen.width, screen.height) + 'px');
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;top:0;height:env(safe-area-inset-top,0px);width:1px;visibility:hidden';
  document.body.append(probe); const inset = probe.getBoundingClientRect().height; probe.remove();
  const long = Math.max(screen.width, screen.height);
  if (inset > 0 || innerHeight < innerWidth || long - innerHeight > 10) return;
  root.style.setProperty('--sb', (long <= 736 ? 20 : [812, 844, 896, 926].includes(long) ? 50 : 62) + 'px');
}

/* ---------- bottom-sheet form ---------- */

let sheetSave = null;
function openSheet(title, body, { onSave, onDelete, saveLabel = 'Save' } = {}) {
  const sh = $('#sheet');
  sh.style.transition = sh.style.transform = $('#backdrop').style.transition = $('#backdrop').style.opacity = '';
  sh.scrollTop = 0;
  sh.innerHTML = `<div class="grab"></div><div class="sh-head"><button class="link" data-act="closeSheet">${onSave ? 'Cancel' : 'Close'}</button><h2>${esc(title)}</h2>
    ${onSave ? `<button class="link" data-act="sheetSave">${saveLabel}</button>` : '<span style="width:56px"></span>'}</div>
    <div class="form">${body}</div>${onDelete ? `<div class="btns" style="margin-top:6px"><button class="btn danger" data-act="sheetDelete">Delete</button></div>` : ''}`;
  sheetSave = { onSave, onDelete };
  $('#backdrop').classList.add('on'); sh.classList.add('on');
}
function closeSheet() {
  if ($('#sheet').contains(document.activeElement)) document.activeElement.blur();
  $('#sheet').classList.remove('on'); $('#backdrop').classList.remove('on'); sheetSave = null; }

function formBody(fields, d) {
  return `<div class="card">${fields.map(f => {
    const id = `ff-${f.k}`, v = d[f.k] ?? '';
    if (f.type === 'select') return `<div class="f"><label for="${id}">${f.label}</label><select id="${id}" data-k="${f.k}">${f.options.map(([ov, ol]) =>
      `<option value="${esc(ov)}" ${String(ov) === String(v) ? 'selected' : ''}>${esc(ol)}</option>`).join('')}</select></div>`;
    if (f.type === 'textarea') return `<div class="f"><label for="${id}">${f.label}</label><textarea id="${id}" data-k="${f.k}" placeholder="${esc(f.ph || '')}">${esc(v)}</textarea></div>`;
    if (f.type === 'check') return `<div class="f inline"><label for="${id}">${f.label}</label><input id="${id}" type="checkbox" data-k="${f.k}" ${v ? 'checked' : ''}></div>`;
    const num = f.type === 'number';
    return `<div class="f"><label for="${id}">${f.label}</label><input id="${id}" data-k="${f.k}" type="${num ? 'number' : f.type || 'text'}" ${num ? 'inputmode="decimal" step="any"' : ''}
      value="${esc(v)}" placeholder="${esc(f.ph || '')}"></div>`;
  }).join('')}</div>`;
}
function readForm(fields) {
  const out = {};
  for (const f of fields) {
    const el = $(`#sheet [data-k="${f.k}"]`); if (!el) continue;
    if (f.type === 'check') out[f.k] = el.checked;
    else if (f.type === 'number') out[f.k] = el.value === '' ? null : parseFloat(el.value);
    else out[f.k] = el.value.trim();
  }
  return out;
}
function editForm(title, fields, data, onSave, onDelete) {
  openSheet(title, formBody(fields, data), {
    onSave: () => {
      const v = readForm(fields), first = fields[0];
      if (first.k === 'name' && !v.name) {
        const el = $('#ff-name'), box = el.closest('.f'); box.classList.add('bad'); el.placeholder = 'This needs a name'; el.focus(); shake(box);
        el.addEventListener('input', () => box.classList.remove('bad'), { once: true });
        return;
      }
      const before = reachedGoals();
      onSave(v); touch(); closeSheet(); render(true);
      const won = S.goals.find(g => reachedGoals().includes(g.id) && !before.includes(g.id));
      if (won) celebrate(won.name);
    },
    onDelete: onDelete && (() => { if (confirm('Delete this?')) { onDelete(); touch(); closeSheet(); render(true); } }),
  });
}

/* ---------- editors ---------- */

const ACCT_FIELDS = () => [
  { k: 'name', label: 'Name', ph: 'e.g. Savings account' },
  { k: 'institution', label: 'Bank / platform', ph: 'e.g. DBS, IBKR, CPF' },
  { k: 'group', label: 'Type', type: 'select', options: Object.entries(GROUPS).map(([k, g]) => [k, g.label]) },
  { k: 'currency', label: 'Currency', type: 'select', options: [['SGD', 'SGD'], ['USD', 'USD']] },
  { k: 'value', label: 'Current value', type: 'number' },
  { k: 'capital', label: 'Capital invested (for investments)', type: 'number' },
  { k: 'rate', label: 'Interest / expected return (% p.a.)', type: 'number', ph: 'Investments: blank uses Forecast return' },
  { k: 'tiers', label: 'Tiered rates (optional), one band per line', type: 'textarea', ph: '25000 @ 0.5\n25000 @ 1.08\nrest @ 0.5' },
  { k: 'monthly', label: 'Monthly deposit (for projections)', type: 'number' },
  { k: 'cpfKind', label: 'CPF account type (CPF only)', type: 'select', options: [['', 'Auto from name'], ['oa', 'Ordinary (OA)'], ['sa', 'Special (SA)'], ['ma', 'MediSave (MA)']] },
  { k: 'note', label: 'Note', type: 'textarea' },
];
function editAccount(id, group) {
  const a = S.accounts.find(x => x.id === id) || { id: uid(), group: group || 'cash', currency: 'SGD', name: '', value: 0 };
  const isNew = !S.accounts.includes(a);
  editForm(isNew ? 'Add account' : 'Update account', ACCT_FIELDS(), a,
    v => { Object.assign(a, v); if (isNew) S.accounts.push(a); },
    !isNew && (() => { S.accounts = S.accounts.filter(x => x !== a); }));
  if (!isNew) setTimeout(() => { const el = $('#ff-value'); el?.focus(); el?.select(); }, 300);
}
function editDebt(id) {
  const l = S.liabilities.find(x => x.id === id) || { id: uid(), name: '', value: 0 };
  const isNew = !S.liabilities.includes(l);
  editForm(isNew ? 'Add debt' : 'Update debt', [
    { k: 'name', label: 'Name' }, { k: 'institution', label: 'Lender' },
    { k: 'value', label: 'Amount owed now', type: 'number' }, { k: 'original', label: 'Original amount', type: 'number' },
    { k: 'rate', label: 'Interest rate (% p.a.)', type: 'number' }, { k: 'monthly', label: 'Monthly repayment', type: 'number' },
    { k: 'note', label: 'Note', type: 'textarea' },
  ], l, v => { Object.assign(l, v); if (isNew) S.liabilities.push(l); },
  !isNew && (() => { S.liabilities = S.liabilities.filter(x => x !== l); }));
}
function editGoal(id) {
  const g = S.goals.find(x => x.id === id) || { id: uid(), name: '', target: 0, age: ageNow() + 5, priority: 'Middle', link: 'manual', saved: 0 };
  const isNew = !S.goals.includes(g);
  const links = [['manual', 'Manual amount below'], ['networth', 'Net worth'], ['liquid', 'Cash + investments'],
    ...Object.entries(GROUPS).map(([k, x]) => [k, `All ${x.label.toLowerCase()}`]),
    ...S.accounts.map(a => [`acct:${a.id}`, `${a.institution ? a.institution + ' – ' : ''}${a.name}`])];
  editForm(isNew ? 'Add goal' : 'Edit goal', [
    { k: 'name', label: 'Goal' }, { k: 'target', label: 'Target amount', type: 'number' },
    { k: 'age', label: 'By age', type: 'number' },
    { k: 'priority', label: 'Priority', type: 'select', options: PRIORITIES.map(p => [p, p]) },
    { k: 'link', label: 'Progress comes from', type: 'select', options: links },
    { k: 'saved', label: 'Saved so far (if manual)', type: 'number' },
    { k: 'note', label: 'Note', type: 'textarea' },
  ], g, v => { Object.assign(g, v); if (isNew) S.goals.push(g); },
  !isNew && (() => { S.goals = S.goals.filter(x => x !== g); }));
}
function editPolicy(id) {
  const p = S.insurance.find(x => x.id === id) || { id: uid(), name: '', freq: 'monthly', riders: [] };
  const isNew = !S.insurance.includes(p);
  const data = { ...p, ridersText: (p.riders || []).map(r => `${r.name}${r.cover ? ': ' + r.cover : ''}`).join('\n') };
  editForm(isNew ? 'Add policy' : 'Edit policy', [
    { k: 'name', label: 'Policy name' }, { k: 'provider', label: 'Insurer', ph: 'e.g. Great Eastern, Income, AIA' },
    { k: 'type', label: 'Type', ph: 'Term life, Whole life, Hospital (ISP)…' },
    { k: 'cover', label: 'Sum assured', type: 'number' }, { k: 'premium', label: 'Premium', type: 'number' },
    { k: 'freq', label: 'Paid', type: 'select', options: ['monthly', 'quarterly', 'half-yearly', 'yearly', 'single'].map(x => [x, x]) },
    { k: 'ridersText', label: 'Riders, one per line, "Name: amount"', type: 'textarea' },
    { k: 'note', label: 'Note', type: 'textarea' },
  ], data, v => {
    v.riders = v.ridersText.split('\n').map(s => s.trim()).filter(Boolean).map(s => {
      const m = s.match(/^(.*?)(?:\s*[:\-–]\s*\$?([\d,.]+)k?)?$/i);
      const n = m && m[2] ? parseFloat(m[2].replace(/,/g, '')) * (/k$/i.test(s) ? 1000 : 1) : null;
      return { name: (m ? m[1] : s).trim(), cover: n };
    });
    delete v.ridersText; Object.assign(p, v); if (isNew) S.insurance.push(p);
  }, !isNew && (() => { S.insurance = S.insurance.filter(x => x !== p); }));
}
function editIncome(id) {
  const x = S.income.find(i => i.id === id) || { id: uid(), date: today(), source: '', monthly: null };
  const isNew = !S.income.includes(x);
  editForm(isNew ? 'Add income' : 'Edit income', [
    { k: 'date', label: 'From', type: 'date' }, { k: 'source', label: 'Employer / source' },
    { k: 'monthly', label: 'Gross monthly (S$)', type: 'number' }, { k: 'note', label: 'Note', type: 'textarea' },
  ], x, v => { Object.assign(x, v); if (isNew) S.income.push(x); },
  !isNew && (() => { S.income = S.income.filter(i => i !== x); }));
}
function editBucket(i) {
  const isNew = i === undefined;
  const b = isNew ? { name: '', amount: 0 } : S.budget.buckets[+i];
  editForm(isNew ? 'Add category' : 'Edit category', [{ k: 'name', label: 'Category' }, { k: 'amount', label: 'Amount per month', type: 'number' }], b,
    v => { Object.assign(b, v); if (isNew) S.budget.buckets.push(b); },
    !isNew && (() => { S.budget.buckets.splice(+i, 1); }));
}

function saveSnapshot() {
  const fields = [{ k: 'date', label: 'Date', type: 'date' }, { k: 'comments', label: 'Notes for this snapshot, one per line', type: 'textarea', ph: 'What changed? Big purchases, new job…' }];
  const t = totals();
  openSheet('Save snapshot', `<p class="small muted" style="margin:0 0 14px">Records today's net worth of ${money(t.nw)} in your history.</p>` + formBody(fields, { date: today() }), {
    onSave: () => {
      const v = readForm(fields);
      const snap = {
        id: uid(), date: v.date || today(), cash: t.cash, investments: t.investments, cpf: t.cpf, other: t.other, liabilities: t.liab,
        holdings: S.accounts.map(a => [`${a.institution ? a.institution + ' ' : ''}${a.name}`, +valSgd(a).toFixed(2), +a.capital ? +capSgd(a).toFixed(2) : undefined].filter(x => x !== undefined)),
        debts: S.liabilities.map(l => [l.name, +l.value]),
        comments: v.comments.split('\n').map(s => s.trim()).filter(Boolean),
      };
      S.snapshots = S.snapshots.filter(s => s.date !== snap.date);
      S.snapshots.push(snap); touch(); closeSheet(); render(true); toast('Snapshot saved', 'done');
    }, saveLabel: 'Save',
  });
}
function viewSnap(id) {
  const s = S.snapshots.find(x => x.id === id); if (!s) return;
  const parts = Object.entries(GROUPS).map(([k, g]) => ({ l: g.label, c: g.color, v: +s[k] || 0 })).filter(p => p.v > 0);
  const body = `
    <div class="huge">${money(snapNw(s))}</div>${s.dateNote ? `<p class="small muted">${esc(s.dateNote)}</p>` : ''}
    <div class="card">${stackBar(parts)}<div class="legend">${parts.map(p => `<div class="row"><span class="dot" style="background:${p.c}"></span><div class="main">${p.l}</div><div class="val">${money(p.v)}</div></div>`).join('')}
      ${+s.liabilities ? `<div class="row"><span class="dot" style="background:var(--neg)"></span><div class="main">Owed</div><div class="val">${money(s.liabilities)}</div></div>` : ''}</div></div>
    ${s.comments?.length ? `<div class="card"><h3>Notes</h3><ul class="comments">${s.comments.map(c => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}
    ${s.holdings?.length ? `<div class="card"><h3>Breakdown</h3>${s.holdings.map(([n, v, c]) => `<div class="rider"><span>${esc(n)}</span><span class="num">${money(v, 2)}${c ? ` <span class="small ${v >= c ? 'pos' : 'neg'}">${pct(v / c - 1)}</span>` : ''}</span></div>`).join('')}</div>` : ''}
    ${s.debts?.length ? `<div class="card"><h3>Debts</h3>${s.debts.map(([n, v]) => `<div class="rider"><span>${esc(n)}</span><span class="num">${money(v, 2)}</span></div>`).join('')}</div>` : ''}
    <div class="btns"><button class="btn" data-act="editSnap" data-id="${s.id}">Edit</button><button class="btn danger" data-act="deleteSnap" data-id="${s.id}">Delete</button></div>`;
  openSheet(fmtDate(s.date), body);
}
function editSnap(id) {
  const s = S.snapshots.find(x => x.id === id);
  const fields = [{ k: 'date', label: 'Date', type: 'date' },
    { k: 'cash', label: 'Cash', type: 'number' }, { k: 'investments', label: 'Investments', type: 'number' },
    { k: 'cpf', label: 'CPF', type: 'number' }, { k: 'other', label: 'Property & other', type: 'number' },
    { k: 'liabilities', label: 'Debt', type: 'number' }, { k: 'commentsText', label: 'Notes, one per line', type: 'textarea' }];
  editForm('Edit snapshot', fields, { ...s, commentsText: (s.comments || []).join('\n') }, v => {
    v.comments = v.commentsText.split('\n').map(x => x.trim()).filter(Boolean); delete v.commentsText;
    for (const k of ['cash', 'investments', 'cpf', 'other', 'liabilities']) v[k] = v[k] || 0;
    Object.assign(s, v);
  });
}

/* ---------- backup ---------- */

async function exportData() {
  const name = `wealth-backup-${today()}.json`;
  const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function importData() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'application/json,.json';
  inp.onchange = async () => {
    try {
      const d = JSON.parse(await inp.files[0].text());
      if (!Array.isArray(d.accounts) || !Array.isArray(d.snapshots)) throw new Error('bad');
      if (S.accounts.length && !confirm('Replace all data on this device with this backup?')) return;
      cloudFresh = true;
      S = normalise(d); save(); applyTheme(); ui.page = null; ui.stack = []; ui.tab = 'home'; render(); entrance(); toast('Backup imported', 'done');
    } catch { toast("That file isn't a Wealth backup", 'bad'); }
  };
  inp.click();
}
function normalise(d) {
  const b = blank();
  const out = { ...b, ...d, profile: { ...b.profile, ...d.profile }, forecast: { ...b.forecast, ...d.forecast },
    budget: { ...b.budget, ...d.budget }, cpf: { ...b.cpf, ...d.cpf }, prefs: { ...b.prefs, ...d.prefs } };
  migrate(out);
  return out;
}

/* ---------- events ---------- */

function toast(msg, kind) {
  const t = $('#toast');
  t.innerHTML = `${kind === 'done' ? '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.6 4.6L19 7.6" pathLength="1"/></svg>' : ''}<span>${esc(msg)}</span>`;
  t.classList.remove('on'); void t.offsetWidth; t.classList.add('on');
  if (kind === 'bad') shake(t.firstElementChild);
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 1800);
}
function shake(e) {
  if (e && !still.matches) e.animate([0, -7, 6, -4, 3, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 380, easing: 'ease-out' });
}
// Reaching a goal is worth a moment: a burst of metal flecks from the card.
const reachedGoals = () => S.goals.filter(g => +g.target > 0 && goalCurrent(g) >= g.target).map(g => g.id);
function celebrate(name) {
  toast(`${name} reached`, 'done');
  if (still.matches) return;
  const cv = document.createElement('canvas'), d = Math.min(devicePixelRatio || 1, 2), W = innerWidth, H = innerHeight;
  cv.width = W * d; cv.height = H * d; cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:40;pointer-events:none';
  document.body.append(cv); const g = cv.getContext('2d'); g.scale(d, d);
  const cols = ['#f3f5f4', '#c0c8c5', '#6fd39a', '#4fae8c', '#c4a45c'];
  const bits = Array.from({ length: 90 }, (_, i) => { const a = -Math.PI / 2 + (Math.random() - .5) * 1.9, v = 380 + Math.random() * 520;
    return { x: W / 2, y: H * .62, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: 4 + Math.random() * 5, h: 7 + Math.random() * 7, r: Math.random() * 6, s: (Math.random() - .5) * 14, c: cols[i % cols.length] }; });
  const t0 = performance.now(); let last = t0;
  (function frame(now) {
    const dt = Math.min(.033, Math.max(0, now - last) / 1000), age = (now - t0) / 1000; last = now;
    g.clearRect(0, 0, W, H); g.globalAlpha = clamp(2.4 - age, 0, 1);
    for (const b of bits) { b.vx *= .985; b.vy = b.vy * .985 + 900 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.r += b.s * dt;
      g.save(); g.translate(b.x, b.y); g.rotate(b.r); g.scale(1, Math.cos(b.r * 1.7)); g.fillStyle = b.c; g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); g.restore(); }
    age < 2.4 ? requestAnimationFrame(frame) : cv.remove();
  })(t0);
}
function applyTheme() {
  const th = S.prefs?.theme;
  if (th === 'light' || th === 'dark') document.documentElement.dataset.theme = th;
  else document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => S && applyTheme());

const ACT = {
  ...CLOUD_ACT,
  tab: id => { if (id === ui.tab && !ui.page) return window.scrollTo({ top: 0, behavior: 'smooth' }); go(() => { ui.tab = id; ui.page = null; ui.stack = []; }); },
  page: id => { if (id === ui.page) return; go(() => { ui.stack.push([ui.page, scrollY]); ui.page = id; }, id); },
  back: () => {
    const was = ui.page, [page, y] = ui.stack.pop() || [null, 0], from = morphRect(was);
    ui.page = page; render(); window.scrollTo(0, y); morph(was, from);
  },
  cardSpan: id => { const [k, v] = id.split(':'); ui.span[k] = v; render(true); },
  range: id => { ui.range = id; render(true); },
  toggleHide: () => { S.prefs.hide = !S.prefs.hide; save(); render(true); if (!still.matches) $('.icon-btn svg')?.animate([{ opacity: 0, filter: 'blur(4px)', transform: 'scale(.5)' }, {}], { duration: 260, easing: EASE }); },
  theme: id => { S.prefs.theme = id; save(); applyTheme(); render(true); },
  fcView: id => { S.prefs.fcView = id; save(); render(); },
  growthYears: id => { S.prefs.growth.years = +id; save(); render(true); },
  growthGroup: id => {
    const gs = S.prefs.growth.groups;
    S.prefs.growth.groups = gs.includes(id) ? gs.filter(x => x !== id) : [...gs, id];
    save(); render(true);
  },
  addAccount: g => editAccount(null, g), editAccount: id => editAccount(id),
  addDebt: () => editDebt(null), editDebt: id => editDebt(id),
  viewGoal, viewPolicy, addGoal: () => editGoal(null), editGoal: id => editGoal(id),
  addPolicy: () => editPolicy(null), editPolicy: id => editPolicy(id),
  addIncome: () => editIncome(null), editIncome: id => editIncome(id),
  addBucket: () => editBucket(undefined), editBucket: i => editBucket(i),
  snapshot: saveSnapshot, viewSnap, editSnap,
  deleteSnap: id => { if (confirm('Delete this snapshot?')) { S.snapshots = S.snapshots.filter(s => s.id !== id); save(); closeSheet(); render(true); } },
  closeSheet, sheetSave: () => sheetSave?.onSave?.(), sheetDelete: () => sheetSave?.onDelete?.(),
  exportData, importData,
  resetAll: () => { if (confirm(C ? 'Erase everything on this phone? This also turns off online backup here. Your online copies stay, and your recovery code brings them back, so make sure you have it.' : 'Erase everything on this device? Export a backup first if you might need it.')) { C = null; saveC(); S = normalise(blank()); save(); applyTheme(); ui.page = null; ui.stack = []; ui.tab = 'home'; render(); } },
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act], #tabbar button');
  if (!b) return;
  if (b.dataset.tab) return ACT.tab(b.dataset.tab);
  ACT[b.dataset.act]?.(b.dataset.id, b);
});
/* Pull a sheet down to close it, the same as Cancel: from its top edge any time, or from anywhere once it is scrolled to the top. */
(() => {
  const sh = $('#sheet'), bd = $('#backdrop'); let g = null;
  sh.addEventListener('touchstart', e => {
    g = null;
    if (e.touches.length > 1 || !sh.classList.contains('on')) return;
    const p = e.touches[0], top = !!e.target.closest('.grab, .sh-head');
    // a scrolled text box keeps its own scrolling
    if (!top && (sh.scrollTop > 0 || (e.target.matches('textarea') && e.target.scrollTop > 0))) return;
    g = { x0: p.clientX, y0: p.clientY, y: 0, v: 0, t: e.timeStamp, top };
  }, { passive: true });
  sh.addEventListener('touchmove', e => {
    if (!g || e.touches.length > 1) { if (sh.scrollHeight <= sh.clientHeight + 1 && e.cancelable) e.preventDefault(); return; }
    const p = e.touches[0], dy = p.clientY - g.y0, dx = p.clientX - g.x0;
    if (!g.on) {
      if (Math.abs(dx) > Math.abs(dy) || !e.cancelable) { g = null; return; }
      if (dy <= 0) { if (g.top || sh.scrollHeight <= sh.clientHeight + 1) e.preventDefault(); else if (dy < -4) g = null; return; }
      e.preventDefault();
      if (dy < 6) return;
      g.on = true; g.y0 += 6;
      if (sh.contains(document.activeElement)) document.activeElement.blur();
      sh.style.transition = bd.style.transition = 'none';
    }
    e.preventDefault();
    const y = Math.max(0, p.clientY - g.y0), dt = e.timeStamp - g.t;
    if (dt > 0) g.v = .6 * (y - g.y) / dt + .4 * g.v;
    g.y = y; g.t = e.timeStamp;
    sh.style.transform = `translateY(${y}px)`; bd.style.opacity = 1 - y / sh.offsetHeight;
  }, { passive: false });
  const end = cancelled => {
    const q = g; g = null; if (!q?.on) return;
    const H = sh.offsetHeight, shut = !cancelled && (q.v > .5 || (q.y > H * .3 && q.v > -.2));
    const ms = still.matches ? 0 : clamp((shut ? H - q.y : q.y) / Math.max(Math.abs(q.v), 1.3), 140, 320);
    sh.style.transition = `transform ${ms}ms cubic-bezier(.25,.75,.35,1), visibility 0s ${shut ? ms : 0}ms`; bd.style.transition = `opacity ${ms}ms`;
    sh.style.transform = shut ? 'translateY(105%)' : 'none'; bd.style.opacity = shut ? 0 : 1;
    if (shut) closeSheet();
    const mark = sh.firstElementChild;
    setTimeout(() => { if (!g?.on && sh.firstElementChild === mark) sh.style.transition = sh.style.transform = bd.style.transition = bd.style.opacity = ''; }, ms + 30);
  };
  sh.addEventListener('touchend', () => end(false));
  sh.addEventListener('touchcancel', () => end(true));
  bd.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
})();
/* Swipe in from the left edge to go back, with the previous page waiting underneath. */
(() => {
  let g = null;
  const view = $('#view'), under = $('#under');
  const place = x => {
    view.style.transform = `translateX(${x}px)`;
    under.firstElementChild.style.transform = `translate(${(x / innerWidth - 1) * innerWidth * .28}px, ${-g.y}px)`;
    under.lastElementChild.style.opacity = .45 * (1 - x / innerWidth);
  };
  const reset = () => { document.body.classList.remove('swiping'); view.style.transform = view.style.backgroundPosition = ''; under.innerHTML = ''; g = null; };
  const settle = (x, ms) => { document.body.classList.add('settling'); void view.offsetWidth; view.style.setProperty('--ms', ms + 'ms'); under.style.setProperty('--ms', ms + 'ms'); place(x); };
  addEventListener('touchstart', e => {
    if (g?.ending) return;
    if (e.touches.length > 1) { if (g?.on) finish(false); else g = null; return; }
    const p = e.touches[0], edge = e.target.closest('.chart') ? 24 : 44;
    g = null;
    if (p.clientX > edge || $('#welcome') || e.target.closest('.tabbar, input, select, textarea')) return;
    if ($('#sheet').classList.contains('on') ? sheetSave?.onSave : !ui.page) return;   // forms close with Cancel, so edits aren't lost by accident
    g = { x0: p.clientX, y0: p.clientY, x: 0, v: 0, t: e.timeStamp, sheet: $('#sheet').classList.contains('on') };
  }, { passive: true });
  addEventListener('touchmove', e => {
    if (!g || g.ending) return;
    const p = e.touches[0], dx = p.clientX - g.x0, dy = p.clientY - g.y0;
    if (!g.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > dx) { g = null; return; }
      if (dx < 8) return;
      g.on = true; g.x0 += 8;
      if (!g.sheet) {
        document.activeElement?.blur?.();
        document.querySelectorAll('.chart.active').forEach(el => el._clear?.());
        const [page, y] = ui.stack[ui.stack.length - 1] || [null, 0];
        g.y = y;
        under.innerHTML = `<div class="view">${PAGES[page || ui.tab]()}</div><div class="shade"></div>`;
        view.style.backgroundPosition = `0 ${scrollY}px, 0 0`;
        document.body.classList.add('swiping');
      }
    }
    e.preventDefault();
    const x = clamp(p.clientX - g.x0, 0, innerWidth), dt = e.timeStamp - g.t;
    if (dt > 0) g.v = .6 * (x - g.x) / dt + .4 * g.v;
    g.x = x; g.t = e.timeStamp;
    if (!g.sheet) place(x);
  }, { passive: false });
  const finish = ok => {
    if (!g?.on) { g = null; return; }
    if (g.sheet) { if (ok) closeSheet(); g = null; return; }
    g.ending = true;
    const ms = still.matches ? 0 : clamp((ok ? innerWidth - g.x : g.x) / Math.max(Math.abs(g.v), 1.1), 120, 300);
    settle(ok ? innerWidth : 0, ms);
    setTimeout(() => {
      const y = g.y;
      if (ok) { ui.page = (ui.stack.pop() || [null])[0]; render(); }
      document.body.classList.remove('settling'); reset();
      if (ok) window.scrollTo(0, y);
    }, ms + 20);
  };
  addEventListener('touchend', () => { if (g && !g.ending) finish(g.v > .35 || (g.x > innerWidth * .38 && g.v > -.2)); });
  addEventListener('touchcancel', () => { if (g && !g.ending) finish(false); });
})();
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeSheet();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button]')) { e.preventDefault(); e.target.click(); }
});
document.addEventListener('toggle', e => { if (e.target.dataset?.fold) ui.open[e.target.dataset.fold] = e.target.open; }, true);
$('#backdrop').addEventListener('click', closeSheet);

document.addEventListener('change', e => {
  const el = e.target;
  if (el.id === 'tilt') {
    const on = el.checked; S.prefs.tilt = on; save();
    if (on) startTilt().then(ok => { if (!ok) { S.prefs.tilt = false; save(); el.checked = false; toast('Motion access was not allowed'); } });
    return;
  }
  if (el.dataset.f) {
    const k = el.dataset.f;
    S.forecast[k] = el.type === 'checkbox' ? el.checked : (el.value === '' ? 0 : parseFloat(el.value));
    save(); render(true);
  } else if (el.dataset.p) {
    S.profile[el.dataset.p] = el.type === 'number' ? parseFloat(el.value) || 0 : el.value.trim();
    save();
  } else if (el.dataset.cpf) {
    S.cpf[el.dataset.cpf] = el.type === 'number' ? parseFloat(el.value) || 0 : el.value;
    save(); render(true);
  } else if (el.dataset.b) {
    S.budget[el.dataset.b] = parseFloat(el.value) || 0; save(); render(true);
  }
});
let notesTimer;
document.addEventListener('input', e => {
  if (e.target.matches('[data-notes]')) {
    clearTimeout(notesTimer);
    notesTimer = setTimeout(() => { S.notes = e.target.value; save(); }, 400);
  }
});

/* ---------- boot ---------- */

async function loadSeed() {
  // Only present when running from the project folder; a hosted copy of /app has no data file.
  try { const r = await fetch('../my-data.json', { cache: 'no-store' }); if (r.ok) return await r.json(); } catch { }
  return null;
}

(async function init() {
  try { S = JSON.parse(localStorage.getItem(KEY)); } catch { S = null; }
  if (!S) { S = (await loadSeed()) || blank(); }
  S = normalise(S); save();
  applyTheme(); fitStatusBar(); engrave(); render(); welcome();
  addEventListener('resize', fitStatusBar);
  if (S.prefs.tilt) addEventListener('click', startTilt, { once: true });
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => { });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => { });
  }
})();
