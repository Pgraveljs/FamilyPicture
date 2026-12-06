// Interface : frise années/mois, grille de vignettes, filtres, visionneuse, classement.
'use strict';

const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet',
  'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const $ = (sel) => document.querySelector(sel);
const nf = new Intl.NumberFormat('fr-CA');
const dayFmt = new Intl.DateTimeFormat('fr-CA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

const state = {
  items: [],
  view: 'all',      // all | favorites | review
  year: null,
  month: null,      // 1..12
  type: 'all',      // all | photo | video
  device: '',
  list: [],         // éléments affichés, dans l'ordre
  viewerIndex: -1,
  dirty: false,
};

// ---------- Outils ----------
function parseDate(iso) {
  if (!iso) return null;
  const [d, t = '00:00:00'] = iso.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [h, mi, s] = t.split(':').map(Number);
  return new Date(y, m - 1, day, h, mi, s);
}
const yearOf = (it) => (it.date ? +it.date.slice(0, 4) : null);
const monthOf = (it) => (it.date ? +it.date.slice(5, 7) : null);

function plural(n, one, many) { return `${nf.format(n)} ${n > 1 ? many : one}`; }

function countLabel(items) {
  const v = items.filter((i) => i.type === 'video').length;
  const p = items.length - v;
  const parts = [];
  if (p) parts.push(plural(p, 'photo', 'photos'));
  if (v) parts.push(plural(v, 'vidéo', 'vidéos'));
  return parts.join(' · ') || 'Aucune photo';
}

function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const c of children) if (c != null) e.append(c);
  return e;
}

// ---------- Filtres ----------
function baseFiltered() {
  return state.items.filter((it) =>
    (state.type === 'all' || it.type === state.type) &&
    (!state.device || it.device === state.device));
}

function computeList() {
  let list = baseFiltered();
  if (state.view === 'review') list = list.filter((i) => !i.date);
  else {
    list = list.filter((i) => i.date);
    if (state.view === 'favorites') list = list.filter((i) => i.fav);
    if (state.year) list = list.filter((i) => yearOf(i) === state.year);
    if (state.month) list = list.filter((i) => monthOf(i) === state.month);
  }
  list.sort((a, b) => (b.date || b.name).localeCompare(a.date || a.name));
  state.list = list;
}

// ---------- Barre de gauche ----------
function renderSidebar() {
  const dated = state.items.filter((i) => i.date);
  $('#count-all').textContent = nf.format(dated.length);
  $('#count-fav').textContent = nf.format(state.items.filter((i) => i.fav).length);
  const review = state.items.filter((i) => !i.date).length;
  $('#count-review').textContent = review ? nf.format(review) : '';
  $('#nav-review').classList.toggle('attention', review > 0);

  document.querySelectorAll('.nav-item').forEach((b) =>
    b.classList.toggle('active', b.dataset.view === state.view && !state.year));

  const byYear = new Map();
  for (const it of dated) {
    const y = yearOf(it);
    if (!byYear.has(y)) byYear.set(y, new Map());
    const months = byYear.get(y);
    months.set(monthOf(it), (months.get(monthOf(it)) || 0) + 1);
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  const nav = $('#years');
  nav.replaceChildren();
  for (const y of years) {
    const months = byYear.get(y);
    const total = [...months.values()].reduce((a, b) => a + b, 0);
    nav.append(el('button', {
      class: `year-btn${state.year === y && !state.month ? ' active' : ''}`,
      onclick: () => select({ view: 'all', year: state.year === y && !state.month ? null : y, month: null }),
    }, el('span', {}, String(y)), el('em', {}, nf.format(total))));
    if (state.year === y) {
      const box = el('div', { class: 'months' });
      for (const m of [...months.keys()].sort((a, b) => b - a)) {
        box.append(el('button', {
          class: `month-btn${state.month === m ? ' active' : ''}`,
          onclick: () => select({ view: 'all', year: y, month: m }),
        }, el('span', {}, MONTHS[m - 1]), el('em', {}, nf.format(months.get(m)))));
      }
      nav.append(box);
    }
  }
}

function renderDevices() {
  const counts = new Map();
  for (const it of state.items) if (it.device) counts.set(it.device, (counts.get(it.device) || 0) + 1);
  const sel = $('#filter-device');
  const keep = state.device;
  sel.replaceChildren(el('option', { value: '' }, 'Tous les appareils'));
  for (const [d, n] of [...counts].sort((a, b) => b[1] - a[1])) {
    sel.append(el('option', { value: d }, `${d} (${nf.format(n)})`));
  }
  sel.value = counts.has(keep) ? keep : '';
  state.device = sel.value;
}

// ---------- Grille ----------
let observer = null;

function renderGrid() {
  computeList();
  const grid = $('#grid');
  const empty = $('#empty');
  grid.replaceChildren();
  grid.scrollTop = 0;
  observer?.disconnect();

  // Titre
  let title = 'Toutes les photos';
  if (state.view === 'favorites') title = 'Favoris';
  if (state.view === 'review') title = 'À vérifier';
  if (state.year) title = state.month ? `${MONTHS[state.month - 1]} ${state.year}` : String(state.year);
  $('#title').textContent = title;
  $('#subtitle').textContent = state.view === 'review'
    ? 'Ces photos n’ont pas de date. Ouvrez-en une pour choisir sa date.'
    : countLabel(state.list);

  if (!state.list.length) {
    grid.hidden = true;
    empty.hidden = false;
    empty.replaceChildren(emptyMessage());
    return;
  }
  grid.hidden = false;
  empty.hidden = true;

  // Regroupement par mois
  const groups = [];
  let current = null;
  state.list.forEach((it, index) => {
    const key = it.date ? it.date.slice(0, 7) : 'sans-date';
    if (!current || current.key !== key) { current = { key, items: [], start: index }; groups.push(current); }
    current.items.push(it);
  });

  const tile = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--tile'), 10) || 180;
  const cols = Math.max(1, Math.floor((grid.clientWidth - 56 + 6) / (tile + 6)));
  const cell = (grid.clientWidth - 56) / cols;

  observer = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      fillSection(e.target);
      observer.unobserve(e.target);
    }
  }, { root: grid, rootMargin: '1500px 0px' });

  for (const g of groups) {
    const label = g.key === 'sans-date'
      ? 'Photos sans date'
      : `${MONTHS[+g.key.slice(5, 7) - 1]} ${g.key.slice(0, 4)}`;
    const tiles = el('div', { class: 'tiles' });
    tiles.style.minHeight = `${Math.ceil(g.items.length / cols) * cell}px`;
    const section = el('section', { class: 'month-section' },
      el('h3', {}, label, el('span', {}, countLabel(g.items))), tiles);
    section._group = g;
    grid.append(section);
    observer.observe(section);
  }
}

function fillSection(section) {
  const { items, start } = section._group;
  const tiles = section.querySelector('.tiles');
  const frag = document.createDocumentFragment();
  items.forEach((it, i) => {
    const img = el('img', { loading: 'lazy', decoding: 'async', alt: '', src: `fp://thumb/${it.id}` });
    const btn = el('button', { class: 'tile', 'data-id': it.id, title: it.name, onclick: () => openViewer(start + i) }, img);
    img.onload = () => img.classList.add('loaded');
    img.onerror = () => btn.classList.add('broken');
    if (it.type === 'video') btn.append(el('span', { class: 'badge' }, '▶ Vidéo'));
    if (it.fav) btn.append(el('span', { class: 'heart' }, '♥'));
    frag.append(btn);
  });
  tiles.append(frag);
  tiles.style.minHeight = '';
}

function emptyMessage() {
  if (!state.items.length) {
    return el('div', {},
      el('h3', {}, 'Bienvenue !'),
      el('p', {}, 'Pour commencer, glissez vos photos et vidéos sur cette fenêtre, ou copiez-les dans le dossier « À classer ». L’application les range automatiquement par année et par mois.'),
      el('button', { class: 'btn btn-primary', onclick: () => window.api.openFolder('inbox') }, 'Ouvrir le dossier « À classer »'));
  }
  if (state.view === 'review') return el('div', {}, el('h3', {}, 'Tout est en ordre ✓'), el('p', {}, 'Toutes vos photos ont une date.'));
  if (state.view === 'favorites' && !state.year) {
    return el('div', {}, el('h3', {}, 'Aucun favori pour l’instant'), el('p', {}, 'Ouvrez une photo et cliquez sur « ♡ Favori » pour la retrouver ici.'));
  }
  return el('div', {}, el('h3', {}, 'Aucune photo'), el('p', {}, 'Aucune photo ne correspond à ces filtres.'));
}

function select(changes) {
  Object.assign(state, changes);
  renderSidebar();
  renderGrid();
}

// ---------- Visionneuse ----------
function openViewer(index) {
  state.viewerIndex = index;
  $('#viewer').hidden = false;
  showCurrent();
}

function closeViewer() {
  $('#viewer').hidden = true;
  $('#v-stage').replaceChildren();
  if (state.dirty) { state.dirty = false; renderSidebar(); renderGrid(); }
}

function showCurrent() {
  const it = state.list[state.viewerIndex];
  if (!it) { closeViewer(); return; }
  const stage = $('#v-stage');
  if (it.type === 'video') {
    stage.replaceChildren(el('video', { src: `fp://media/${it.id}`, controls: '', autoplay: '' }));
  } else {
    const img = el('img', { src: `fp://view/${it.id}`, alt: it.name });
    img.onerror = () => { img.onerror = null; img.src = `fp://thumb/${it.id}`; };
    stage.replaceChildren(img);
  }
  $('#v-ambient').style.backgroundImage = `url("fp://thumb/${it.id}")`;
  const d = parseDate(it.date);
  $('#v-date').textContent = d
    ? `${dayFmt.format(d)} à ${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`
    : 'Date inconnue';
  $('#v-meta').textContent = [it.device, it.name, `${state.viewerIndex + 1} / ${state.list.length}`]
    .filter(Boolean).join('  ·  ');
  $('#v-fav').textContent = it.fav ? '♥ Favori' : '♡ Favori';
  $('#v-fav').classList.toggle('on', it.fav);
  $('#v-setdate').hidden = !!it.date;
  $('#v-date-input').value = '';
  $('#v-prev').disabled = state.viewerIndex <= 0;
  $('#v-next').disabled = state.viewerIndex >= state.list.length - 1;
}

function move(delta) {
  const i = state.viewerIndex + delta;
  if (i >= 0 && i < state.list.length) { state.viewerIndex = i; showCurrent(); }
}

async function toggleFavorite() {
  const it = state.list[state.viewerIndex];
  if (!it) return;
  it.fav = !it.fav;
  await window.api.setFavorite(it.id, it.fav);
  const tile = document.querySelector(`.tile[data-id="${it.id}"]`);
  if (tile) {
    tile.querySelector('.heart')?.remove();
    if (it.fav) tile.append(el('span', { class: 'heart' }, '♥'));
  }
  state.dirty = true;
  showCurrent();
}

$('#v-setdate').addEventListener('submit', async (e) => {
  e.preventDefault();
  const it = state.list[state.viewerIndex];
  const [year, month, day] = $('#v-date-input').value.split('-').map(Number);
  if (!it || !year) return;
  try {
    const updated = await window.api.setDate(it.id, { year, month, day });
    Object.assign(it, updated);
    state.list.splice(state.viewerIndex, 1); // elle quitte « À vérifier »
    state.dirty = true;
    if (state.viewerIndex >= state.list.length) state.viewerIndex = state.list.length - 1;
    if (state.viewerIndex < 0) closeViewer(); else showCurrent();
  } catch (err) {
    alert(`Impossible de ranger cette photo :\n${err.message}`);
  }
});

$('#v-close').onclick = closeViewer;
$('#v-prev').onclick = () => move(-1);
$('#v-next').onclick = () => move(1);
$('#v-fav').onclick = toggleFavorite;
$('#v-show').onclick = () => window.api.showInFolder(state.list[state.viewerIndex]?.id);

document.addEventListener('keydown', (e) => {
  if ($('#viewer').hidden || e.target.tagName === 'INPUT') return;
  if (e.key === 'Escape') closeViewer();
  else if (e.key === 'ArrowLeft') move(-1);
  else if (e.key === 'ArrowRight') move(1);
  else if (e.key.toLowerCase() === 'f') toggleFavorite();
});

// ---------- Classement ----------
let inboxCount = 0;

async function refreshInbox() {
  const info = await window.api.info();
  inboxCount = info.inbox;
  const card = $('#inbox-card');
  card.classList.toggle('has-items', inboxCount > 0);
  $('#inbox-title').textContent = inboxCount
    ? `${plural(inboxCount, 'nouvelle photo', 'nouvelles photos')} à classer`
    : 'Rien à classer';
  $('#inbox-sub').textContent = inboxCount
    ? (inboxCount > 1 ? 'Elles seront rangées' : 'Elle sera rangée') + ' par année et par mois.'
    : 'Glissez des photos sur la fenêtre, ou déposez-les dans « À classer ».';
  $('#btn-classify').hidden = inboxCount === 0;
}

function showModal(title) {
  $('#modal').hidden = false;
  $('#m-title').textContent = title;
  $('#m-bar').style.width = '0';
  $('#m-count').textContent = '';
  $('#m-file').textContent = '';
  $('#m-summary').hidden = true;
  $('#m-close').hidden = true;
}

function showSummary(s) {
  if (!s) { $('#modal').hidden = true; return; }
  $('#m-title').textContent = 'Classement terminé ✓';
  $('#m-bar').style.width = '100%';
  $('#m-count').textContent = '';
  $('#m-file').textContent = '';
  const ul = $('#m-summary');
  ul.replaceChildren();
  const line = (txt) => ul.append(el('li', {}, txt));
  line(`✅ ${plural(s.classes, 'photo rangée', 'photos rangées')}`);
  if (s.doublons) line(`🔁 ${plural(s.doublons, 'doublon mis de côté', 'doublons mis de côté')} (dossier « Doublons »)`);
  if (s.aVerifier) line(`⚠️ ${plural(s.aVerifier, 'photo sans date', 'photos sans date')} : voir « À vérifier »`);
  if (s.ignores) line(`📄 ${plural(s.ignores, 'fichier ignoré', 'fichiers ignorés')} (pas une photo ni une vidéo)`);
  for (const e of s.erreurs.slice(0, 5)) ul.append(el('li', { class: 'err' }, `Erreur : ${e.file} : ${e.message}`));
  ul.hidden = false;
  $('#m-close').hidden = false;
}

async function afterClassify(summary) {
  showSummary(summary);
  state.items = await window.api.list();
  renderDevices();
  renderSidebar();
  renderGrid();
  refreshInbox();
}

$('#btn-classify').onclick = async () => afterClassify(await window.api.classify());
$('#btn-open-inbox').onclick = () => window.api.openFolder('inbox');
$('#m-close').onclick = () => { $('#modal').hidden = true; };

window.api.on('import:copying', () => showModal('Copie des photos…'));
window.api.on('classify:start', () => showModal('Classement en cours…'));
window.api.on('classify:progress', ({ done, total, file }) => {
  $('#m-bar').style.width = `${(done / Math.max(total, 1)) * 100}%`;
  $('#m-count').textContent = `${nf.format(done)} sur ${nf.format(total)}`;
  $('#m-file').textContent = file;
});

// Glisser-déposer des photos sur la fenêtre
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; $('#drop').hidden = false; });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop').hidden = true; } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('#drop').hidden = true;
  const files = [...e.dataTransfer.files];
  if (files.length) afterClassify(await window.api.importDropped(files));
});

// ---------- Barre d'outils ----------
document.querySelectorAll('.nav-item').forEach((b) => {
  b.onclick = () => select({ view: b.dataset.view, year: null, month: null });
});
document.querySelectorAll('.segmented button').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('.segmented button').forEach((x) => x.classList.toggle('active', x === b));
    select({ type: b.dataset.type });
  };
});
$('#filter-device').onchange = (e) => select({ device: e.target.value });

const zoom = $('#zoom');
function applyZoom(v) { document.documentElement.style.setProperty('--tile', `${v}px`); }
try { const z = localStorage.getItem('zoom'); if (z) zoom.value = z; } catch { /* rien */ }
applyZoom(zoom.value);
zoom.oninput = () => applyZoom(zoom.value);
zoom.onchange = () => { try { localStorage.setItem('zoom', zoom.value); } catch { /* rien */ } renderGrid(); };

let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(renderGrid, 250); });

// ---------- Démarrage ----------
(async () => {
  state.items = await window.api.list();
  renderDevices();
  renderSidebar();
  renderGrid();
  refreshInbox();
  setInterval(() => { if (document.hasFocus() && $('#modal').hidden) refreshInbox(); }, 4000);
  window.addEventListener('focus', refreshInbox);
})();
