/* PersoNotes : notes locales (IndexedDB) + import Google Keep + synchro dépôt GitHub privé et/ou dossier local. */
'use strict';

const APP_VERSION = '1.5.0';
const TRASH_DAYS = 30;
const COLORS = ['default', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'darkblue', 'purple', 'pink', 'brown', 'gray'];
const COLOR_NAMES = { default: 'Par défaut', red: 'Corail', orange: 'Pêche', yellow: 'Sable', green: 'Menthe', teal: 'Sauge', blue: 'Brume', darkblue: 'Orage', purple: 'Crépuscule', pink: 'Fleur', brown: 'Argile', gray: 'Craie' };
const KEEP_COLORS = { DEFAULT: 'default', RED: 'red', ORANGE: 'orange', YELLOW: 'yellow', GREEN: 'green', TEAL: 'teal', BLUE: 'blue', CERULEAN: 'darkblue', PURPLE: 'purple', PINK: 'pink', BROWN: 'brown', GRAY: 'gray' };

/* ---------- Utilitaires ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const debounce = (fn, ms) => { let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; d.flush = (...a) => { clearTimeout(t); fn(...a); }; return d; };
function hash(str) { // cyrb53
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
const rtf = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
function ago(ts) {
  if (!ts) return 'jamais';
  const s = (ts - Date.now()) / 1000, a = Math.abs(s);
  if (a < 45) return "à l'instant";
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  if (a < 86400 * 7) return rtf.format(Math.round(s / 86400), 'day');
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: new Date(ts).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
const fullDate = ts => new Date(ts).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
function highlight(htmlEscaped, q) {
  if (!q) return htmlEscaped;
  const re = new RegExp('(' + esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
  return htmlEscaped.replace(/(<[^>]+>)|([^<]+)/g, (m, tag, txt) => tag || txt.replace(re, '<mark>$1</mark>'));
}
function linkify(escaped) {
  return escaped.replace(/\b(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
}
const norm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/* ---------- IndexedDB ---------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('personotes', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('notes', { keyPath: 'id' });
        d.createObjectStore('files', { keyPath: 'id' });
        d.createObjectStore('meta');
      };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(store, mode);
      const s = t.objectStore(store);
      const out = fn(s);
      t.oncomplete = () => res(out && 'result' in out ? out.result : out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error);
    });
  },
  all(store) { return this.tx(store, 'readonly', s => s.getAll()); },
  get(store, key) { return this.tx(store, 'readonly', s => s.get(key)); },
  put(store, val, key) { return this.tx(store, 'readwrite', s => s.put(val, key)); },
  del(store, key) { return this.tx(store, 'readwrite', s => s.delete(key)); },
  putMany(store, vals) { return this.tx(store, 'readwrite', s => { vals.forEach(v => s.put(v)); }); },
};

/* ---------- État ---------- */
const S = {
  notes: new Map(),
  labels: [],
  tombstones: {}, // id -> ms
  settings: { theme: 'auto', layout: 'grid', autoSync: true, checkedBottom: true },
  view: { type: 'notes', label: null },
  query: '',
  dir: null,
  dirOk: false,
  gh: null,
  crypto: null,
  dav: null,
  sync: { last: 0, state: 'off', running: false, again: false, msg: '' },
  editing: null,
  urls: new Map(),
};
const saveMeta = (k, v) => DB.put('meta', v, k);

async function persist(note) {
  S.notes.set(note.id, note);
  await DB.put('notes', note);
  markDirty();
}
async function removeNote(id) {
  S.notes.delete(id);
  S.tombstones[id] = Date.now();
  await DB.del('notes', id);
  await saveMeta('tombstones', S.tombstones);
  markDirty();
}
function newNote(extra = {}) {
  const now = Date.now();
  return { id: uid(), title: '', text: '', kind: 'text', items: [], color: 'default', pinned: false, archived: false, trashed: false, trashedAt: 0, labels: [], images: [], created: now, updated: now, sync: null, ...extra };
}
const isEmpty = n => !n.title.trim() && !n.text.trim() && !n.items.some(i => i.text.trim()) && !n.images.length;

async function fileURL(id) {
  if (S.urls.has(id)) return S.urls.get(id);
  const f = await DB.get('files', id);
  if (!f) return '';
  const u = URL.createObjectURL(f.blob);
  S.urls.set(id, u);
  return u;
}
async function addImageFile(blob, name) {
  const ext = (name && name.includes('.') ? name.split('.').pop() : (blob.type.split('/')[1] || 'jpg')).toLowerCase().replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '');
  const id = uid() + '.' + ext;
  await DB.put('files', { id, blob, type: blob.type || 'image/' + ext });
  return id;
}

/* ---------- Thème ---------- */
const mq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const t = S.settings.theme === 'auto' ? (mq.matches ? 'dark' : 'light') : S.settings.theme;
  document.documentElement.dataset.theme = t;
  $$('#themeSeg button').forEach(b => b.classList.toggle('on', b.dataset.theme === S.settings.theme));
}
mq.addEventListener('change', applyTheme);

/* ---------- Rendu ---------- */
const orderKey = n => (typeof n.order === 'number' ? n.order : n.created);
function visibleNotes() {
  const q = norm(S.query.trim());
  const v = S.view;
  let arr = [...S.notes.values()].filter(n => {
    if (v.type === 'trash') return n.trashed;
    if (n.trashed) return false;
    if (q) return true;
    if (v.type === 'archive') return n.archived;
    if (v.type === 'label') return !n.archived && n.labels.includes(v.label);
    return !n.archived;
  });
  if (q) arr = arr.filter(n => norm([n.title, n.text, ...n.items.map(i => i.text), ...n.labels].join('\n')).includes(q));
  return arr.sort((a, b) => orderKey(b) - orderKey(a));
}

const ICONS = {
  pin: '<svg viewBox="0 0 24 24"><path d="M9 4h6l-1 6 4 4H6l4-4z"/><path d="M12 14v7"/></svg>',
  palette: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.7-.8 1.7-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.7 1.7-1.7H16a5 5 0 0 0 5-5c0-4-4-7.2-9-7.2z"/><circle cx="7.5" cy="11.5" r="1"/><circle cx="10" cy="7.5" r="1"/><circle cx="14.5" cy="7.5" r="1"/></svg>',
  archive: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4"/></svg>',
  unarchive: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M12 18v-6M9.5 14.5 12 12l2.5 2.5"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  restore: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>',
  forever: '<svg viewBox="0 0 24 24"><path d="M4 7h16M6 7l1 13h10l1-13M9 7V4h6v3M10 11l4 5M14 11l-4 5"/></svg>',
  label: '<svg viewBox="0 0 24 24"><path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="7.5" cy="7.5" r="1.3"/></svg>',
  image: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/></svg>',
  check: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="m8 12 3 3 5-6"/></svg>',
  text: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  drag: '<svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  share: '<svg viewBox="0 0 24 24"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>',
  ban: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/></svg>',
};

function cardHTML(n) {
  const q = S.query.trim();
  const inTrash = n.trashed;
  let body = '';
  if (n.title) body += `<h3 class="card-title">${highlight(esc(n.title), q)}</h3>`;
  if (n.kind === 'list') {
    const li = i => `<li data-item="${i.id}"${i.checked ? ' class="done"' : ''}><span class="box" role="checkbox" aria-checked="${i.checked}" tabindex="-1"></span><span>${highlight(esc(i.text), q)}</span></li>`;
    let list, rest = 0;
    if (S.settings.checkedBottom) {
      const open = n.items.filter(i => !i.checked), done = n.items.filter(i => i.checked);
      const o = open.slice(0, 10), d = done.slice(0, Math.max(0, 12 - o.length));
      list = [...o, ...d]; rest = n.items.length - list.length;
    } else { list = n.items.slice(0, 12); rest = n.items.length - list.length; }
    body += '<ul class="card-list">' + list.map(li).join('');
    if (rest > 0) body += `<li class="more">+ ${rest} élément(s)</li>`;
    body += '</ul>';
  } else if (n.text) {
    const short = n.text.length < 600 && n.text.split('\n').length < 14;
    const big = !n.title && n.text.length < 60 && !n.images.length;
    body += `<div class="card-text${short ? ' short' : ''}"${big ? ' style="font-size:20px;line-height:1.35"' : ''}>${highlight(linkify(esc(n.text)), q)}</div>`;
  }
  const chips = n.labels.map(l => `<span class="chip">${esc(l)}</span>`).join('');
  const actions = inTrash
    ? `<button class="icon-btn sm" data-act="restore" title="Restaurer">${ICONS.restore}</button><button class="icon-btn sm" data-act="forever" title="Supprimer définitivement">${ICONS.forever}</button>`
    : `<button class="icon-btn sm" data-act="color" title="Couleur">${ICONS.palette}</button>
       <button class="icon-btn sm" data-act="labels" title="Libellés">${ICONS.label}</button>
       <button class="icon-btn sm" data-act="archive" title="${n.archived ? 'Désarchiver' : 'Archiver'}">${n.archived ? ICONS.unarchive : ICONS.archive}</button>
       <button class="icon-btn sm" data-act="trash" title="Supprimer">${ICONS.trash}</button>`;
  return `<article class="card" tabindex="0" data-id="${n.id}" data-color="${n.color}">
    ${n.images.length ? `<div class="card-img">${n.images.slice(0, 4).map(f => `<img data-file="${esc(f)}" alt="" loading="lazy">`).join('')}</div>` : ''}
    ${body || chips ? `<div class="card-body">${body || ''}</div>` : '<div class="card-body"></div>'}
    ${chips ? `<div class="card-chips">${chips}</div>` : ''}
    ${inTrash ? `<div class="card-meta">Supprimée ${ago(n.trashedAt)}</div>` : ''}
    ${inTrash ? '' : `<button class="icon-btn sm pin-btn${n.pinned ? ' on' : ''}" data-act="pin" title="${n.pinned ? 'Désépingler' : 'Épingler'}">${ICONS.pin}</button>`}
    <div class="card-actions">${actions}</div>
  </article>`;
}

function emptyHTML() {
  const v = S.view;
  if (S.query) return `${ICONS.ban}<h3>Aucun résultat</h3><p>Rien ne correspond à "${esc(S.query)}".</p>`;
  if (v.type === 'trash') return `${ICONS.trash}<h3>La corbeille est vide</h3><p>Les notes supprimées y restent ${TRASH_DAYS} jours.</p>`;
  if (v.type === 'archive') return `${ICONS.archive}<h3>Aucune note archivée</h3><p>Archive une note pour la ranger sans la supprimer.</p>`;
  if (v.type === 'label') return `${ICONS.label}<h3>Aucune note avec ce libellé</h3>`;
  return `<svg viewBox="0 0 24 24"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/></svg>
    <h3>Tes notes apparaîtront ici</h3><p>Crée ta première note, ou importe celles de Google Keep.</p>
    <button class="btn primary" id="emptyImport">Importer depuis Google Keep</button>`;
}

function render() {
  const notes = visibleNotes();
  const v = S.view;
  const pinned = v.type === 'trash' || S.query ? [] : notes.filter(n => n.pinned);
  const others = v.type === 'trash' || S.query ? notes : notes.filter(n => !n.pinned);
  $('#pinnedNotes').innerHTML = pinned.map(cardHTML).join('');
  $('#otherNotes').innerHTML = others.map(cardHTML).join('');
  $('#pinnedSection').hidden = !pinned.length;
  $('#othersSection').hidden = !others.length;
  $('#othersTitle').hidden = !pinned.length;
  $('#othersTitle').textContent = 'Autres';
  $('#emptyState').hidden = notes.length > 0;
  if (!notes.length) $('#emptyState').innerHTML = emptyHTML();
  $('#composerWrap').hidden = v.type === 'trash' || v.type === 'archive';

  let head = '';
  if (S.query) head = `<div><h1>Recherche</h1><p>${notes.length} résultat(s)</p></div>`;
  else if (v.type === 'trash') head = `<div><h1>Corbeille</h1><p>Vidée automatiquement après ${TRASH_DAYS} jours.</p></div>${notes.length ? '<button class="btn ghost danger" id="emptyTrash">Vider la corbeille</button>' : ''}`;
  else if (v.type === 'archive') head = `<div><h1>Archives</h1></div>`;
  else if (v.type === 'label') head = `<div><h1>${esc(v.label)}</h1></div>`;
  $('#viewHead').innerHTML = head;

  if (S.editing) { const c = $(`.card[data-id="${S.editing.id}"]`); if (c) c.classList.add('editing'); }
  $$('.card img[data-file]').forEach(async img => { img.src = await fileURL(img.dataset.file); });
  renderNav();
}

function renderNav() {
  const v = S.view;
  $$('.nav-item[data-view]').forEach(a => a.classList.toggle('active', !S.query && a.dataset.view === v.type));
  const counts = {};
  for (const n of S.notes.values()) if (!n.trashed && !n.archived) n.labels.forEach(l => counts[l] = (counts[l] || 0) + 1);
  $('#labelNav').innerHTML = S.labels.map(l => `<a class="nav-item${!S.query && v.type === 'label' && v.label === l ? ' active' : ''}" data-label="${esc(l)}">${ICONS.label}<span>${esc(l)}</span><span class="count">${counts[l] || ''}</span></a>`).join('')
    || '<div class="muted" style="padding:4px 22px;font-size:13px">Aucun libellé</div>';
  renderSyncStatus();
}

function renderSyncStatus() {
  const dot = $('#syncDot'), sy = S.sync;
  dot.className = 'dot ' + (!syncConfigured() ? 'off' : sy.state);
  $('#syncBtn').classList.toggle('spin', sy.running);
  const targets = [S.gh ? 'GitHub' : '', S.dav ? 'kDrive' : '', S.dir ? 'dossier' : ''].filter(Boolean).join(' + ');
  let foot;
  if (!targets) foot = 'Synchro : non configurée';
  else if (sy.state === 'err') foot = 'Synchro (' + targets + ') : ' + esc(sy.msg);
  else if (S.dir && !S.dirOk && !hasRelay()) foot = 'Dossier : clique sur ⟳ pour réautoriser';
  else foot = 'Synchro ' + targets + ' · ' + ago(sy.last) + (S.dir && !S.dirOk ? ' (dossier à réautoriser : ⟳)' : '');
  $('#sidebarFoot').innerHTML = foot;
  $('#syncBtn').title = foot.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"');
}

/* ---------- Navigation ---------- */
function setView(type, label = null) {
  S.view = { type, label };
  S.query = ''; $('#search').value = '';
  closeSidebar();
  render();
  window.scrollTo({ top: 0 });
}
function closeSidebar() { $('#sidebar').classList.remove('open'); $('#scrim').classList.remove('open'); }

/* ---------- Snackbar ---------- */
let snackTimer;
function snack(text, action, fn) {
  const sb = $('#snackbar');
  $('#snackText').textContent = text;
  const b = $('#snackAction');
  b.textContent = action || '';
  b.onclick = () => { sb.hidden = true; fn && fn(); };
  sb.hidden = false;
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => sb.hidden = true, action ? 6000 : 3500);
}

/* ---------- Actions sur notes ---------- */
async function update(n, patch, { touch = true } = {}) {
  Object.assign(n, patch);
  if (touch) n.updated = Date.now();
  await persist(n);
}
async function act(n, what) {
  const before = structuredClone(n);
  const undo = async () => { await persist(before); render(); if (S.editing?.id === n.id) Editor.load(before); };
  switch (what) {
    case 'pin': await update(n, { pinned: !n.pinned, archived: n.pinned ? n.archived : false }); break;
    case 'archive': await update(n, { archived: !n.archived, pinned: false }); snack(n.archived ? 'Note archivée' : 'Note désarchivée', 'Annuler', undo); break;
    case 'trash': await update(n, { trashed: true, trashedAt: Date.now(), pinned: false }); snack('Note placée dans la corbeille', 'Annuler', undo); break;
    case 'restore': await update(n, { trashed: false, trashedAt: 0 }); snack('Note restaurée'); break;
    case 'forever':
      if (!confirm('Supprimer définitivement cette note ?')) return;
      await removeNote(n.id); snack('Note supprimée définitivement'); break;
    case 'copy': {
      const c = newNote({ ...structuredClone(n), id: uid(), created: Date.now(), updated: Date.now(), sync: null, pinned: false, title: n.title });
      await persist(c); snack('Copie créée'); break;
    }
  }
  render();
}

/* ---------- Popovers ---------- */
let popClose = null;
function openPopover(anchor, html, onMount) {
  const p = $('#popover');
  p.innerHTML = html;
  p.hidden = false;
  const r = anchor.getBoundingClientRect();
  const pw = p.offsetWidth, ph = p.offsetHeight;
  let left = Math.min(Math.max(8, r.left), innerWidth - pw - 8);
  let top = r.bottom + 6;
  if (top + ph > innerHeight - 8) top = Math.max(8, r.top - ph - 6);
  p.style.left = left + 'px'; p.style.top = top + 'px';
  onMount && onMount(p);
  setTimeout(() => {
    const h = e => { if (!p.contains(e.target)) closePopover(); };
    document.addEventListener('pointerdown', h, true);
    popClose = () => document.removeEventListener('pointerdown', h, true);
  });
}
function closePopover() { $('#popover').hidden = true; popClose && popClose(); popClose = null; }

function colorPopover(anchor, n, after) {
  openPopover(anchor, `<div class="swatches">${COLORS.map(c => `<button class="swatch${n.color === c ? ' sel' : ''}" data-color="${c}" title="${COLOR_NAMES[c]}">${c === 'default' ? ICONS.ban : ''}</button>`).join('')}</div>`, p => {
    p.onclick = async e => {
      const b = e.target.closest('.swatch'); if (!b) return;
      await update(n, { color: b.dataset.color });
      $$('.swatch', p).forEach(s => s.classList.toggle('sel', s === b));
      after && after(); render();
    };
  });
}

function labelPopover(anchor, n, after) {
  const draw = (p, filter = '') => {
    const f = norm(filter);
    const list = S.labels.filter(l => norm(l).includes(f));
    $('.label-pick', p).innerHTML = list.map(l => `<label><input type="checkbox" value="${esc(l)}"${n.labels.includes(l) ? ' checked' : ''}> ${esc(l)}</label>`).join('')
      + (filter.trim() && !S.labels.some(l => norm(l) === f) ? `<button class="menu-item" data-create="${esc(filter.trim())}">${ICONS.plus} Créer "${esc(filter.trim())}"</button>` : '');
  };
  openPopover(anchor, `<div style="font-size:13px;font-weight:600;padding:2px 4px 6px">Libellés de la note</div><input class="input" placeholder="Rechercher ou créer"><div class="label-pick"></div>`, p => {
    const inp = $('input.input', p);
    draw(p);
    inp.focus();
    inp.oninput = () => draw(p, inp.value);
    const create = async name => {
      await ensureLabels([name]);
      await update(n, { labels: [...new Set([...n.labels, name])] });
      inp.value = ''; draw(p); after && after(); render();
    };
    inp.onkeydown = e => { if (e.key === 'Enter' && inp.value.trim()) { e.preventDefault(); const m = S.labels.find(l => norm(l) === norm(inp.value.trim())); m ? toggle(m, !n.labels.includes(m)) : create(inp.value.trim()); } };
    const toggle = async (l, on) => { await update(n, { labels: on ? [...new Set([...n.labels, l])] : n.labels.filter(x => x !== l) }); draw(p, inp.value); after && after(); render(); };
    p.onchange = e => { if (e.target.type === 'checkbox') toggle(e.target.value, e.target.checked); };
    p.onclick = e => { const b = e.target.closest('[data-create]'); if (b) create(b.dataset.create); };
  });
}

/* ---------- Éditeur ---------- */
const Editor = {
  n: null, isNew: false, showDone: false,
  open(n, isNew = false, focus = 'body') {
    this.n = n; this.isNew = isNew; this.showDone = true;
    S.editing = n;
    $('#editorOverlay').hidden = false;
    document.body.style.overflow = 'hidden';
    history.pushState({ editor: true }, '');
    this.load(n);
    $(`.card[data-id="${n.id}"]`)?.classList.add('editing');
    setTimeout(() => {
      if (focus === 'title') $('.editor-title')?.focus();
      else if (n.kind === 'list') { const t = $$('.li-row:not(.done) .li-text'); (t[t.length - 1] || $('.editor-title')).focus(); }
      else { const b = $('.editor-body'); if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); } }
    }, 30);
  },
  load(n) {
    this.n = n; S.editing = n;
    const ed = $('#editor');
    ed.dataset.color = n.color;
    const t = n.trashed;
    ed.innerHTML = `
      <div class="editor-scroll">
        ${n.images.length ? `<div class="editor-imgs">${n.images.map(f => `<div class="img-wrap"><img data-file="${esc(f)}" alt="">${t ? '' : `<button class="icon-btn sm img-del" data-del-img="${esc(f)}" title="Retirer l'image">${ICONS.trash}</button>`}</div>`).join('')}</div>` : ''}
        <div class="editor-head">
          <textarea class="editor-title" rows="1" placeholder="Titre" ${t ? 'readonly' : ''}>${esc(n.title)}</textarea>
          ${t ? '' : `<button class="icon-btn pin-toggle ${n.pinned ? 'active' : ''}" title="${n.pinned ? 'Désépingler' : 'Épingler'}">${n.pinned ? ICONS.pin.replace('<path d="M9', '<path fill="currentColor" d="M9') : ICONS.pin}</button>`}
        </div>
        ${n.kind === 'list' ? '<div class="editor-list"></div>' : `<textarea class="editor-body" placeholder="Créer une note…" ${t ? 'readonly' : ''}>${esc(n.text)}</textarea>`}
        <div class="editor-chips card-chips">${n.labels.map(l => `<span class="chip">${esc(l)}</span>`).join('')}</div>
        <div class="editor-meta" title="Créée le ${fullDate(n.created)}">Modifiée ${ago(n.updated)}</div>
      </div>
      <div class="editor-bar">
        ${t ? `<button class="icon-btn" data-e="restore" title="Restaurer">${ICONS.restore}</button><button class="icon-btn" data-e="forever" title="Supprimer définitivement">${ICONS.forever}</button>` : `
        <button class="icon-btn" data-e="color" title="Couleur">${ICONS.palette}</button>
        <button class="icon-btn" data-e="image" title="Ajouter une image">${ICONS.image}</button>
        <button class="icon-btn" data-e="labels" title="Libellés">${ICONS.label}</button>
        <button class="icon-btn" data-e="kind" title="${n.kind === 'list' ? 'Convertir en texte' : 'Convertir en liste'}">${n.kind === 'list' ? ICONS.text : ICONS.check}</button>
        <button class="icon-btn" data-e="archive" title="${n.archived ? 'Désarchiver' : 'Archiver'}">${n.archived ? ICONS.unarchive : ICONS.archive}</button>
        <button class="icon-btn" data-e="more" title="Plus">${ICONS.more}</button>`}
        <span class="spacer"></span>
        <button class="btn ghost" data-e="close">Fermer</button>
      </div>`;
    if (n.kind === 'list') this.renderList();
    $$('img[data-file]', ed).forEach(async img => { img.src = await fileURL(img.dataset.file); });
    $$('textarea', ed).forEach(autoGrow);
  },
  renderList(focusId, caretEnd = true) {
    const n = this.n, box = $('.editor-list');
    if (!box) return;
    const ro = n.trashed ? 'readonly' : '';
    const row = i => `<div class="li-row${i.checked ? ' done' : ''}" data-id="${i.id}">
      <span class="handle" ${ro ? 'style="visibility:hidden"' : ''} title="Glisser pour déplacer">${ICONS.drag}</span>
      <input type="checkbox" ${i.checked ? 'checked' : ''} ${ro ? 'disabled' : ''} aria-label="Cocher">
      <textarea class="li-text" rows="1" ${ro}>${esc(i.text)}</textarea>
      ${ro ? '' : `<button class="icon-btn sm li-del" title="Supprimer l'élément">${ICONS.x}</button>`}
    </div>`;
    const add = ro ? '' : `<div class="li-add">${ICONS.plus}<span>Élément de liste</span></div>`;
    if (S.settings.checkedBottom) {
      const open = n.items.filter(i => !i.checked), done = n.items.filter(i => i.checked);
      box.innerHTML = open.map(row).join('') + add
        + (done.length ? `<div class="done-sep"></div><button class="done-toggle${this.showDone ? ' open' : ''}">${ICONS.chev}${done.length} élément(s) coché(s)</button><div class="done-group">${this.showDone ? done.map(row).join('') : ''}</div>` : '');
    } else box.innerHTML = n.items.map(row).join('') + add;
    $$('textarea', box).forEach(autoGrow);
    if (focusId) {
      const t = $(`.li-row[data-id="${focusId}"] .li-text`, box);
      if (t) { t.focus(); const p = caretEnd ? t.value.length : 0; t.setSelectionRange(p, p); }
    }
  },
  save: debounce(async function () {
    const n = Editor.n; if (!n) return;
    if (Editor.isNew && isEmpty(n)) return;
    Editor.isNew = false;
    n.updated = Date.now();
    await persist(n);
    const m = $('.editor-meta'); if (m) m.textContent = 'Modifiée ' + ago(n.updated);
  }, 350),
  async close() {
    if (!this.n) return;
    const n = this.n;
    this.save.flush();
    closePopover();
    $('#editorOverlay').hidden = true;
    document.body.style.overflow = '';
    S.editing = null; this.n = null;
    if (isEmpty(n) && !n.trashed) {
      if (S.notes.has(n.id)) { await DB.del('notes', n.id); S.notes.delete(n.id); if (n.sync) { S.tombstones[n.id] = Date.now(); await saveMeta('tombstones', S.tombstones); } }
      if (!this.isNew) snack('Note vide supprimée');
    }
    n.items = n.items.filter(i => i.text.trim() || n.kind !== 'list');
    if (S.notes.has(n.id)) await DB.put('notes', n);
    render();
    if (history.state?.editor) history.back();
  },
};

function autoGrow(t) { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }

function wireEditor() {
  const ed = $('#editor');
  ed.addEventListener('input', e => {
    const n = Editor.n; if (!n) return;
    const t = e.target;
    if (t.tagName === 'TEXTAREA') autoGrow(t);
    if (t.classList.contains('editor-title')) n.title = t.value;
    else if (t.classList.contains('editor-body')) n.text = t.value;
    else if (t.classList.contains('li-text')) {
      const id = t.closest('.li-row').dataset.id;
      const it = n.items.find(i => i.id === id);
      if (t.value.includes('\n')) { // collage multi-lignes
        const parts = t.value.split('\n');
        it.text = parts.shift();
        const idx = n.items.indexOf(it);
        const add = parts.filter(p => p.trim()).map(p => ({ id: uid(), text: p.replace(/^\s*[-*•]\s*(\[[ xX]\]\s*)?/, ''), checked: false }));
        n.items.splice(idx + 1, 0, ...add);
        Editor.renderList(add.length ? add[add.length - 1].id : it.id);
      } else it.text = t.value;
    }
    Editor.save();
  });
  ed.addEventListener('change', e => {
    const n = Editor.n;
    if (e.target.type === 'checkbox' && n) {
      const id = e.target.closest('.li-row').dataset.id;
      const it = n.items.find(i => i.id === id);
      it.checked = e.target.checked;
      Editor.renderList(); Editor.save();
    }
  });
  ed.addEventListener('keydown', e => {
    const n = Editor.n; if (!n) return;
    const t = e.target;
    if (t.classList.contains('editor-title') && e.key === 'Enter') {
      e.preventDefault();
      if (n.kind === 'list') { const f = $('.li-row:not(.done) .li-text'); f ? f.focus() : addItem(); }
      else $('.editor-body')?.focus();
    }
    if (t.classList.contains('li-text')) {
      const id = t.closest('.li-row').dataset.id;
      const idx = n.items.findIndex(i => i.id === id);
      if (e.key === 'Enter') {
        e.preventDefault();
        const it = n.items[idx];
        const before = t.value.slice(0, t.selectionStart), after = t.value.slice(t.selectionEnd);
        it.text = before;
        const ni = { id: uid(), text: after, checked: false };
        n.items.splice(idx + 1, 0, ni);
        Editor.renderList(ni.id, false); Editor.save();
      } else if (e.key === 'Backspace' && t.selectionStart === 0 && t.selectionEnd === 0) {
        e.preventDefault();
        const it = n.items[idx];
        const prevs = n.items.slice(0, idx).filter(i => i.checked === it.checked);
        const prev = prevs[prevs.length - 1];
        if (!prev && it.text) return;
        n.items.splice(idx, 1);
        if (prev) { const len = prev.text.length; prev.text += it.text; Editor.renderList(prev.id); const pt = $(`.li-row[data-id="${prev.id}"] .li-text`); pt.setSelectionRange(len, len); }
        else Editor.renderList();
        Editor.save();
      } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey) {
        const rows = $$('.li-row .li-text');
        const i = rows.indexOf(t);
        const atEdge = e.key === 'ArrowUp' ? t.selectionStart === 0 : t.selectionEnd === t.value.length;
        if (atEdge && rows[i + (e.key === 'ArrowUp' ? -1 : 1)]) { e.preventDefault(); rows[i + (e.key === 'ArrowUp' ? -1 : 1)].focus(); }
      }
    }
  });
  const addItem = () => { const n = Editor.n; const ni = { id: uid(), text: '', checked: false }; const lastOpen = n.items.map(i => !i.checked).lastIndexOf(true); n.items.splice(lastOpen + 1, 0, ni); Editor.renderList(ni.id); };
  ed.addEventListener('click', async e => {
    const n = Editor.n; if (!n) return;
    if (e.target.closest('.li-add')) return addItem();
    if (e.target.closest('.done-toggle')) { Editor.showDone = !Editor.showDone; return Editor.renderList(); }
    const del = e.target.closest('.li-del');
    if (del) { const id = del.closest('.li-row').dataset.id; n.items = n.items.filter(i => i.id !== id); Editor.renderList(); return Editor.save(); }
    const di = e.target.closest('[data-del-img]');
    if (di) { n.images = n.images.filter(f => f !== di.dataset.delImg); Editor.save(); return Editor.load(n); }
    const img = e.target.closest('.editor-imgs img');
    if (img) { const lb = document.createElement('div'); lb.className = 'lightbox'; lb.innerHTML = `<img src="${img.src}" alt="">`; lb.onclick = () => lb.remove(); document.body.append(lb); return; }
    if (e.target.closest('.pin-toggle')) { n.pinned = !n.pinned; if (n.pinned) n.archived = false; Editor.save(); return Editor.load(n); }
    const b = e.target.closest('[data-e]'); if (!b) return;
    switch (b.dataset.e) {
      case 'close': return Editor.close();
      case 'color': return colorPopover(b, n, () => { $('#editor').dataset.color = n.color; });
      case 'labels': return labelPopover(b, n, () => { $('.editor-chips').innerHTML = n.labels.map(l => `<span class="chip">${esc(l)}</span>`).join(''); });
      case 'image': return pickImages(async files => { for (const f of files) n.images.push(await addImageFile(f, f.name)); Editor.isNew = false; await update(n, {}); Editor.load(n); });
      case 'kind':
        if (n.kind === 'list') { n.text = n.items.map(i => i.text).filter(Boolean).join('\n'); n.items = []; n.kind = 'text'; }
        else { n.items = n.text.split('\n').filter(l => l.trim()).map(l => ({ id: uid(), text: l.replace(/^\s*[-*•]\s*/, ''), checked: false })); n.text = ''; n.kind = 'list'; }
        Editor.save(); return Editor.load(n);
      case 'archive': await Editor.close(); return act(n, 'archive');
      case 'restore': await act(n, 'restore'); return Editor.load(n);
      case 'forever': await Editor.close(); return act(n, 'forever');
      case 'more':
        return openPopover(b, `<button class="menu-item" data-m="trash">${ICONS.trash} Supprimer la note</button><button class="menu-item" data-m="copy">${ICONS.copy} Créer une copie</button><button class="menu-item" data-m="clip">${ICONS.share} Copier le texte</button>${n.kind === 'list' ? `<button class="menu-item" data-m="uncheck">${ICONS.check} Décocher tout</button><button class="menu-item" data-m="purge">${ICONS.x} Supprimer les éléments cochés</button>` : ''}`, p => {
          p.onclick = async ev => {
            const m = ev.target.closest('[data-m]')?.dataset.m; if (!m) return;
            closePopover();
            if (m === 'trash') { await Editor.close(); act(n, 'trash'); }
            if (m === 'copy') { await Editor.close(); act(n, 'copy'); }
            if (m === 'clip') { await navigator.clipboard.writeText([n.title, n.kind === 'list' ? n.items.map(i => (i.checked ? '☑ ' : '☐ ') + i.text).join('\n') : n.text].filter(Boolean).join('\n\n')); snack('Texte copié'); }
            if (m === 'uncheck') { n.items.forEach(i => i.checked = false); Editor.renderList(); Editor.save(); }
            if (m === 'purge') { n.items = n.items.filter(i => !i.checked); Editor.renderList(); Editor.save(); }
          };
        });
    }
  });
  // Glisser-déposer des éléments de liste (poignée, souris ou doigt)
  let drag = null;
  ed.addEventListener('pointerdown', e => {
    const h = e.target.closest('.handle'); if (!h || !Editor.n || Editor.n.trashed) return;
    const row = h.closest('.li-row'); drag = row; row.classList.add('dragging');
    h.setPointerCapture(e.pointerId); e.preventDefault();
  });
  ed.addEventListener('pointermove', e => {
    if (!drag) return;
    const list = $('.editor-list');
    const bottomMode = S.settings.checkedBottom;
    const inDone = bottomMode && drag.classList.contains('done');
    const group = inDone ? $('.done-group', list) : list;
    const rows = $$('.li-row', group).filter(r => r !== drag && (!bottomMode || r.classList.contains('done') === inDone));
    const after = rows.find(r => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
    if (after) group.insertBefore(drag, after);
    else if (inDone) group.append(drag);
    else list.insertBefore(drag, $('.li-add', list) || null);
    const sc = $('.editor-scroll'), b = sc.getBoundingClientRect(); // défilement automatique près des bords
    if (e.clientY < b.top + 50) sc.scrollTop -= 14; else if (e.clientY > b.bottom - 50) sc.scrollTop += 14;
  });
  const endDrag = () => {
    if (!drag) return;
    drag.classList.remove('dragging');
    const n = Editor.n;
    const ids = $$('.editor-list .li-row').map(r => r.dataset.id);
    const seen = new Set(ids);
    n.items = [...ids.map(id => n.items.find(i => i.id === id)), ...n.items.filter(i => !seen.has(i.id))];
    drag = null; Editor.save();
  };
  ed.addEventListener('pointerup', endDrag);
  ed.addEventListener('pointercancel', endDrag);
  $('#editorOverlay').addEventListener('pointerdown', e => { if (e.target.id === 'editorOverlay') Editor.close(); });
  window.addEventListener('popstate', () => { if (S.editing) Editor.close(); });
}

function pickImages(cb) {
  const inp = $('#imageInput');
  inp.value = '';
  inp.onchange = () => inp.files.length && cb([...inp.files]);
  inp.click();
}

function startNew(kind = 'text', opts = {}) {
  const n = newNote({ kind, labels: S.view.type === 'label' ? [S.view.label] : [], items: kind === 'list' ? [{ id: uid(), text: '', checked: false }] : [], ...opts });
  Editor.open(n, true, kind === 'list' ? 'list' : 'body');
}

/* ---------- Libellés (gestion) ---------- */
function renderLabelsPanel() {
  $('#labelsList').innerHTML = S.labels.map(l => `<div class="label-row" data-l="${esc(l)}">${ICONS.label}<input class="input" value="${esc(l)}" maxlength="50"><button class="icon-btn sm" data-del title="Supprimer le libellé">${ICONS.trash}</button></div>`).join('') || '<p class="muted">Aucun libellé pour l\'instant.</p>';
}
async function renameLabel(oldL, newL) {
  newL = newL.trim();
  if (!newL || newL === oldL) return;
  const merge = S.labels.includes(newL);
  S.labels = S.labels.filter(l => l !== oldL);
  S.tombstones['#' + oldL] = Date.now(); delete S.tombstones['#' + newL]; await saveMeta('tombstones', S.tombstones);
  if (!merge) S.labels.push(newL);
  S.labels.sort((a, b) => a.localeCompare(b, 'fr'));
  await saveMeta('labels', S.labels);
  for (const n of S.notes.values()) if (n.labels.includes(oldL)) await update(n, { labels: [...new Set(n.labels.map(l => l === oldL ? newL : l))] });
  if (S.view.label === oldL) S.view.label = newL;
  render(); renderLabelsPanel();
}
async function deleteLabel(l) {
  if (!confirm(`Supprimer le libellé "${l}" ? Les notes ne seront pas supprimées.`)) return;
  S.labels = S.labels.filter(x => x !== l);
  await saveMeta('labels', S.labels);
  S.tombstones['#' + l] = Date.now(); await saveMeta('tombstones', S.tombstones); markDirty();
  for (const n of S.notes.values()) if (n.labels.includes(l)) await update(n, { labels: n.labels.filter(x => x !== l) });
  if (S.view.label === l) S.view = { type: 'notes' };
  render(); renderLabelsPanel();
}
async function ensureLabels(names) {
  let ch = false;
  for (const l of names) {
    if (l && S.tombstones['#' + l]) { delete S.tombstones['#' + l]; await saveMeta('tombstones', S.tombstones); }
    if (l && !S.labels.includes(l)) { S.labels.push(l); ch = true; }
  }
  if (ch) { S.labels.sort((a, b) => a.localeCompare(b, 'fr')); await saveMeta('labels', S.labels); }
}

/* ---------- Import Google Keep ---------- */
const Keep = {
  // entries: [{path, read: async (type)=> text|blob}]
  async run(entries, report) {
    const jsons = entries.filter(e => /\.json$/i.test(e.path) && !/\/?(Labels|archive_browser)\b/i.test(e.path));
    const byName = new Map(), byStem = new Map();
    for (const e of entries) {
      const base = e.path.split('/').pop();
      byName.set(base.toLowerCase(), e);
      byStem.set(base.replace(/\.[^.]+$/, '').toLowerCase(), e);
    }
    const labelsTxt = entries.find(e => /(^|\/)Labels\.txt$/i.test(e.path));
    if (labelsTxt) await ensureLabels((await labelsTxt.read('string')).split(/\r?\n/).map(s => s.trim()).filter(Boolean));

    let ok = 0, skipped = 0, failed = 0, imgs = 0, missingImgs = 0;
    const batch = [];
    for (let k = 0; k < jsons.length; k++) {
      const e = jsons[k];
      report(k, jsons.length);
      let j;
      try { j = JSON.parse(await e.read('string')); } catch { failed++; continue; }
      if (!('textContent' in j || 'listContent' in j || 'title' in j)) { skipped++; continue; }
      const created = Math.round((j.createdTimestampUsec || j.userEditedTimestampUsec || Date.now() * 1000) / 1000);
      const updated = Math.round((j.userEditedTimestampUsec || j.createdTimestampUsec || Date.now() * 1000) / 1000);
      const id = 'k' + hash(e.path.split('/').pop() + '|' + created);
      if (S.notes.has(id) || S.tombstones[id]) { skipped++; continue; }
      const n = newNote({
        id, created, updated,
        title: j.title || '',
        color: KEEP_COLORS[j.color] || 'default',
        pinned: !!j.isPinned, archived: !!j.isArchived,
        trashed: !!j.isTrashed, trashedAt: j.isTrashed ? Date.now() : 0,
        labels: (j.labels || []).map(l => l.name).filter(Boolean),
        source: 'keep',
      });
      if (Array.isArray(j.listContent)) {
        n.kind = 'list';
        n.items = j.listContent.map(i => ({ id: uid(), text: i.text || '', checked: !!i.isChecked }));
      } else n.text = j.textContent || '';
      const links = (j.annotations || []).filter(a => a.url && !(n.text + n.title).includes(a.url)).map(a => a.url);
      if (links.length) n.text = (n.text ? n.text + '\n\n' : '') + links.join('\n');
      for (const a of j.attachments || []) {
        const fp = (a.filePath || '').split('/').pop();
        const ent = byName.get(fp.toLowerCase()) || byStem.get(fp.replace(/\.[^.]+$/, '').toLowerCase());
        if (!ent || !/^image\//.test(a.mimetype || 'image/')) { missingImgs++; continue; }
        try { const blob = await ent.read('blob'); n.images.push(await addImageFile(new Blob([blob], { type: a.mimetype || 'image/jpeg' }), ent.path)); imgs++; } catch { missingImgs++; }
      }
      await ensureLabels(n.labels);
      batch.push(n); ok++;
    }
    await DB.putMany('notes', batch);
    batch.forEach(n => S.notes.set(n.id, n));
    report(jsons.length, jsons.length);
    markDirty();
    return { ok, skipped, failed, imgs, missingImgs, total: jsons.length };
  },
  async fromZip(file, report) {
    const zip = await JSZip.loadAsync(file);
    const entries = [];
    zip.forEach((path, f) => { if (!f.dir) entries.push({ path, read: t => f.async(t === 'blob' ? 'blob' : 'string') }); });
    const keep = entries.filter(e => /(^|\/)Keep\//i.test(e.path));
    return this.run(keep.length ? keep : entries, report);
  },
  async fromFiles(files, report) {
    const entries = [...files].map(f => ({ path: f.webkitRelativePath || f.name, read: t => t === 'blob' ? Promise.resolve(f) : f.text() }));
    return this.run(entries, report);
  },
};

async function runImport(fn) {
  const rep = $('#importReport');
  rep.hidden = false; rep.className = 'report';
  rep.innerHTML = 'Lecture de l\'export…<div class="progress"><div></div></div>';
  try {
    const r = await fn((i, t) => { const b = $('.progress div', rep); if (b) b.style.width = (t ? i / t * 100 : 0) + '%'; });
    rep.innerHTML = `<b>${r.ok} note(s) importée(s)</b>${r.imgs ? `, ${r.imgs} image(s)` : ''}.` +
      (r.skipped ? `<br>${r.skipped} ignorée(s) (déjà importées ou pas des notes).` : '') +
      (r.failed ? `<br>${r.failed} fichier(s) illisible(s).` : '') +
      (r.missingImgs ? `<br>${r.missingImgs} pièce(s) jointe(s) introuvable(s) dans l'export.` : '') +
      (!r.total ? '<br>Aucun fichier .json de Keep trouvé : vérifie que tu as choisi le bon export.' : '');
    render(); renderNav();
    if (r.ok) snack(`${r.ok} note(s) importée(s) depuis Google Keep`);
  } catch (err) {
    rep.className = 'report err';
    rep.textContent = 'Échec de l\'import : ' + (err.message || err);
  }
}

/* ---------- Synchro dossier ---------- */
const FS_OK = 'showDirectoryPicker' in window;
const MD = {
  fname(n) {
    let t = (n.title || n.text || n.items.map(i => i.text).join(' ') || 'Sans titre').split('\n')[0];
    t = t.replace(/[<>:"/\\|?*\u0000-\u001f#%]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[. ]+$/, '') || 'Sans titre';
    return `${t} -- ${n.id}.md`;
  },
  serialize(n) {
    const fm = {
      id: n.id, title: n.title, type: n.kind, color: n.color, pinned: n.pinned, archived: n.archived, trashed: n.trashed,
      labels: n.labels, images: n.images, created: new Date(n.created).toISOString(), updated: new Date(n.updated).toISOString(),
    };
    if (n.trashed) fm.trashedAt = new Date(n.trashedAt).toISOString();
    if (typeof n.order === 'number') fm.order = n.order;
    const head = Object.entries(fm).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n');
    const body = n.kind === 'list' ? n.items.map(i => `- [${i.checked ? 'x' : ' '}] ${i.text.replace(/\n/g, ' ')}`).join('\n') : n.text;
    return `---\n${head}\n---\n\n${body}\n`;
  },
  parse(content, fileName, lastModified) {
    content = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
    let fm = {}, body = content;
    const m = content.match(/^---\n([\s\S]*?)\n---\n?/);
    if (m) {
      body = content.slice(m[0].length);
      for (const line of m[1].split('\n')) {
        const i = line.indexOf(':'); if (i < 1) continue;
        const k = line.slice(0, i).trim(), raw = line.slice(i + 1).trim();
        try { fm[k] = JSON.parse(raw); } catch { fm[k] = raw.replace(/^["']|["']$/g, ''); }
      }
    }
    body = body.replace(/^\n/, '').replace(/\n$/, '');
    const ts = v => { const t = Date.parse(v); return isNaN(t) ? 0 : t; };
    const idFromName = (fileName.match(/ -- ([a-z0-9]+)\.md$/i) || [])[1];
    const n = newNote({
      id: fm.id || idFromName || uid(),
      title: fm.title ?? (m ? '' : fileName.replace(/\.(md|txt)$/i, '')),
      color: COLORS.includes(fm.color) ? fm.color : 'default',
      pinned: !!fm.pinned, archived: !!fm.archived, trashed: !!fm.trashed, trashedAt: ts(fm.trashedAt) || (fm.trashed ? Date.now() : 0),
      ...(typeof fm.order === 'number' ? { order: fm.order } : {}),
      labels: Array.isArray(fm.labels) ? fm.labels.map(String) : [],
      images: Array.isArray(fm.images) ? fm.images.map(String) : [],
      created: ts(fm.created) || lastModified, updated: ts(fm.updated) || lastModified,
    });
    const lines = body.split('\n');
    const isList = fm.type === 'list' || (!fm.type && lines.length && lines.every(l => !l.trim() || /^\s*[-*] \[[ xX]\] /.test(l)) && lines.some(l => l.trim()));
    if (isList) {
      n.kind = 'list';
      n.items = lines.filter(l => l.trim()).map(l => { const mm = l.match(/^\s*[-*] \[([ xX])\] ?(.*)$/); return { id: uid(), text: mm ? mm[2] : l.replace(/^\s*[-*]\s*/, ''), checked: mm ? mm[1] !== ' ' : false }; });
    } else n.text = body;
    return { note: n, hadId: !!fm.id };
  },
};

/* ---------- Adaptateurs de stockage ---------- */
// Interface commune : open() -> meta | null, list() -> [{name,text,lastModified}], write(name,text), remove(name),
// hasAtt(name), putAtt(name, blob), getAtt(name) -> Blob|null, writeRoot(name,text), commit(message)
class FolderStore {
  constructor(root) { this.root = root; this.kind = 'folder'; this.label = 'dossier "' + root.name + '"'; }
  async open() {
    this.notes = await this.root.getDirectoryHandle('notes', { create: true });
    this.att = await this.root.getDirectoryHandle('attachments', { create: true });
    try { return JSON.parse(await (await (await this.root.getFileHandle('personotes.json')).getFile()).text()); } catch { return null; }
  }
  async list() {
    const out = [];
    for await (const [name, h] of this.notes.entries()) {
      if (h.kind !== 'file' || !/\.(md|txt|pne)$/i.test(name)) continue;
      if (/\.pne$/.test(name) && !this.allowPne) throw new Error('ce dossier contient une copie chiffrée : coche "Chiffrer cette copie" dans les Réglages, ou choisis un autre dossier');
      const f = await h.getFile();
      out.push({ name, text: await f.text(), lastModified: f.lastModified });
    }
    return out;
  }
  async _w(dir, name, data) { const fh = await dir.getFileHandle(name, { create: true }); const w = await fh.createWritable(); await w.write(data); await w.close(); }
  write(name, text) { return this._w(this.notes, name, text); }
  async remove(name) { try { await this.notes.removeEntry(name); } catch { } }
  async hasAtt(name) { try { await this.att.getFileHandle(name); return true; } catch { return false; } }
  putAtt(name, blob) { return this._w(this.att, name, blob); }
  async getAtt(name) { try { return await (await this.att.getFileHandle(name)).getFile(); } catch { return null; } }
  async removeAtt(name) { try { await this.att.removeEntry(name); } catch { } }
  async hasRoot(name) { try { await this.root.getFileHandle(name); return true; } catch { return false; } }
  writeRoot(name, text) { return this._w(this.root, name, text); }
  async commit() { }
}

const b64ToBytes = b64 => Uint8Array.from(atob(b64.replace(/\s/g, '')), c => c.charCodeAt(0));
const bytesToB64 = async blob => { const buf = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000)); return btoa(s); };
const utf8 = new TextDecoder();

class GitHubStore {
  constructor(cfg) { this.cfg = cfg; this.kind = 'github'; this.label = 'dépôt ' + cfg.repo; this.api = cfg.api || 'https://api.github.com'; }
  async req(path, opts = {}) {
    const r = await fetch(this.api + path, { ...opts, cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + this.cfg.token, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
    if (!r.ok) {
      let msg = ''; try { msg = (await r.json()).message; } catch { }
      const e = new Error(r.status === 401 ? 'jeton GitHub refusé ou expiré' : r.status === 404 ? 'dépôt introuvable (nom ou droits du jeton)' : r.status === 403 ? (/not accessible by personal access token/i.test(msg) ? 'le jeton n\'a pas le droit d\'écrire : sur GitHub, modifie le jeton (Edit) et règle la permission Contents sur Read and write' : 'accès refusé par GitHub (' + msg + ')') : `GitHub ${r.status} : ${msg}`);
      e.status = r.status; throw e;
    }
    return r.status === 204 ? null : r.json();
  }
  get base() { return '/repos/' + this.cfg.repo; }
  async check() { // vérifie l'accès et renvoie les infos du dépôt
    const info = await this.req(this.base);
    if (!info.permissions?.push) throw new Error('le jeton ne permet pas d\'écrire dans ce dépôt (droit "Contents : Read and write" requis)');
    return info;
  }
  async open() {
    const info = await this.req(this.base);
    this.branch = info.default_branch || 'main';
    this.private = info.private;
    let ref;
    try { ref = await this.req(`${this.base}/git/ref/heads/${this.branch}`); }
    catch (e) {
      if (e.status !== 409 && e.status !== 404) throw e;
      // Dépôt vide : on crée un premier fichier pour initialiser la branche
      await this.req(`${this.base}/contents/LISEZMOI.md`, { method: 'PUT', body: JSON.stringify({ message: 'Initialisation PersoNotes', content: btoa(unescape(encodeURIComponent('# Données PersoNotes\n\nNe pas rendre ce dépôt public : il contient tes notes.\n'))), branch: this.branch }) });
      ref = await this.req(`${this.base}/git/ref/heads/${this.branch}`);
    }
    this.head = ref.object.sha;
    const commit = await this.req(`${this.base}/git/commits/${this.head}`);
    this.baseTree = commit.tree.sha;
    const tree = await this.req(`${this.base}/git/trees/${this.baseTree}?recursive=1`);
    if (tree.truncated) throw new Error('dépôt trop volumineux pour la lecture en une fois');
    this.paths = new Map(tree.tree.filter(t => t.type === 'blob').map(t => [t.path, t.sha]));
    this.pending = [];
    this.cache = (await DB.get('meta', 'ghcache')) || {}; // sha -> texte
    const metaSha = this.paths.get('personotes.json');
    return metaSha ? JSON.parse(await this.blobText(metaSha)) : null;
  }
  async blobText(sha) {
    if (this.cache[sha] !== undefined) return this.cache[sha];
    const b = await this.req(`${this.base}/git/blobs/${sha}`);
    return (this.cache[sha] = utf8.decode(b64ToBytes(b.content)));
  }
  async list() {
    const entries = [...this.paths].filter(([p]) => /^notes\/[^/]+\.(md|txt|pne)$/i.test(p));
    const out = [];
    let i = 0;
    const worker = async () => { while (i < entries.length) { const [p, sha] = entries[i++]; out.push({ name: p.slice(6), text: await this.blobText(sha), lastModified: 0 }); } };
    await Promise.all(Array.from({ length: 6 }, worker));
    const live = new Set(entries.map(e => e[1])); // purge du cache
    for (const k of Object.keys(this.cache)) if (!live.has(k)) delete this.cache[k];
    await DB.put('meta', this.cache, 'ghcache');
    return out;
  }
  write(name, text) { const p = 'notes/' + name; this.pending = this.pending.filter(e => e.path !== p); this.pending.push({ path: p, mode: '100644', type: 'blob', content: text }); this.paths.set(p, 'pending'); }
  remove(name) { const p = 'notes/' + name; this.pending = this.pending.filter(e => e.path !== p); if (this.paths.has(p)) { this.pending.push({ path: p, mode: '100644', type: 'blob', sha: null }); this.paths.delete(p); } }
  async hasAtt(name) { return this.paths.has('attachments/' + name); }
  removeAtt(name) { const p = 'attachments/' + name; if (this.paths.has(p)) { this.pending.push({ path: p, mode: '100644', type: 'blob', sha: null }); this.paths.delete(p); } }
  async putAtt(name, blob) {
    const b = await this.req(`${this.base}/git/blobs`, { method: 'POST', body: JSON.stringify({ content: await bytesToB64(blob), encoding: 'base64' }) });
    this.pending.push({ path: 'attachments/' + name, mode: '100644', type: 'blob', sha: b.sha });
    this.paths.set('attachments/' + name, b.sha);
  }
  async getAtt(name) {
    const sha = this.paths.get('attachments/' + name); if (!sha) return null;
    const b = await this.req(`${this.base}/git/blobs/${sha}`);
    const ext = name.split('.').pop();
    return new Blob([b64ToBytes(b.content)], { type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) });
  }
  async hasRoot(name) { return this.paths.has(name); }
  writeRoot(name, text) { this.pending.push({ path: name, mode: '100644', type: 'blob', content: text }); }
  async commit(message) {
    if (!this.pending.length) return;
    const tree = await this.req(`${this.base}/git/trees`, { method: 'POST', body: JSON.stringify({ base_tree: this.baseTree, tree: this.pending }) });
    if (tree.sha === this.baseTree) return;
    const c = await this.req(`${this.base}/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree: tree.sha, parents: [this.head] }) });
    try { await this.req(`${this.base}/git/refs/heads/${this.branch}`, { method: 'PATCH', body: JSON.stringify({ sha: c.sha, force: false }) }); }
    catch (e) { if (e.status === 422) { const r = new Error('modifié en même temps sur un autre appareil'); r.retry = true; throw r; } throw e; }
  }
}

class WebDavStore {
  constructor(cfg) {
    this.cfg = cfg; this.kind = 'webdav';
    this.path = cfg.path.split('/').map(s => s.trim()).filter(Boolean);
    this.label = 'dossier kDrive "' + this.path.join('/') + '"';
    this.base = cfg.url.replace(/\/+$/, '') + '/';
    this.root = this.base + this.path.map(encodeURIComponent).join('/') + '/';
    this.auth = 'Basic ' + btoa(unescape(encodeURIComponent(cfg.user + ':' + cfg.pass)));
  }
  async req(method, url, { body, headers = {}, okExtra = [] } = {}) {
    const r = await fetch(url, { method, body, cache: 'no-store', headers: { Authorization: this.auth, ...headers } });
    if (r.ok || r.status === 207 || okExtra.includes(r.status)) return r;
    const why = r.status === 401 ? 'identifiants refusés : vérifie l\'e-mail et le mot de passe d\'application' : r.status === 403 ? 'accès refusé : WebDAV est-il inclus dans ton offre kDrive ?' : r.status === 404 ? 'introuvable : vérifie l\'identifiant kDrive' : r.status === 507 ? 'kDrive plein' : 'réponse inattendue';
    const e = new Error(`kDrive ${r.status} (${method}) : ${why}`);
    e.status = r.status; throw e;
  }
  async propfind(url) {
    const r = await this.req('PROPFIND', url, { headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' }, okExtra: [404],
      body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getlastmodified/><d:getetag/><d:getcontentlength/></d:prop></d:propfind>' });
    if (r.status === 404) return null;
    const doc = new DOMParser().parseFromString(await r.text(), 'application/xml');
    const self = decodeURIComponent(new URL(url).pathname).replace(/\/+$/, '');
    const out = [];
    for (const resp of doc.getElementsByTagNameNS('DAV:', 'response')) {
      const href = resp.getElementsByTagNameNS('DAV:', 'href')[0]?.textContent || '';
      let path; try { path = decodeURIComponent(new URL(href, url).pathname).replace(/\/+$/, ''); } catch { continue; }
      if (path === self) continue;
      const g = t => resp.getElementsByTagNameNS('DAV:', t)[0];
      out.push({ name: path.split('/').pop(), dir: !!g('collection'), lastModified: Date.parse(g('getlastmodified')?.textContent || '') || 0, etag: (g('getetag')?.textContent || '').replace(/"/g, '') });
    }
    return out;
  }
  async open() {
    let top = await this.propfind(this.root);
    if (!top) { // création du chemin, dossier par dossier
      let u = this.base;
      for (const seg of this.path) { u += encodeURIComponent(seg) + '/'; await this.req('MKCOL', u, { okExtra: [405, 409] }); }
      top = [];
    }
    for (const d of ['notes', 'attachments']) if (!top.some(e => e.dir && e.name === d)) await this.req('MKCOL', this.root + d + '/', { okExtra: [405] });
    this.rootNames = new Set(top.filter(e => !e.dir).map(e => e.name));
    this.atts = new Set(((await this.propfind(this.root + 'attachments/')) || []).filter(e => !e.dir).map(e => e.name));
    this.cache = (await DB.get('meta', 'davcache')) || {};
    if (!this.rootNames.has('personotes.json')) return null;
    try { return await (await this.req('GET', this.root + 'personotes.json')).json(); } catch { return null; }
  }
  async list() {
    const files = ((await this.propfind(this.root + 'notes/')) || []).filter(e => !e.dir && /\.(md|txt)$/i.test(e.name));
    const out = [], fresh = {};
    let i = 0;
    const worker = async () => {
      while (i < files.length) {
        const f = files[i++];
        const key = f.name + '|' + f.etag + '|' + f.lastModified;
        let text = f.etag ? this.cache[key] : undefined;
        if (text === undefined) text = await (await this.req('GET', this.root + 'notes/' + encodeURIComponent(f.name))).text();
        fresh[key] = text;
        out.push({ name: f.name, text, lastModified: f.lastModified });
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    this.cache = fresh;
    await DB.put('meta', fresh, 'davcache');
    return out;
  }
  async write(name, text) { await this.req('PUT', this.root + 'notes/' + encodeURIComponent(name), { body: text, headers: { 'Content-Type': 'text/markdown; charset=utf-8' } }); }
  async remove(name) { await this.req('DELETE', this.root + 'notes/' + encodeURIComponent(name), { okExtra: [404] }); }
  async hasAtt(name) { return this.atts.has(name); }
  async putAtt(name, blob) { await this.req('PUT', this.root + 'attachments/' + encodeURIComponent(name), { body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } }); this.atts.add(name); }
  async getAtt(name) { if (!this.atts.has(name)) return null; return (await this.req('GET', this.root + 'attachments/' + encodeURIComponent(name))).blob(); }
  async hasRoot(name) { return this.rootNames.has(name); }
  async writeRoot(name, text) { await this.req('PUT', this.root + encodeURIComponent(name), { body: text, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }); this.rootNames.add(name); }
  async commit() { }
}

async function connectDav(f) {
  const id = String(f.id || '').trim().replace(/\D/g, '');
  const user = (f.user || '').trim(), pass = f.pass || '';
  const path = (f.path || '').trim().replace(/\\/g, '/');
  if (!id && !f.url) throw new Error('indique ton identifiant kDrive (le nombre après /drive/ dans l\'adresse de kDrive web)');
  if (!user || !pass) throw new Error('indique ton e-mail Infomaniak et un mot de passe d\'application');
  if (!path) throw new Error('indique le dossier kDrive à utiliser');
  const cfg = { url: f.url || `https://${id}.connect.kdrive.infomaniak.com`, id, user, pass, path };
  const st = new WebDavStore(cfg);
  const rootUrl = cfg.url.replace(/\/+$/, '') + '/';
  try { await st.req('PROPFIND', rootUrl, { headers: { Depth: '0' } }); } // test des identifiants
  catch (e) {
    if (!(e instanceof TypeError)) throw e;
    // Diagnostic : même requête avec de faux identifiants
    let probe = null;
    try { probe = (await fetch(rootUrl, { method: 'PROPFIND', cache: 'no-store', headers: { Depth: '0', Authorization: 'Basic ' + btoa('diag:diag') } })).status; } catch { }
    throw new Error(probe
      ? `DIAG-B : kDrive répond aux identifiants faux (code ${probe}) mais le navigateur bloque la réponse quand les identifiants sont bons. C'est une limite de kDrive (CORS), pas une erreur de ta part.`
      : `DIAG-A : impossible de joindre ${new URL(rootUrl).host}. Vérifie l'identifiant kDrive (le nombre après /drive/ dans l'adresse de kDrive web) et ta connexion. Si l'identifiant est bon, essaie avec Chrome au lieu de Brave.`);
  }
  S.dav = cfg; S.gh = null;
  await saveMeta('dav', cfg); await DB.del('meta', 'gh');
  renderSettings(); renderSyncStatus();
  await syncNow(true);
  return true;
}
async function disconnectDav() {
  if (!confirm('Déconnecter kDrive sur cet appareil ? Les notes restent dans l\'app et sur kDrive. Le mot de passe est effacé de cet appareil.')) return;
  S.dav = null; await DB.del('meta', 'dav'); await DB.del('meta', 'davcache');
  renderSettings(); renderSyncStatus();
}

/* ---------- Chiffrement de bout en bout ----------
   Phrase de passe -> PBKDF2-SHA256 (600 000 itérations, sel aléatoire stocké dans le dépôt) -> clé AES-256-GCM.
   La clé est créée "non exportable" et rangée dans IndexedDB : l'appli peut s'en servir, pas la recopier.
   Chaque fichier : "PNE1:" + base64(IV aléatoire de 12 octets + texte chiffré + étiquette d'intégrité). */
const te = new TextEncoder();
const b64e = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
const Crypto = {
  ITER: 600000,
  async derive(pass, saltB64, iter) {
    const base = await crypto.subtle.importKey('raw', te.encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64ToBytes(saltB64), iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  },
  async enc(key, bytes) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
  },
  async dec(key, bytes) { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12))); },
  async encText(key, s) { return 'PNE1:' + b64e(await this.enc(key, te.encode(s))); },
  async decText(key, s) { s = s.trim(); if (!s.startsWith('PNE1:')) throw new Error('format inconnu'); return utf8.decode(await this.dec(key, b64ToBytes(s.slice(5)))); },
  async create(pass) {
    const salt = b64e(crypto.getRandomValues(new Uint8Array(16)));
    const key = await this.derive(pass, salt, this.ITER);
    return { key, params: { v: 1, kdf: 'PBKDF2-SHA256', iter: this.ITER, cipher: 'AES-256-GCM', salt, check: await this.encText(key, 'personotes-ok') } };
  },
  async unlock(pass, params) {
    const key = await this.derive(pass, params.salt, params.iter);
    let ok = false; try { ok = (await this.decText(key, params.check)) === 'personotes-ok'; } catch { }
    if (!ok) throw new Error('phrase de passe incorrecte');
    return key;
  },
  strength(p) { // estimation grossière de l'entropie en bits
    if (!p) return { bits: 0, label: '' };
    const words = p.trim().split(/[\s\-_.,;:+]+/).filter(w => w.length >= 3);
    let pool = 0;
    if (/[a-z]/.test(p)) pool += 26; if (/[A-Z]/.test(p)) pool += 26; if (/\d/.test(p)) pool += 10; if (/[^a-zA-Z0-9]/.test(p)) pool += 20;
    const charBits = p.length * Math.log2(Math.max(pool, 2)) * 0.6; // les humains ne tirent pas au hasard
    const wordBits = words.length >= 3 ? words.length * 11 : 0;
    const bits = Math.round(Math.max(charBits, wordBits));
    return { bits, label: bits < 45 ? 'faible' : bits < 60 ? 'correcte' : 'forte' };
  },
};

/* Enveloppe chiffrante autour d'un stockage (dépôt GitHub ou dossier) : même interface, tout ce qui sort est chiffré.
   Noms anonymisés : notes/n<hash>.pne, attachments/a<hash>.pne. Libellés et suppressions scellés dans personotes.json. */
class EncryptedStore {
  constructor(inner, ring) {
    this.inner = inner; inner.allowPne = true;
    this.kind = inner.kind; this.label = inner.label + ' (chiffré)';
    this.ring = ring; this.keys = [ring.key, ...(ring.oldKey ? [ring.oldKey] : [])];
    this.written = new Set(); this.present = new Set(); this.legacy = []; this.gone = new Set();
    this.rotating = !!ring.oldKey;
  }
  noteFile(id) { return 'n' + hash('note:' + id) + '.pne'; }
  attFile(name) { return 'a' + hash('att:' + name) + '.pne'; }
  idOf(name) { return (name.match(/ -- ([a-z0-9]+)\.md$/i) || [])[1]; }
  async decText(s) { for (const k of this.keys) { try { return await Crypto.decText(k, s); } catch { } } throw new Error('un fichier chiffré est illisible avec ta phrase de passe : synchro arrêtée par sécurité'); }
  async decBytes(b) { for (const k of this.keys) { try { return await Crypto.dec(k, b); } catch { } } throw new Error('une image chiffrée est illisible avec ta phrase de passe : synchro arrêtée par sécurité'); }
  async open() {
    const meta = await this.inner.open();
    const okSalts = [this.ring.params.salt, this.ring.oldSalt].filter(Boolean);
    if (meta?.crypto && !okSalts.includes(meta.crypto.salt)) throw new Error('la phrase de passe a été changée sur un autre appareil : dans les Réglages, déconnecte la synchro puis reconnecte-toi avec la nouvelle phrase');
    this.forceMeta = !meta?.crypto || meta.crypto.salt !== this.ring.params.salt;
    if (!meta) return null;
    const out = { ...meta };
    if (meta.sealed) { const s = JSON.parse(await this.decText(meta.sealed)); out.tombstones = s.tombstones || {}; out.labels = s.labels || []; }
    return out;
  }
  async list() {
    const out = [];
    for (const f of await this.inner.list()) {
      if (/\.pne$/.test(f.name)) {
        const text = await this.decText(f.text);
        const { note } = MD.parse(text, 'note.md', f.lastModified || Date.now());
        this.present.add(f.name);
        out.push({ name: MD.fname(note), text, lastModified: f.lastModified, innerName: f.name });
      } else this.legacy.push(f); // ancien fichier en clair : migré au commit
    }
    for (const f of this.legacy) {
      const id = MD.parse(f.text, f.name, f.lastModified || Date.now()).note.id;
      if (!this.present.has(this.noteFile(id))) out.push(f);
    }
    return out;
  }
  async write(name, text) {
    const id = this.idOf(name); const file = this.noteFile(id);
    await this.inner.write(file, await Crypto.encText(this.ring.key, text));
    this.written.add(file); this.present.add(file);
  }
  async remove(name) {
    const id = this.idOf(name);
    if (id) { const file = this.noteFile(id); if (!this.written.has(file)) { await this.inner.remove(file); this.present.delete(file); } }
    if (this.legacy.some(l => l.name === name) && !this.gone.has(name)) { this.gone.add(name); await this.inner.remove(name); }
  }
  async hasAtt(name) { return !this.rotating && this.inner.hasAtt(this.attFile(name)); }
  async putAtt(name, blob) {
    const bytes = await Crypto.enc(this.ring.key, new Uint8Array(await blob.arrayBuffer()));
    await this.inner.putAtt(this.attFile(name), new Blob([bytes], { type: 'application/octet-stream' }));
  }
  async getAtt(name) {
    const b = await this.inner.getAtt(this.attFile(name));
    if (!b) return null;
    const ext = (name.split('.').pop() || 'jpg').toLowerCase();
    return new Blob([await this.decBytes(new Uint8Array(await b.arrayBuffer()))], { type: 'image/' + (ext === 'jpg' ? 'jpeg' : ext) });
  }
  hasRoot(name) { return this.inner.hasRoot(name); }
  async writeRoot(name, text) {
    if (name !== 'personotes.json') return this.inner.writeRoot(name, text);
    const m = JSON.parse(text);
    const sealed = await Crypto.encText(this.ring.key, JSON.stringify({ tombstones: m.tombstones || {}, labels: m.labels || [] }));
    this.metaWritten = true;
    return this.inner.writeRoot(name, JSON.stringify({ app: m.app, version: m.version, folderId: m.folderId, crypto: this.ring.params, sealed, updated: m.updated }, null, 2));
  }
  async commit(message) {
    // Migration : chaque ancien fichier en clair est remplacé par sa version chiffrée, puis supprimé
    for (const f of this.legacy) {
      const { note, hadId } = MD.parse(f.text, f.name, f.lastModified || Date.now());
      if (hadId && !this.present.has(this.noteFile(note.id))) await this.write(MD.fname(note), MD.serialize(note));
      if (!this.gone.has(f.name)) { this.gone.add(f.name); await this.inner.remove(f.name); }
      for (const img of note.images) { // images : version chiffrée créée, ancienne version en clair supprimée
        if (!(await this.inner.hasAtt(this.attFile(img)))) {
          const rec = await DB.get('files', img);
          const blob = rec ? rec.blob : await this.inner.getAtt(img);
          if (blob) await this.putAtt(img, blob);
        }
        if (await this.inner.hasAtt(img)) await this.inner.removeAtt(img);
      }
    }
    return this.inner.commit(message);
  }
}

/* ---------- Connexion des cibles ---------- */
async function connectFolder() {
  if (!FS_OK) { alert('Ce navigateur ne permet pas d\'écrire dans un dossier. Utilise Chrome ou Edge sur ordinateur.'); return; }
  try {
    const h = await window.showDirectoryPicker({ id: 'personotes', mode: 'readwrite', startIn: 'documents' });
    S.dir = h; S.dirOk = true;
    await saveMeta('dir', h);
    renderSettings(); renderSyncStatus();
    await syncNow(true);
  } catch (e) { if (e.name !== 'AbortError') snack('Impossible d\'ouvrir le dossier : ' + e.message); }
}
async function disconnectFolder() {
  if (!confirm('Déconnecter le dossier ? Tes notes restent dans l\'app et dans le dossier.')) return;
  S.dir = null; S.dirOk = false;
  await DB.del('meta', 'dir');
  renderSettings(); renderSyncStatus();
}
async function connectGitHub(repo, token, pass = '', pass2 = '') {
  repo = repo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
  token = token.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('écris le dépôt sous la forme pseudo/nom, par exemple Gepamal/PersoNotes-data');
  if (!token) throw new Error('colle ton jeton GitHub');
  if (!pass) throw new Error('indique ta phrase de passe');
  const st = new GitHubStore({ repo, token, api: S.gh?.api || S.ghTestApi });
  const info = await st.check();
  if (!info.private && !confirm(`Attention : le dépôt ${repo} est PUBLIC. Même chiffrées, tes notes y seraient téléchargeables par tout le monde. Continuer quand même ?`)) return false;
  const meta = await st.open();
  let cr;
  if (meta?.crypto) cr = { key: await Crypto.unlock(pass, meta.crypto), params: meta.crypto }; // dépôt déjà chiffré : on vérifie la phrase
  else {
    if (pass.length < 12) throw new Error('phrase de passe trop courte (12 caractères minimum ; idéalement 5 ou 6 mots au hasard)');
    if (pass !== pass2) throw new Error('les deux phrases de passe ne sont pas identiques');
    cr = await Crypto.create(pass);
  }
  S.crypto = cr; await saveMeta('crypto', cr);
  S.gh = { repo, token, api: S.gh?.api || S.ghTestApi }; S.dav = null;
  await saveMeta('gh', S.gh); await DB.del('meta', 'dav'); await DB.del('meta', 'ghcache');
  renderSettings(); renderSyncStatus();
  await syncNow(true);
  return true;
}
async function changePassphrase(p1, p2) {
  if (!S.crypto || !S.gh) throw new Error('connecte d\'abord la synchro GitHub');
  if (p1.length < 12) throw new Error('phrase de passe trop courte (12 caractères minimum)');
  if (p1 !== p2) throw new Error('les deux phrases de passe ne sont pas identiques');
  const cr = await Crypto.create(p1);
  S.crypto = { key: cr.key, params: cr.params, oldKey: S.crypto.oldKey || S.crypto.key, oldSalt: S.crypto.oldSalt || S.crypto.params.salt };
  await saveMeta('crypto', S.crypto);
  for (const n of S.notes.values()) { n.sync = null; await DB.put('notes', n); } // tout sera réécrit avec la nouvelle clé
  await DB.del('meta', 'ghcache');
  await syncNow(true);
  if (S.sync.state === 'err') throw new Error('rechiffrement interrompu (' + S.sync.msg + ') : relance une synchro, il reprendra');
}
async function disconnectGitHub() {
  if (!confirm('Déconnecter GitHub sur cet appareil ? Les notes restent dans l\'app et dans le dépôt. Le jeton est effacé de cet appareil.')) return;
  S.gh = null; S.crypto = null; await DB.del('meta', 'gh'); await DB.del('meta', 'ghcache'); await DB.del('meta', 'crypto');
  renderSettings(); renderSyncStatus();
}
async function checkPermission(ask) {
  if (!S.dir) return false;
  const opts = { mode: 'readwrite' };
  let p = await S.dir.queryPermission(opts);
  if (p !== 'granted' && ask) p = await S.dir.requestPermission(opts);
  S.dirOk = p === 'granted';
  return S.dirOk;
}
const syncConfigured = () => !!(S.gh || S.dav || S.dir);
const hasRelay = () => !!(S.gh || S.dav);

let dirtyTimer;
function markDirty() {
  if (syncConfigured()) { S.sync.state = 'pending'; renderSyncStatus(); }
  if (S.settings.autoSync && (hasRelay() || S.dirOk)) { clearTimeout(dirtyTimer); dirtyTimer = setTimeout(() => syncNow(false), 4000); }
}

async function syncNow(interactive) {
  if (!syncConfigured()) { if (interactive) openSettings(); return; }
  if (S.sync.running) { S.sync.again = true; return; }
  if (S.dir) await checkPermission(interactive);
  const stores = [];
  const ring = () => ({ key: S.crypto.key, params: S.crypto.params, oldKey: S.crypto.oldKey, oldSalt: S.crypto.oldSalt });
  if (S.gh) {
    if (!S.crypto) { S.sync.state = 'err'; S.sync.msg = 'phrase de passe manquante : reconnecte GitHub dans les Réglages'; renderSyncStatus(); return; }
    stores.push(() => new EncryptedStore(new GitHubStore(S.gh), ring()));
  }
  if (S.dav) stores.push(() => new WebDavStore(S.dav));
  if (S.dir && S.dirOk) stores.push(() => (S.crypto && S.settings.encryptFolder !== false) ? new EncryptedStore(new FolderStore(S.dir), ring()) : new FolderStore(S.dir));
  if (!stores.length) { renderSyncStatus(); return; }
  S.sync.running = true; renderSyncStatus();
  clearTimeout(dirtyTimer);
  const tot = { pushed: 0, pulled: 0, deleted: 0, conflicts: 0 };
  try {
    const run = async mk => {
      for (let attempt = 0; ; attempt++) {
        try { const r = await doSync(mk(), interactive); for (const k in tot) tot[k] += r[k]; return r; }
        catch (e) { if (e.retry && attempt < 2) continue; throw e; }
      }
    };
    let pulledLater = 0;
    for (let i = 0; i < stores.length; i++) { const r = await run(stores[i]); if (i > 0) pulledLater += r.pulled + r.deleted; }
    if (pulledLater && stores.length > 1) await run(stores[0]); // repousse vers GitHub ce qui venait du dossier
    S.sync.last = Date.now(); S.sync.state = 'ok'; S.sync.msg = '';
    if (S.crypto?.oldKey) { delete S.crypto.oldKey; delete S.crypto.oldSalt; await saveMeta('crypto', S.crypto); }
    await saveMeta('lastSync', S.sync.last);
    const parts = [];
    if (tot.pulled) parts.push(`${tot.pulled} reçue(s)`);
    if (tot.pushed) parts.push(`${tot.pushed} envoyée(s)`);
    if (tot.deleted) parts.push(`${tot.deleted} supprimée(s)`);
    if (tot.conflicts) parts.push(`${tot.conflicts} conflit(s) : copies "(conflit)" créées`);
    if (interactive || tot.pulled || tot.conflicts || tot.deleted) snack('Synchro terminée' + (parts.length ? ' : ' + parts.join(', ') : ', tout est à jour'));
    render();
  } catch (e) {
    console.warn('Synchro :', e);
    S.sync.state = 'err';
    S.sync.msg = navigator.onLine === false || e instanceof TypeError ? 'hors connexion' : (e.message || String(e));
    if (interactive) snack('Synchro impossible : ' + S.sync.msg);
    render();
  } finally {
    S.sync.running = false; renderSyncStatus();
    if ($('#settingsOverlay') && !$('#settingsOverlay').hidden) renderSettings();
    if (S.sync.again) { S.sync.again = false; syncNow(false); }
  }
}

/* Algorithme : chaque note = un .md dans notes/. Pour chaque cible (dossier ou dépôt, identifiée par folderId),
   on garde le hash du dernier contenu synchronisé : n.sync[folderId] = {hash, name}. Changement local =
   serialize(n) != hash ; changement distant = contenu du fichier != hash. Les deux = conflit -> on garde les deux. */
async function doSync(store, interactive) {
  let pushed = 0, pulled = 0, deleted = 0, conflicts = 0;
  const meta = (await store.open()) || {};
  const folderId = meta.folderId || uid();
  const remoteTomb = meta.tombstones || {};
  const syncOf = n => (n.sync && typeof n.sync === 'object' && !('hash' in n.sync) ? n.sync[folderId] : null);
  const staged = []; // l'état de synchro n'est enregistré qu'après validation de l'écriture (commit)
  const setSync = (n, v) => staged.push([n, v]);
  const clean = t => t.replace(/^﻿/, '').replace(/\r\n/g, '\n');

  const cutoff = Date.now() - 180 * 864e5;
  const tomb = {};
  for (const id of new Set([...Object.keys(remoteTomb), ...Object.keys(S.tombstones)])) {
    const t = Math.max(remoteTomb[id] || 0, S.tombstones[id] || 0);
    if (t > cutoff) tomb[id] = t;
  }

  // Libellés : union des appareils, moins ceux supprimés (pierre tombale "#nom")
  const mergedLabels = [...new Set([...S.labels, ...(meta.labels || [])])].filter(l => !tomb['#' + l]).sort((a, b) => a.localeCompare(b, 'fr'));
  if (JSON.stringify(mergedLabels) !== JSON.stringify(S.labels)) { S.labels = mergedLabels; await saveMeta('labels', S.labels); }

  const remote = new Map(); const strays = []; const dupes = [];
  for (const f of await store.list()) {
    const { note, hadId } = MD.parse(f.text, f.name, f.lastModified || Date.now());
    if (!hadId) { strays.push({ ...f, note }); continue; }
    const o = remote.get(note.id);
    if (o) { // doublon (copie de conflit kDrive/MEGA) : on garde le plus récent
      if (Math.max(o.note.updated, o.lastModified || 0) >= Math.max(note.updated, f.lastModified || 0)) { dupes.push(f.name); continue; }
      dupes.push(o.name);
    }
    remote.set(note.id, { ...f, note });
  }
  for (const d of dupes) await store.remove(d);

  const vanished = [...S.notes.values()].filter(n => syncOf(n) && !remote.has(n.id) && !tomb[n.id]);
  const syncedCount = [...S.notes.values()].filter(n => syncOf(n)).length;
  let allowRemoteDelete = true;
  if (vanished.length > 5 && vanished.length > syncedCount / 2) {
    allowRemoteDelete = interactive && confirm(`${vanished.length} notes ont disparu du ${store.label}. Les supprimer aussi dans PersoNotes ?\n\nAnnuler = les réécrire.`);
  }

  const writeNote = async (n, oldName) => {
    const content = MD.serialize(n), name = MD.fname(n);
    await store.write(name, content);
    if (oldName && oldName !== name) await store.remove(oldName);
    setSync(n, { hash: hash(content), name });
    pushed++;
  };
  const pushImages = async n => {
    for (const f of n.images) {
      if (await store.hasAtt(f)) continue;
      const rec = await DB.get('files', f);
      if (rec) await store.putAtt(f, rec.blob);
    }
  };
  const pullImages = async n => {
    for (const f of n.images) {
      if (await DB.get('files', f)) continue;
      const blob = await store.getAtt(f);
      if (blob) await DB.put('files', { id: f, blob, type: blob.type });
    }
  };
  const adopt = async (r, base) => {
    const n = r.note;
    if (base) { n.created = base.created || n.created; n.sync = base.sync; }
    if (base && r.lastModified > n.updated + 2000 && r.note.updated === base.updated) n.updated = r.lastModified; // modif à la main (en-tête inchangé)
    await pullImages(n);
    const content = MD.serialize(n), name = MD.fname(n);
    if (content !== clean(r.text) || name !== r.name) { await store.write(name, content); if (name !== r.name) await store.remove(r.name); }
    setSync(n, { hash: hash(content), name });
    S.notes.set(n.id, n); await DB.put('notes', n);
    await ensureLabels(n.labels);
    pulled++;
  };

  for (const n of [...S.notes.values()]) {
    const r = remote.get(n.id);
    const synced = syncOf(n);
    if (tomb[n.id] && !S.tombstones[n.id]) { // supprimée définitivement ailleurs
      if (tomb[n.id] >= n.updated || (synced && hash(MD.serialize(n)) === synced.hash)) {
        S.notes.delete(n.id); await DB.del('notes', n.id); S.tombstones[n.id] = tomb[n.id];
        if (r) { await store.remove(r.name); remote.delete(n.id); }
        deleted++; continue;
      }
      delete tomb[n.id];
    }
    const localChanged = !synced || hash(MD.serialize(n)) !== synced.hash;
    if (r) {
      const remoteChanged = !synced || hash(clean(r.text)) !== synced.hash;
      if (!localChanged && !remoteChanged) { if (r.name !== MD.fname(n)) await writeNote(n, r.name); }
      else if (localChanged && !remoteChanged) { await pushImages(n); await writeNote(n, r.name); }
      else if (!localChanged && remoteChanged) await adopt(r, n);
      else {
        const same = MD.serialize({ ...r.note, created: n.created, updated: n.updated }) === MD.serialize(n);
        if (same || (!synced && r.note.updated === n.updated)) { await pushImages(n); await writeNote(n, r.name); }
        else if (!synced) { // première rencontre (ex. import Keep fait sur les deux appareils) : la plus récente gagne, sans copie
          if (r.note.updated > n.updated) await adopt(r, n); else { await pushImages(n); await writeNote(n, r.name); }
        }
        else {
          const remoteNewer = (store.kind === 'folder' ? Math.max(r.note.updated, r.lastModified) : r.note.updated) > n.updated;
          const loser = remoteNewer ? structuredClone(n) : r.note;
          if (remoteNewer) await adopt(r, n); else { await pushImages(n); await writeNote(n, r.name); }
          const copy = { ...loser, id: uid(), title: (loser.title || 'Note') + ' (conflit)', sync: null, updated: Date.now() };
          await pullImages(copy);
          S.notes.set(copy.id, copy); await DB.put('notes', copy); await pushImages(copy); await writeNote(copy);
          conflicts++;
        }
      }
      remote.delete(n.id);
    } else if (synced && !localChanged && allowRemoteDelete) { // fichier supprimé de la cible
      S.notes.delete(n.id); await DB.del('notes', n.id); S.tombstones[n.id] = Date.now(); tomb[n.id] = S.tombstones[n.id]; deleted++;
    } else { await pushImages(n); await writeNote(n); }
  }
  for (const [id, r] of remote) {
    if (tomb[id]) { await store.remove(r.name); deleted++; continue; }
    await adopt(r, null);
  }
  for (const s of strays) { // .md ajouté à la main
    await ensureLabels(s.note.labels);
    S.notes.set(s.note.id, s.note);
    await writeNote(s.note, s.name);
    pulled++;
  }

  S.tombstones = tomb;
  await saveMeta('tombstones', tomb);
  const metaOut = { app: 'PersoNotes', version: 1, folderId, tombstones: tomb, labels: S.labels };
  const canon = m => JSON.stringify([m.folderId, Object.entries(m.tombstones || {}).sort(), [...(m.labels || [])].sort()]);
  const changedMeta = canon(meta) !== canon(metaOut);
  if (changedMeta || pushed || deleted || store.forceMeta) await store.writeRoot('personotes.json', JSON.stringify({ ...metaOut, updated: new Date().toISOString() }, null, 2));
  if (!(await store.hasRoot('LISEZMOI.txt'))) await store.writeRoot('LISEZMOI.txt', 'Notes synchronisées par PersoNotes.\r\nChaque note est un fichier Markdown dans "notes", les images sont dans "attachments".\r\nTu peux modifier un .md à la main : PersoNotes récupérera la modification à la prochaine synchro.\r\nNe modifie pas la ligne "id" en tête de fichier.\r\n');
  await store.commit(`Synchro PersoNotes (${pushed} écrite(s), ${deleted} supprimée(s)) depuis ${/Android/i.test(navigator.userAgent) ? 'Android' : 'PC'}`);
  for (const [n, v] of staged) {
    if (!n.sync || 'hash' in n.sync) n.sync = {};
    n.sync[folderId] = v;
    if (S.notes.get(n.id) === n) await DB.put('notes', n);
  }
  return { pushed, pulled, deleted, conflicts };
}

/* ---------- Export / restauration ---------- */
const blobToB64 = b => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
async function exportAll() {
  const notes = [...S.notes.values()].map(n => ({ ...n, sync: null }));
  const ids = new Set(notes.flatMap(n => n.images));
  const files = [];
  for (const id of ids) { const f = await DB.get('files', id); if (f) files.push({ id, data: await blobToB64(f.blob) }); }
  const blob = new Blob([JSON.stringify({ app: 'PersoNotes', version: 1, exported: new Date().toISOString(), labels: S.labels, notes, files })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `personotes-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function restoreAll(file) {
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== 'PersoNotes' || !Array.isArray(d.notes)) throw new Error('fichier non reconnu');
    for (const f of d.files || []) { const blob = await (await fetch(f.data)).blob(); await DB.put('files', { id: f.id, blob, type: blob.type }); }
    let add = 0, upd = 0;
    for (const n of d.notes) {
      const cur = S.notes.get(n.id);
      if (!cur) add++; else if (n.updated > cur.updated) upd++; else continue;
      const nn = { ...newNote(), ...n, sync: cur?.sync || null };
      S.notes.set(nn.id, nn); await DB.put('notes', nn);
    }
    await ensureLabels(d.labels || []);
    markDirty(); render();
    snack(`Restauration : ${add} ajoutée(s), ${upd} mise(s) à jour`);
  } catch (e) { snack('Restauration impossible : ' + e.message); }
}

/* ---------- Réglages ---------- */
function renderSettings() {
  const gi = $('#ghInfo'), gb = $('#ghBox');
  const errTxt = S.sync.state === 'err' ? ' <span style="color:#c03b3b">(' + esc(S.sync.msg) + ')</span>' : '';
  if (S.dav) {
    gi.innerHTML = `Connecté à <b>kDrive</b>, dossier <b>${esc(S.dav.path)}</b> (${esc(S.dav.user)}). Dernière synchro : ${ago(S.sync.last)}${errTxt}`;
    gb.innerHTML = '<div class="row"><button class="btn primary" id="ghSyncBtn">Synchroniser maintenant</button><button class="btn ghost danger" id="davOff">Déconnecter</button></div>';
  } else if (S.gh) {
    gi.innerHTML = `Connecté au dépôt GitHub <b>${esc(S.gh.repo)}</b>, notes <b>chiffrées</b> avant l'envoi (AES-256). Dernière synchro : ${ago(S.sync.last)}${errTxt}`;
    gb.innerHTML = `<div class="row"><button class="btn primary" id="ghSyncBtn">Synchroniser maintenant</button><button class="btn" id="passChangeBtn">Changer la phrase de passe</button><button class="btn ghost danger" id="ghOff">Déconnecter</button></div>
      <form id="passForm" class="stack" style="margin-top:10px" hidden>
        <input class="input" id="newPass1" type="password" placeholder="Nouvelle phrase de passe" autocomplete="new-password">
        <div class="muted small" id="newPassMeter"></div>
        <input class="input" id="newPass2" type="password" placeholder="Confirme la nouvelle phrase" autocomplete="new-password">
        <p class="muted small" style="margin:0">Toutes tes notes seront rechiffrées. Sur tes autres appareils, il faudra ensuite te reconnecter avec la nouvelle phrase.</p>
        <div class="row"><button class="btn primary" id="passGo">Rechiffrer avec la nouvelle phrase</button></div>
        <div class="report" id="passReport" hidden></div></form>`;
  } else {
    const mode = S.relayTab || 'gh';
    gi.innerHTML = 'Le téléphone et le PC se retrouvent dans un dossier en ligne. À configurer une fois sur chaque appareil.';
    gb.innerHTML = `<div class="seg" id="relaySeg" style="margin-bottom:10px"><button data-relay="gh" class="${mode === 'gh' ? 'on' : ''}">GitHub privé</button><button data-relay="dav" class="${mode === 'dav' ? 'on' : ''}">kDrive</button></div>` + (mode === 'dav' ? `
      <form id="davForm" class="stack"><p class="muted small" style="margin:0;color:#c03b3b">Nécessite une offre kDrive avec WebDAV : indisponible avec my kSuite / my kSuite+ et kSuite Free / Standard.</p>
        <input class="input" id="davId" inputmode="numeric" placeholder="Identifiant kDrive (ex. 123456)" autocomplete="off">
        <input class="input" id="davUser" type="email" placeholder="E-mail Infomaniak" autocomplete="username">
        <input class="input" id="davPass" type="password" placeholder="Mot de passe d'application" autocomplete="current-password">
        <input class="input" id="davPath" placeholder="Dossier kDrive, ex. Perso/1-Apps/PersoNotes" value="Perso/1-Apps/PersoNotes" autocomplete="off" autocapitalize="off">
        <p class="muted small" style="margin:0">L'identifiant est le nombre après <code>/drive/</code> dans l'adresse de kDrive web. Le mot de passe d'application se crée dans le Manager Infomaniak (<a href="https://faq.infomaniak.com/2855" target="_blank" rel="noopener">guide</a>) : n'utilise pas ton mot de passe principal.</p>
        <div class="row"><button class="btn primary" id="davConnect">Connecter</button></div>
        <div class="report" id="davReport" hidden></div></form>` : `
      <form id="ghForm" class="stack"><p class="muted small" style="margin:0">Un dépôt GitHub <b>privé</b> (ex. Gepamal/PersoNotes-data) et un jeton "fine-grained" limité à ce dépôt, avec le droit Contents : Read and write. Crée le jeton depuis l'appareil où tu le colles.</p><input class="input" id="ghRepo" placeholder="pseudo/depot, ex. Gepamal/PersoNotes-data" autocomplete="off" autocapitalize="off" spellcheck="false" value="Gepamal/PersoNotes-data">
        <input class="input" id="ghToken" type="password" placeholder="Jeton (github_pat_…)" autocomplete="off">
        <input class="input" id="ghPass" type="password" placeholder="Phrase de passe de chiffrement" autocomplete="new-password">
        <div class="muted small" id="ghPassMeter"></div>
        <input class="input" id="ghPass2" type="password" placeholder="Confirme la phrase (1re fois)" autocomplete="new-password">
        <p class="muted small" style="margin:0">Tes notes sont chiffrées sur l'appareil avant l'envoi : GitHub ne voit que des données illisibles. La phrase de passe ne quitte jamais cet appareil. <b>Si tu la perds, la copie GitHub est irrécupérable</b> : range-la dans un gestionnaire de mots de passe. Idéal : 5 ou 6 mots au hasard.</p>
        <div class="row"><button class="btn primary" id="ghConnect">Connecter</button><a class="btn ghost" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Créer un jeton</a></div>
        <div class="report" id="ghReport" hidden></div></form>`);
  }
  const info = $('#syncInfo'), btns = $('#syncButtons');
  if (S.dav && !S.dir) {
    info.innerHTML = 'Inutile avec kDrive : ton appli kDrive de bureau redescend déjà les notes dans <code>D:\\SkyDrive\\' + esc(S.dav.path.replace(/\//g, '\\')) + '</code>. Ne branche pas ce dossier en plus : passer par deux chemins vers les mêmes fichiers créerait des doublons.';
    btns.innerHTML = '';
  } else if (!FS_OK) {
    info.innerHTML = 'Pas disponible sur ce navigateur (Android, Firefox, Safari). Sur PC, ouvre PersoNotes dans <b>Chrome ou Edge</b> pour recopier tes notes dans <code>D:\\SkyDrive\\Perso\\PersoNotes</code>.';
    btns.innerHTML = '';
  } else if (!S.dir) {
    info.innerHTML = 'Sur PC (Chrome ou Edge) : recopie tes notes dans un dossier, par ex. <code>D:\\SkyDrive\\Perso\\1-Apps\\PersoNotes</code>. Tes outils habituels (kDrive, MEGA, SFTP) se chargent ensuite de la réplication.';
    btns.innerHTML = '<button class="btn primary" id="pickDir">Choisir le dossier</button>';
  } else {
    info.innerHTML = `Dossier connecté : <b>${esc(S.dir.name)}</b>${S.dirOk ? '' : ' (autorisation à renouveler)'}`;
    btns.innerHTML = `<button class="btn primary" id="syncNowBtn">${S.dirOk ? 'Synchroniser maintenant' : 'Autoriser et synchroniser'}</button><button class="btn" id="pickDir">Changer de dossier</button><button class="btn ghost danger" id="unpickDir">Déconnecter</button>`;
  }
  if (FS_OK && !(S.dav && !S.dir)) {
    const encOn = S.crypto && S.settings.encryptFolder !== false;
    const wrap = $('#encFolderWrap') || (() => { const d = document.createElement('div'); d.id = 'encFolderWrap'; btns.after(d); return d; })();
    wrap.innerHTML = S.crypto
      ? `<label class="check"><input type="checkbox" id="encFolder" ${encOn ? 'checked' : ''}> Chiffrer aussi cette copie (recommandé : sinon elle part en clair vers kDrive, MEGA et ton SFTP)</label>`
      : '<p class="muted small" style="margin:10px 0 0">Copie en clair (fichiers .md lisibles). Connecte GitHub avec une phrase de passe pour pouvoir la chiffrer.</p>';
  } else { const w = $('#encFolderWrap'); if (w) w.innerHTML = ''; }
  $('#autoSync').checked = S.settings.autoSync;
  $('#checkedBottom').checked = S.settings.checkedBottom !== false;
  applyTheme();
  $('#aboutLine').textContent = `PersoNotes ${APP_VERSION} · ${S.notes.size} note(s) · stockées sur cet appareil${S.gh ? ', dans ton dépôt privé' : ''}${S.dav ? ', sur ton kDrive' : ''}${S.dir ? ', dans ton dossier' : ''}.`;
  addEyes($('#settingsOverlay'));
}
function addEyes(root) {
  $$('input[type=password]', root).forEach(inp => {
    if (inp.parentElement.classList.contains('pw-wrap')) return;
    const w = document.createElement('div'); w.className = 'pw-wrap';
    inp.replaceWith(w); w.append(inp);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'icon-btn sm pw-eye'; b.title = 'Afficher / masquer'; b.setAttribute('aria-label', 'Afficher ou masquer');
    const eye = '<svg viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
    const off = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18M10.6 5.1A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
    b.innerHTML = eye;
    b.onclick = () => { const show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; b.innerHTML = show ? off : eye; inp.focus(); };
    w.append(b);
  });
}
function openSettings() { renderSettings(); $('#settingsOverlay').hidden = false; }
async function saveSettings() { await saveMeta('settings', S.settings); }

/* ---------- Événements ---------- */
function wire() {
  $('#menuBtn').onclick = () => { if (innerWidth <= 860) { $('#sidebar').classList.add('open'); $('#scrim').classList.add('open'); } };
  $('#scrim').onclick = closeSidebar;
  $('#sidebar').addEventListener('click', e => {
    const a = e.target.closest('.nav-item'); if (!a) return;
    if (a.dataset.label) setView('label', a.dataset.label); else setView(a.dataset.view);
  });
  $('#search').addEventListener('input', debounce(e => { S.query = e.target.value; render(); }, 120));
  $('#viewBtn').onclick = async () => {
    S.settings.layout = S.settings.layout === 'grid' ? 'list' : 'grid';
    document.body.classList.toggle('list-view', S.settings.layout === 'list');
    await saveSettings();
  };
  $('#syncBtn').onclick = () => syncNow(true);
  $('#settingsBtn').onclick = openSettings;
  $('#composerCollapsed').onclick = e => { if (!e.target.closest('button')) startNew('text'); };
  $('#newListBtn').onclick = () => startNew('list');
  $('#newImageBtn').onclick = () => pickImages(async files => { const imgs = []; for (const f of files) imgs.push(await addImageFile(f, f.name)); const n = newNote({ images: imgs, labels: S.view.type === 'label' ? [S.view.label] : [] }); await persist(n); render(); Editor.open(n); });
  $('#fab').onclick = () => startNew('text');

  $('#main').addEventListener('click', async e => {
    if (e.target.id === 'emptyImport') return openSettings();
    if (e.target.id === 'emptyTrash') {
      const t = [...S.notes.values()].filter(n => n.trashed);
      if (!confirm(`Supprimer définitivement ${t.length} note(s) ?`)) return;
      for (const n of t) await removeNote(n.id);
      return render();
    }
    if (e.target.closest('a[href]')) return;
    const card = e.target.closest('.card'); if (!card) return;
    const n = S.notes.get(card.dataset.id); if (!n) return;
    const btn = e.target.closest('[data-act]');
    if (btn) {
      e.stopPropagation();
      if (btn.dataset.act === 'color') return colorPopover(btn, n);
      if (btn.dataset.act === 'labels') return labelPopover(btn, n);
      return act(n, btn.dataset.act);
    }
    const box = e.target.closest('.card-list .box');
    if (box && !n.trashed) { const it = n.items.find(i => i.id === box.closest('li').dataset.item); it.checked = !it.checked; await update(n, {}); return render(); }
    Editor.open(n);
  });
  $('#main').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('card')) Editor.open(S.notes.get(e.target.dataset.id)); });

  // Overlays
  $$('.overlay [data-close]').forEach(b => b.onclick = () => b.closest('.overlay').hidden = true);
  $$('#settingsOverlay, #labelsOverlay').forEach(o => o.addEventListener('pointerdown', e => { if (e.target === o) o.hidden = true; }));
  $('#settingsOverlay').addEventListener('click', e => {
    if (e.target.id === 'pickDir') connectFolder();
    if (e.target.id === 'unpickDir') disconnectFolder();
    if (e.target.id === 'syncNowBtn' || e.target.id === 'ghSyncBtn') syncNow(true).then(renderSettings);
    if (e.target.id === 'ghOff') disconnectGitHub();
    if (e.target.id === 'davOff') disconnectDav();
    if (e.target.id === 'passChangeBtn') { const f = $('#passForm'); f.hidden = !f.hidden; if (!f.hidden) { addEyes(f); $('#newPass1').focus(); } }
    const rl = e.target.closest('[data-relay]'); if (rl) { S.relayTab = rl.dataset.relay; renderSettings(); }
    const th = e.target.closest('[data-theme]');
    if (th) { S.settings.theme = th.dataset.theme; applyTheme(); saveSettings(); }
  });
  $('#settingsOverlay').addEventListener('submit', async e => {
    if (e.target.id === 'davForm') {
      e.preventDefault();
      const rep = $('#davReport'), btn = $('#davConnect');
      rep.hidden = false; rep.className = 'report'; rep.textContent = 'Connexion à kDrive…'; btn.disabled = true;
      try { await connectDav({ id: $('#davId').value, user: $('#davUser').value, pass: $('#davPass').value, path: $('#davPath').value, url: S.davTestUrl }); }
      catch (err) { rep.className = 'report err'; rep.textContent = 'Connexion impossible : ' + (err instanceof TypeError ? 'requête bloquée avant d\'atteindre kDrive (réseau, identifiant kDrive erroné, ou blocage du navigateur). Détail : ' + err.message : err.message); }
      finally { btn.disabled = false; }
      return;
    }
    if (e.target.id === 'passForm') {
      e.preventDefault();
      const rep = $('#passReport'), btn = $('#passGo');
      rep.hidden = false; rep.className = 'report'; rep.textContent = 'Calcul de la nouvelle clé et rechiffrement de toutes les notes…'; btn.disabled = true;
      try { await changePassphrase($('#newPass1').value, $('#newPass2').value); renderSettings(); snack('Phrase de passe changée : tout est rechiffré'); }
      catch (err) { rep.className = 'report err'; rep.textContent = 'Impossible : ' + err.message; }
      finally { btn.disabled = false; }
      return;
    }
    if (e.target.id !== 'ghForm') return;
    e.preventDefault();
    const rep = $('#ghReport'), btn = $('#ghConnect');
    rep.hidden = false; rep.className = 'report'; rep.textContent = 'Vérification de l\'accès et calcul de la clé…'; btn.disabled = true;
    try { if (!(await connectGitHub($('#ghRepo').value, $('#ghToken').value, $('#ghPass').value, $('#ghPass2').value))) { rep.hidden = true; } }
    catch (err) { rep.className = 'report err'; rep.textContent = 'Connexion impossible : ' + (err instanceof TypeError ? 'pas de réseau' : err.message); }
    finally { btn.disabled = false; }
  });
  $('#settingsOverlay').addEventListener('input', e => {
    const meter = { ghPass: '#ghPassMeter', newPass1: '#newPassMeter' }[e.target.id];
    if (!meter) return;
    const st = Crypto.strength(e.target.value);
    $(meter).innerHTML = st.label ? `Solidité : <b style="color:${st.label === 'forte' ? '#3fa66b' : st.label === 'correcte' ? 'var(--accent)' : '#c03b3b'}">${st.label}</b> (~${st.bits} bits)` : '';
  });
  $('#settingsOverlay').addEventListener('change', async e => {
    if (e.target.id !== 'encFolder') return;
    if (!e.target.checked && !confirm('Désactiver le chiffrement de la copie dossier ? Les nouvelles copies seront en clair. Si le dossier contient déjà une copie chiffrée, choisis plutôt un autre dossier vide.')) { e.target.checked = true; return; }
    S.settings.encryptFolder = e.target.checked; await saveSettings();
    syncNow(true);
  });
  $('#autoSync').onchange = e => { S.settings.autoSync = e.target.checked; saveSettings(); };
  $('#checkedBottom').onchange = e => { S.settings.checkedBottom = e.target.checked; saveSettings(); render(); };
  $('#importZipBtn').onclick = () => { $('#zipInput').value = ''; $('#zipInput').click(); };
  $('#importFolderBtn').onclick = () => { $('#folderInput').value = ''; $('#folderInput').click(); };
  $('#zipInput').onchange = e => e.target.files[0] && runImport(r => Keep.fromZip(e.target.files[0], r));
  $('#folderInput').onchange = e => e.target.files.length && runImport(r => Keep.fromFiles(e.target.files, r));
  $('#exportBtn').onclick = exportAll;
  $('#restoreBtn').onclick = () => { $('#restoreInput').value = ''; $('#restoreInput').click(); };
  $('#restoreInput').onchange = e => e.target.files[0] && restoreAll(e.target.files[0]);

  // Libellés
  $('#editLabelsBtn').onclick = () => { renderLabelsPanel(); $('#labelsOverlay').hidden = false; $('#newLabelInput').focus(); };
  $('#newLabelForm').onsubmit = async e => { e.preventDefault(); const v = $('#newLabelInput').value.trim(); if (!v) return; await ensureLabels([v]); $('#newLabelInput').value = ''; renderLabelsPanel(); renderNav(); };
  $('#labelsList').addEventListener('change', e => { const r = e.target.closest('.label-row'); if (r && e.target.matches('input')) renameLabel(r.dataset.l, e.target.value); });
  $('#labelsList').addEventListener('click', e => { const r = e.target.closest('.label-row'); if (r && e.target.closest('[data-del]')) deleteLabel(r.dataset.l); });

  // Clavier
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); Editor.save.flush(); syncNow(true); return; }
    if (e.key === 'Escape') {
      if (!$('#popover').hidden) return closePopover();
      if ($('.lightbox')) return $('.lightbox').remove();
      if (S.editing) return Editor.close();
      $$('.overlay').forEach(o => o.hidden = true);
      if (document.activeElement === $('#search')) { $('#search').value = ''; S.query = ''; render(); $('#search').blur(); }
      return;
    }
    const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if (typing || S.editing || e.ctrlKey || e.metaKey || e.altKey || $$('.overlay').some(o => !o.hidden)) return;
    if (e.key === '/') { e.preventDefault(); $('#search').focus(); }
    if (e.key === 'c') { e.preventDefault(); startNew('text'); }
    if (e.key === 'l') { e.preventDefault(); startNew('list'); }
  });
  // Coller une image depuis le presse-papiers dans l'éditeur
  document.addEventListener('paste', async e => {
    if (!S.editing) return;
    const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    const n = S.editing;
    for (const f of files) n.images.push(await addImageFile(f, f.name));
    Editor.isNew = false; await update(n, {}); Editor.load(n);
  });
  const maybeSync = () => { if ((hasRelay() || S.dirOk) && S.settings.autoSync && Date.now() - S.sync.last > 20000) syncNow(false); };
  window.addEventListener('focus', maybeSync);
  window.addEventListener('online', maybeSync);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { Editor.save.flush(); if (S.sync.state === 'pending' && (hasRelay() || S.dirOk)) syncNow(false); }
    else maybeSync();
  });
  setInterval(renderSyncStatus, 60000);
}


/* ---------- Réordonner les notes (souris : glisser ; doigt : appui long puis glisser) ---------- */
function wireCardDrag() {
  const main = $('#main');
  let st = null; // {card, id, x, y, pointerId, active, timer, touch}
  let suppressClick = false;
  const canDrag = () => !S.query && S.view.type !== 'trash' && !S.editing;
  const start = () => {
    st.active = true;
    st.card.classList.add('dragging');
    document.body.classList.add('card-dragging');
    if (navigator.vibrate && st.touch) navigator.vibrate(15);
    try { st.card.setPointerCapture(st.pointerId); } catch { }
  };
  main.addEventListener('pointerdown', e => {
    if (e.button > 0 || !canDrag()) return;
    const card = e.target.closest('.card');
    if (!card || e.target.closest('button, a, .box, input, textarea')) return;
    st = { card, id: card.dataset.id, x: e.clientX, y: e.clientY, pointerId: e.pointerId, active: false, touch: e.pointerType !== 'mouse' };
    if (st.touch) st.timer = setTimeout(() => st && start(), 380);
  });
  main.addEventListener('pointermove', e => {
    if (!st || e.pointerId !== st.pointerId) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y, dist = Math.hypot(dx, dy);
    if (!st.active) {
      if (st.touch) { if (dist > 10) { clearTimeout(st.timer); st = null; } return; } // l'utilisateur fait défiler
      if (dist > 6) start(); else return;
    }
    e.preventDefault();
    const under = document.elementFromPoint(e.clientX, e.clientY)?.closest('.card');
    if (under && under !== st.card && under.parentElement === st.card.parentElement) {
      const r = under.getBoundingClientRect();
      const before = e.clientY < r.top + r.height / 2;
      under.parentElement.insertBefore(st.card, before ? under : under.nextSibling);
    }
    if (e.clientY < 70) window.scrollBy(0, -14); else if (e.clientY > innerHeight - 70) window.scrollBy(0, 14);
  });
  const finish = async e => {
    if (!st) return;
    clearTimeout(st.timer);
    const s0 = st; st = null;
    if (!s0.active) return;
    s0.card.classList.remove('dragging');
    document.body.classList.remove('card-dragging');
    suppressClick = true; setTimeout(() => suppressClick = false, 50);
    if (e.type === 'pointercancel') return render();
    const cards = $$('.card', s0.card.parentElement);
    const i = cards.indexOf(s0.card);
    const key = c => orderKey(S.notes.get(c.dataset.id));
    const prev = cards[i - 1], next = cards[i + 1];
    let order;
    if (prev && next) order = (key(prev) + key(next)) / 2;
    else if (prev) order = key(prev) - 60000;
    else if (next) order = key(next) + 60000;
    else return;
    const n = S.notes.get(s0.id);
    if (order === orderKey(n)) return;
    await update(n, { order });
    render();
  };
  main.addEventListener('pointerup', finish);
  main.addEventListener('pointercancel', finish);
  main.addEventListener('click', e => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);
  main.addEventListener('contextmenu', e => { if (st || e.target.closest('.card.dragging')) e.preventDefault(); });
  document.addEventListener('touchmove', e => { if (st?.active) e.preventDefault(); }, { passive: false });
}

/* ---------- Démarrage ---------- */
async function purgeTrash() {
  const lim = Date.now() - TRASH_DAYS * 864e5;
  for (const n of [...S.notes.values()]) if (n.trashed && n.trashedAt && n.trashedAt < lim) await removeNote(n.id);
}
async function handleShareTarget() {
  const p = new URLSearchParams(location.search);
  const t = p.get('title'), x = p.get('text'), u = p.get('url');
  if (p.has('new')) { history.replaceState(null, '', location.pathname); return startNew('text'); }
  if (!t && !x && !u) return;
  history.replaceState(null, '', location.pathname);
  const text = [x, u && !(x || '').includes(u) ? u : ''].filter(Boolean).join('\n');
  const n = newNote({ title: t || '', text });
  await persist(n); render(); Editor.open(n);
}

async function init() {
  await DB.open();
  const [notes, labels, tombs, settings, dir, last, gh, dav, cr] = await Promise.all([DB.all('notes'), DB.get('meta', 'labels'), DB.get('meta', 'tombstones'), DB.get('meta', 'settings'), DB.get('meta', 'dir'), DB.get('meta', 'lastSync'), DB.get('meta', 'gh'), DB.get('meta', 'dav'), DB.get('meta', 'crypto')]);
  notes.forEach(n => S.notes.set(n.id, n));
  S.labels = labels || [];
  S.tombstones = tombs || {};
  Object.assign(S.settings, settings || {});
  S.sync.last = last || 0;
  S.gh = gh || null;
  S.dav = dav || null;
  S.crypto = cr || null;
  if (gh || dav) S.sync.state = 'ok';
  if (dir) { S.dir = dir; S.sync.state = 'ok'; try { S.dirOk = (await dir.queryPermission({ mode: 'readwrite' })) === 'granted'; } catch { S.dirOk = false; } }
  document.body.classList.toggle('list-view', S.settings.layout === 'list');
  applyTheme();
  wire(); wireEditor(); wireCardDrag();
  await purgeTrash();
  render();
  await handleShareTarget();
  if (hasRelay() || S.dirOk) syncNow(false);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => { });
  if (navigator.storage?.persist) navigator.storage.persist();
}
init().catch(e => { document.body.innerHTML = `<p style="padding:24px;font-family:sans-serif">PersoNotes n'a pas pu démarrer : ${esc(e.message)}</p>`; });
