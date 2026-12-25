'use strict';
/* Online backup. Everything is encrypted here, on the phone, with a key made from the recovery code.
   The server gets scrambled text and an access token it cannot turn back into the code or the key. */

const CLOUD_URL = location.hostname === 'localhost' ? 'http://localhost:8788' : 'https://wealth-backup.dandantrav.workers.dev';
const CLOUD_KEY = 'wealth.cloud';
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // no I, L, O or U, so it can be read off paper
let C = null, cloudBusy = false, cloudTimer = 0, cloudFresh = false, newCode = '';
try { C = JSON.parse(localStorage.getItem(CLOUD_KEY)); } catch { }

const saveC = () => { try { C ? localStorage.setItem(CLOUD_KEY, JSON.stringify(C)) : localStorage.removeItem(CLOUD_KEY); } catch { } cloudShow(); };
const makeCode = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => ALPHABET[b & 31]).join('');
const cleanCode = s => String(s).toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
const showCode = c => c.match(/.{4}/g).join(' ');
const utf8 = s => new TextEncoder().encode(s);
const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const pipe = async (u, stream) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(stream)).arrayBuffer());

async function cloudKeys(code) {   // the code is 120 random bits, so a plain key derivation is enough
  const base = await crypto.subtle.importKey('raw', utf8(code), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const how = info => ({ name: 'HKDF', hash: 'SHA-256', salt: utf8('wealth-backup-v1'), info: utf8(info) });
  return { token: hex(await crypto.subtle.deriveBits(how('access'), base, 256)), key: await crypto.subtle.deriveKey(how('lock'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']) };
}
async function lock(obj, key) {
  let body = utf8(JSON.stringify(obj)); const zip = 'CompressionStream' in window;
  if (zip) body = await pipe(body, new CompressionStream('gzip'));
  const iv = crypto.getRandomValues(new Uint8Array(12)), head = new Uint8Array([1, +zip]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, key, body));
  const out = new Uint8Array(14 + ct.length); out.set(head); out.set(iv, 2); out.set(ct, 14);
  return b64(out);
}
async function unlock(text, key) {
  const u = unb64(text), head = u.slice(0, 2);
  let body = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(2, 14), additionalData: head }, key, u.slice(14)));
  if (head[1]) body = await pipe(body, new DecompressionStream('gzip'));
  const d = JSON.parse(new TextDecoder().decode(body));
  if (!Array.isArray(d.accounts) || !Array.isArray(d.snapshots)) throw new Error('bad');
  return d;
}
async function cloudCall(code, method, path, body) {
  const k = await cloudKeys(code), text = body && JSON.stringify(body), ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(CLOUD_URL + path, { method, signal: ctl.signal, cache: 'no-store', headers: { Authorization: 'Bearer ' + k.token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: text, keepalive: !!text && text.length < 60000 });
    return { status: r.status, key: k.key, ...(await r.json().catch(() => ({}))) };
  } catch { return { status: 0 }; } finally { clearTimeout(t); }
}
const cloudMark = async () => { const { prefs, ...rest } = S; return hex(await crypto.subtle.digest('SHA-256', utf8(JSON.stringify(rest)))); };   // display choices alone don't need a new copy
const hasData = () => S.accounts.length > 0 || S.snapshots.length > 0;

function queueBackup(ms = 2500) { if (!C) return; clearTimeout(cloudTimer); cloudTimer = setTimeout(pushBackup, ms); }
async function pushBackup({ force = false } = {}) {
  if (!C || !S || cloudBusy || !hasData() || (C.state === 'newer' && !force)) return false;   // an emptied app never replaces a real backup
  cloudBusy = true; const mine = C;
  try {
    const mark = await cloudMark();
    if (mark === mine.mark && !force) { if (mine.state === 'waiting') { mine.state = 'ok'; saveC(); } return true; }
    mine.state = 'waiting'; saveC();
    const { key } = await cloudKeys(mine.code), fresh = cloudFresh || force;
    const send = () => lock(S, key).then(data => cloudCall(mine.code, 'PUT', '/backup', { data, base: mine.rev, device: mine.device, create: mine.rev === 0 && !mine.mark, fresh, force }));
    let r = await send();
    if (r.status === 409 && r.writer === mine.device) { mine.rev = r.rev; r = await send(); }   // our own save got through but its reply was lost
    if (C !== mine) return false;
    if (r.status === 200) { Object.assign(mine, { rev: r.rev, at: r.at, mark, state: 'ok' }); cloudFresh = false; saveC(); if (await cloudMark() !== mark) queueBackup(); return true; }
    mine.state = r.status === 409 ? 'newer' : r.status === 404 ? 'gone' : r.status === 403 ? 'full' : 'waiting'; saveC();
    if (r.status === 409) toast('Online backup needs a choice');
    if (mine.state === 'waiting') { clearTimeout(cloudTimer); cloudTimer = setTimeout(pushBackup, 60000); }
    return false;
  } catch { if (C === mine) { mine.state = 'waiting'; saveC(); } return false; } finally { cloudBusy = false; }
}
addEventListener('online', () => queueBackup(500));
document.addEventListener('visibilitychange', () => { if (C && S) { clearTimeout(cloudTimer); pushBackup(); } });

function useData(d, note) {
  S = normalise(d); save(); applyTheme(); closeSheet(); ui.page = null; ui.stack = []; ui.tab = 'home'; render(); entrance(); toast(note, 'done');
}

/* ---------- screens ---------- */

function when(iso) {
  const d = new Date(iso), day = d.toLocaleDateString('en-CA'), time = d.toLocaleTimeString('en-SG', { hour: 'numeric', minute: '2-digit' });
  return `${day === today() ? 'today' : fmtDate(day)} at ${time}`;
}
const cloudLine = () => ({ newer: 'Another phone saved newer changes. Tap to choose.', gone: 'The online copy was deleted. Tap to fix.', full: 'Could not start. Tap to try again.',
  waiting: C?.at ? `Waiting to save. Last saved ${when(C.at)}` : 'Waiting for a connection' }[C?.state] || (C?.at ? `Saved ${when(C.at)}` : 'Saving…'));
function cloudShow() { const e = $('#cloud-line'); if (e && C) { e.textContent = cloudLine(); e.classList.toggle('neg', ['newer', 'gone', 'full'].includes(C.state)); } }
// On Home, only when something is wrong for a while.
function cloudNudge() {
  if (!C) return '';
  const late = C.state === 'waiting' && C.at && Date.now() - Date.parse(C.at) > 3 * 864e5;
  return late || ['newer', 'gone', 'full'].includes(C.state) ? '<div class="nudge"><span>Your online backup needs a look</span><button class="link" data-act="page" data-id="settings">Open</button></div>' : '';
}
const cloudRow = (act, title, meta = '', id = '') => `<button class="row" data-act="${act}"><div class="main"><div class="title">${title}</div>${meta || id ? `<div class="meta" ${id ? `id="${id}"` : ''}>${meta}</div>` : ''}</div>${ICON.chev}</button>`;
const cloudCard = () => `<div class="card"><h3>Online backup</h3>${C
  ? `${cloudRow('cloudNow', 'Automatic backup is on', cloudLine(), 'cloud-line')}${cloudRow('cloudCopies', 'Go back to an earlier copy')}${cloudRow('cloudCode', 'Show recovery code')}${cloudRow('cloudOff', 'Turn off')}`
  : `${cloudRow('cloudSetup', 'Turn on automatic backup', 'Locked on this phone, then saved online')}${cloudRow('cloudJoin', 'Use a recovery code', 'Bring your data to this phone')}`}</div>`;
const codeBlock = c => `<div class="code" aria-label="Recovery code">${c.match(/.{4}/g).map(p => `<span>${p}</span>`).join('')}</div>`;

const CLOUD_ACT = {
  cloudSetup: () => {
    if (!hasData()) return toast('Add an account first', 'bad');
    newCode = makeCode();
    openSheet('Your recovery code', `<p class="answer mid" style="margin:8px 0 18px">Save this code somewhere safe, such as your password manager.</p>${codeBlock(newCode)}
      <div class="btns" style="margin-top:14px"><button class="btn" data-act="cloudCopy">Copy code</button></div>
      <p class="muted">It is the only key to your backup. Without it, nobody can open the online copy, not even you.</p>
      <div class="f" style="margin-top:20px"><label for="cloud-check">Type the last 4 characters to show you've saved it</label><input id="cloud-check" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="6"></div>
      <div class="btns"><button class="btn primary" data-act="cloudStart">Turn on backup</button></div>`);
  },
  cloudCopy: async () => { try { await navigator.clipboard.writeText(showCode(newCode || C.code)); toast('Code copied', 'done'); } catch { toast('Press and hold the code to copy it'); } },
  cloudStart: async () => {
    const box = $('#cloud-check');
    if (cleanCode(box.value) !== newCode.slice(-4)) { box.focus(); shake(box.closest('.f')); return toast("That doesn't match the code"); }
    C = { code: newCode, rev: 0, mark: '', at: '', state: 'waiting', device: hex(crypto.getRandomValues(new Uint8Array(8))) }; newCode = '';
    saveC(); closeSheet(); render(true);
    if (await pushBackup()) toast('Backup is on', 'done');
    else if (C?.state === 'waiting') toast("It will save once you're online");
  },
  cloudCode: () => { newCode = ''; openSheet('Your recovery code', `${codeBlock(C.code)}<div class="btns" style="margin-top:14px"><button class="btn primary" data-act="cloudCopy">Copy code</button></div><p class="muted">On a new phone, open Wealth, choose Use a recovery code and enter it. Keep it private: anyone with this code can open your backup.</p>`); },
  cloudJoin: () => openSheet('Use a recovery code', `<div class="f"><label for="cloud-code">Recovery code</label><textarea id="cloud-code" autocomplete="off" autocapitalize="characters" spellcheck="false" rows="2" placeholder="6 groups of 4 characters"></textarea></div>
      <div class="btns"><button class="btn primary" data-act="cloudRestore">Bring back my data</button></div>`),
  cloudRestore: async (_, b) => {
    const box = $('#cloud-code'), code = cleanCode(box.value), no = msg => { b.disabled = false; b.textContent = 'Bring back my data'; shake(box.closest('.f')); toast(msg); };
    if (code.length !== 24) return no('The code has 24 characters');
    if (hasData() && !confirm("Replace everything on this phone with your online copy?")) return;
    b.disabled = true; b.textContent = 'Opening your backup…';
    const r = await cloudCall(code, 'GET', '/copies/latest');
    if (r.status !== 200) return no(r.status === 404 ? 'No backup found for that code' : "Couldn't reach your backup. Try again.");
    let d; try { d = await unlock(r.data, r.key); } catch { return no("That backup couldn't be opened"); }
    C = { code, rev: r.rev, mark: '', at: r.at, state: 'ok', device: hex(crypto.getRandomValues(new Uint8Array(8))) };
    useData(d, 'Your data is back'); C.mark = await cloudMark(); saveC();
  },
  cloudNow: async () => {
    if (C.state === 'newer') return openSheet('Which one is right?', `<p class="answer mid" style="margin:8px 0 20px">Another phone saved changes after this one last did.</p>
      <div class="btns"><button class="btn primary" data-act="cloudTake">Use the online copy</button></div><div class="btns" style="margin-top:0"><button class="btn" data-act="cloudKeep">Keep what's on this phone</button></div>
      <p class="muted">Using the online copy drops this phone's changes since then. Keeping this phone's leaves the online one under earlier copies.</p>`);
    if (C.state === 'gone') { C.rev = 0; C.mark = ''; }
    toast(await pushBackup() ? 'Everything is saved online' : C?.state === 'waiting' ? "Can't reach it now. It will try again." : 'Online backup needs a look', C?.state === 'ok' ? 'done' : '');
  },
  cloudKeep: async () => { closeSheet(); if (await pushBackup({ force: true })) toast('This phone is now the latest copy', 'done'); },
  cloudTake: async () => {
    const r = await cloudCall(C.code, 'GET', '/copies/latest'); if (r.status !== 200) return toast("Couldn't reach your backup. Try again.");
    try { const d = await unlock(r.data, r.key); Object.assign(C, { rev: r.rev, at: r.at, state: 'ok' }); useData(d, 'Online copy opened'); C.mark = await cloudMark(); saveC(); } catch { toast("That copy couldn't be opened", 'bad'); }
  },
  cloudCopies: async () => {
    openSheet('Earlier copies', '<div class="empty" id="cloud-list">Looking…</div>');
    const r = await cloudCall(C.code, 'GET', '/copies'), box = $('#cloud-list'); if (!box) return;
    if (r.status !== 200) { box.textContent = "Couldn't reach your backup. Try again."; return; }
    box.outerHTML = r.copies.map((c, i) => `<button class="row" data-act="cloudOpen" data-id="${c.id}|${esc(c.at)}"><div class="main">${when(c.at).replace(/^t/, 'T')}</div><div class="val muted">${i ? '' : 'Latest'}</div>${ICON.chev}</button>`).join('')
      + '<p class="small muted" style="margin-top:18px">Older copies thin out to one a day, then one a month.</p>';
  },
  cloudOpen: async id => {
    const [n, at] = id.split('|');
    if (!confirm(`Go back to the copy from ${when(at)}? It replaces what's on this phone. Your current data stays under earlier copies.`)) return;
    if (await cloudMark() !== C.mark && !await pushBackup()) return toast('Your latest changes must save online first', 'bad');
    const r = await cloudCall(C.code, 'GET', '/copies/' + n); if (r.status !== 200) return toast("Couldn't reach that copy. Try again.");
    try { const d = await unlock(r.data, r.key); cloudFresh = true; useData(d, `Back to ${when(at)}`); } catch { toast("That copy couldn't be opened", 'bad'); }
  },
  cloudOff: () => openSheet('Turn off online backup', `<p class="answer mid" style="margin:8px 0 20px">Your data stays on this phone either way.</p>
      <div class="btns"><button class="btn" data-act="cloudStop">Turn off, keep online copies</button></div><div class="btns" style="margin-top:0"><button class="btn danger" data-act="cloudDelete">Turn off and delete them</button></div>
      <p class="muted">If you keep the copies, make sure you have your recovery code saved. It won't be on this phone any more.</p>`),
  cloudStop: () => { if (!confirm('Have you saved your recovery code? You need it to open the online copies.')) return; C = null; saveC(); closeSheet(); render(true); toast('Online backup is off'); },
  cloudDelete: async () => {
    if (!confirm('Delete every online copy? This cannot be undone.')) return;
    const r = await cloudCall(C.code, 'DELETE', '/backup');
    if (r.status !== 200 && r.status !== 404) return toast("Couldn't reach it, so nothing was deleted");
    C = null; saveC(); closeSheet(); render(true); toast('Online copies deleted', 'done');
  },
};
