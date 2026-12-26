// Interface : frise années/mois, grille de vignettes, filtres, visionneuse, classement.
'use strict';

const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet',
  'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const $ = (sel) => document.querySelector(sel);
const nf = new Intl.NumberFormat('fr-CA');
const dayFmt = new Intl.DateTimeFormat('fr-CA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

const state = {
  items: [],
  view: 'all',      // all | review | trash | duplicates | album | groups | guide
  album: null,      // nom de l'album affiché
  albums: [],       // [{ name, ids: Set }] : regroupements sans copie
  groups: [],       // regroupements temporaires (copies pour exporter)
  favOnly: false,   // ♥ Favoris seulement (combinable avec année/mois)
  year: null,
  month: null,      // 1..12
  type: 'all',      // all | photo | video
  device: '',
  search: '',
  from: '',         // période « du » (AAAA-MM-JJ)
  to: '',           // période « au »
  dups: { count: 0, bytes: 0 },
  list: [],         // éléments affichés, dans l'ordre
  viewerIndex: -1,
  dirty: false,
  selecting: false,     // mode « choisir des photos » (album, date, export) ou « effacer »
  pickMode: 'choose',   // choose | delete
  selected: new Set(),  // empreintes choisies : gardées en changeant d'année ou de mois (un voyage peut chevaucher deux mois)
  lastPick: -1,         // dernière photo cliquée, pour Maj + clic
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

function formatSize(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toLocaleString('fr-CA', { maximumFractionDigits: 1 })} Go`;
  return `${Math.max(1, Math.round(bytes / 1024 ** 2)).toLocaleString('fr-CA')} Mo`;
}

// ---------- Filtres ----------
// Texte de recherche sans accents ni majuscules : « fevrier » trouve « Février ».
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function searchText(it) {
  if (it._search == null) {
    const m = monthOf(it);
    it._search = norm([it.name, it.device || '', m ? MONTHS[m - 1] : '', yearOf(it) || ''].join(' '));
  }
  return it._search;
}

function activeFilterCount() {
  return [state.search.trim(), state.from, state.to, state.device].filter(Boolean).length;
}

// Filtres valables partout : type, appareil, recherche, période.
function baseFiltered() {
  const words = norm(state.search).split(/\s+/).filter(Boolean);
  return state.items.filter((it) => {
    if (state.type !== 'all' && it.type !== state.type) return false;
    if (state.device && it.device !== state.device) return false;
    if (words.length && !words.every((w) => searchText(it).includes(w))) return false;
    if (state.from || state.to) {
      const day = it.date ? it.date.slice(0, 10) : null;
      if (!day || (state.from && day < state.from) || (state.to && day > state.to)) return false;
    }
    return true;
  });
}

// Photos de la bibliothèque (hors corbeille), avec date, après filtres et favoris.
function datedFiltered() {
  return baseFiltered().filter((i) => !i.trashed && i.date && (!state.favOnly || i.fav));
}

function computeList() {
  let list;
  if (state.view === 'duplicates' || state.view === 'groups' || state.view === 'guide') list = [];
  else if (state.view === 'album') {
    const album = albumByName(state.album);
    list = album ? baseFiltered().filter((i) => !i.trashed && album.ids.has(i.id) && (!state.favOnly || i.fav)) : [];
  }
  else if (state.view === 'trash') list = baseFiltered().filter((i) => i.trashed);
  else if (state.view === 'review') list = baseFiltered().filter((i) => !i.trashed && !i.date);
  else {
    list = datedFiltered();
    if (state.year) list = list.filter((i) => yearOf(i) === state.year);
    if (state.month) list = list.filter((i) => monthOf(i) === state.month);
  }
  list.sort((a, b) => (b.date || b.name).localeCompare(a.date || a.name));
  state.list = list;
}

// ---------- Barre de gauche ----------
function renderSidebar() {
  const live = state.items.filter((i) => !i.trashed);
  $('#count-all').textContent = nf.format(live.filter((i) => i.date).length);
  $('#count-fav').textContent = nf.format(live.filter((i) => i.fav).length);
  const review = live.filter((i) => !i.date).length;
  $('#count-review').textContent = review ? nf.format(review) : '';
  $('#nav-review').classList.toggle('attention', review > 0);
  updateTabDot();
  const trashed = state.items.length - live.length;
  $('#count-trash').textContent = trashed ? nf.format(trashed) : '';
  $('#count-dups').textContent = state.dups.count ? nf.format(state.dups.count) : '';

  // « Favoris » est actif quand on filtre sur les favoris sans année choisie.
  const activeNav = state.view !== 'all' ? state.view : (state.year ? null : (state.favOnly ? 'favorites' : 'all'));
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.view === activeNav));
  renderAlbumsNav();
  const n = activeFilterCount();
  $('#filters-badge').textContent = n;
  $('#filters-badge').hidden = !n;

  // Années et mois : comptés avec les filtres en cours (favoris, appareil, recherche…).
  const byYear = new Map();
  for (const it of datedFiltered()) {
    const y = yearOf(it);
    if (!byYear.has(y)) byYear.set(y, new Map());
    const months = byYear.get(y);
    months.set(monthOf(it), (months.get(monthOf(it)) || 0) + 1);
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  const nav = $('#years');
  nav.replaceChildren();
  nav.previousElementSibling.hidden = !years.length;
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

// keepScroll : on garde la position (fermeture de la visionneuse, redimensionnement, rechargement).
function renderGrid({ keepScroll = false } = {}) {
  computeList();
  const grid = $('#grid');
  const empty = $('#empty');
  const previousScroll = grid.scrollTop;
  grid.replaceChildren();
  grid.scrollTop = 0;
  observer?.disconnect();

  renderHeader();

  if (state.view === 'duplicates') {
    grid.hidden = true;
    empty.hidden = false;
    empty.replaceChildren(duplicatesPanel());
    return;
  }
  if (state.view === 'groups') {
    grid.hidden = true;
    empty.hidden = false;
    empty.replaceChildren(groupsPanel());
    return;
  }
  if (state.view === 'guide') {
    grid.hidden = true;
    empty.hidden = false;
    empty.classList.add('guide-mode');
    empty.replaceChildren(guidePanel());
    empty.scrollTop = 0;
    return;
  }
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
    const pickAll = canPick()
      ? el('button', { class: 'btn btn-link pick-month', onclick: () => pickGroup(g.items) }, groupPickLabel(g.items))
      : null;
    const section = el('section', { class: 'month-section' },
      el('h3', {}, label, el('span', {}, countLabel(g.items)), pickAll), tiles);
    section._group = g;
    grid.append(section);
    observer.observe(section);
  }
  if (keepScroll) grid.scrollTop = previousScroll;
}

function renderHeader() {
  const period = state.year ? (state.month ? `${MONTHS[state.month - 1]} ${state.year}` : String(state.year)) : null;
  let title = period || 'Toutes les photos';
  let subtitle = countLabel(state.list);
  if (state.favOnly && state.view === 'all') title = period ? `Favoris · ${period}` : 'Favoris';
  if (state.view === 'review') {
    title = 'À vérifier';
    subtitle = 'Ces photos n’ont pas de date. Ouvrez-en une pour lui donner sa date, ou « Choisir des photos » pour en dater plusieurs d’un coup.';
  }
  if (state.view === 'trash') {
    title = 'Corbeille';
    subtitle = state.list.length
      ? `${countLabel(state.list)} · Pour en récupérer une, ouvrez-la puis « Remettre dans mes photos ». Elles restent ici tant que la corbeille n’est pas vidée.`
      : '';
  }
  if (state.view === 'duplicates') { title = 'Doublons'; subtitle = ''; }
  if (state.view === 'album') {
    title = state.favOnly ? `${state.album} · favoris` : state.album;
    subtitle = state.list.length ? `${countLabel(state.list)} · album : les photos restent à leur place` : 'Album vide';
  }
  if (state.view === 'groups') { title = 'Regroupements temporaires'; subtitle = ''; }
  if (state.view === 'guide') { title = 'Guide d’utilisation'; subtitle = 'Comment fonctionne l’application, simplement.'; }
  document.body.classList.toggle('guide-open', state.view === 'guide');
  $('#empty').classList.toggle('guide-mode', state.view === 'guide');
  $('#title').textContent = title;
  $('#subtitle').textContent = subtitle;

  const actions = $('#view-actions');
  actions.replaceChildren();
  if (state.view === 'trash' && state.list.length) {
    actions.append(
      el('button', { class: 'btn btn-soft', onclick: restoreAllFlow }, icon('undo-2'), 'Tout remettre en place'),
      el('button', { class: 'btn btn-danger', onclick: emptyTrashFlow }, 'Vider la corbeille'),
    );
  }
  if (pickableView() && state.list.length && !state.selecting) {
    actions.append(el('button', { class: 'btn btn-soft', onclick: () => startPicking('choose') }, icon('square-check'), 'Choisir des photos'));
  }
  if (deletableView() && state.list.length && !state.selecting) {
    actions.append(el('button', { class: 'btn btn-soft btn-soft-danger', onclick: () => startPicking('delete') }, icon('trash-2'), 'Supprimer des photos'));
  }
  if (state.view === 'album' && !state.selecting) {
    if (state.list.length) {
      actions.append(el('button', {
        class: 'btn btn-soft',
        onclick: () => copyToGroupFlow(state.list.map((i) => i.id), state.album),
      }, icon('folder-up'), 'Copier pour exporter…'));
    }
    actions.append(
      el('button', { class: 'btn btn-soft', onclick: renameAlbumFlow }, 'Renommer'),
      el('button', { class: 'btn btn-soft btn-soft-danger', onclick: deleteAlbumFlow }, 'Supprimer l’album'),
    );
  }
  renderSelbar();
}

// ---------- Choisir des photos ----------
const pickableView = () => state.view === 'all' || state.view === 'review' || state.view === 'album';
const deletableView = () => state.view === 'all' || state.view === 'review';
const canPick = () => state.selecting && (state.pickMode === 'delete' ? deletableView() : pickableView());
const pickedItems = () => state.items.filter((i) => state.selected.has(i.id) && !i.trashed);
const groupPickLabel = (items) => (items.every((i) => state.selected.has(i.id)) ? 'Tout retirer' : 'Tout choisir');

function startPicking(mode = 'choose') {
  state.selecting = true;
  state.pickMode = mode;
  state.selected.clear();
  state.lastPick = -1;
  document.body.classList.add('selecting');
  document.body.classList.toggle('deleting', mode === 'delete');
  renderGrid({ keepScroll: true });
}

function stopPicking() {
  state.selecting = false;
  state.selected.clear();
  state.lastPick = -1;
  document.body.classList.remove('selecting', 'deleting');
  renderGrid({ keepScroll: true });
}

function setPicked(it, on) {
  if (on) state.selected.add(it.id); else state.selected.delete(it.id);
  document.querySelector(`.tile[data-id="${it.id}"]`)?.classList.toggle('picked', on);
}

function afterPick() {
  for (const section of document.querySelectorAll('.month-section')) {
    const btn = section.querySelector('.pick-month');
    if (btn) btn.textContent = groupPickLabel(section._group.items);
  }
  renderSelbar();
}

// Clic : choisit ou retire la photo. Maj + clic : toute la série depuis la photo cliquée avant.
function pickTile(index, range) {
  const it = state.list[index];
  if (!it) return;
  if (range && state.lastPick >= 0 && state.lastPick < state.list.length) {
    const on = state.selected.has(state.list[state.lastPick].id);
    const [a, b] = state.lastPick < index ? [state.lastPick, index] : [index, state.lastPick];
    for (let i = a; i <= b; i++) setPicked(state.list[i], on);
  } else {
    setPicked(it, !state.selected.has(it.id));
  }
  state.lastPick = index;
  afterPick();
}

function pickGroup(items) {
  const on = !items.every((i) => state.selected.has(i.id));
  for (const it of items) setPicked(it, on);
  afterPick();
}

function renderSelbar() {
  const show = canPick();
  $('#selbar').hidden = !show;
  if (!show) return;
  const picked = pickedItems();
  const n = picked.length;
  const del = state.pickMode === 'delete';
  for (const id of ['#sel-date', '#sel-album', '#sel-group']) $(id).hidden = del;
  $('#sel-trash').hidden = !del;
  $('#sel-trash').disabled = !n;
  if (del) {
    $('#sel-count').textContent = n ? `${countLabel(picked)} à mettre à la corbeille` : 'Supprimer des photos';
    $('#sel-hint').textContent = n
      ? 'Cliquez sur « Mettre à la corbeille » : une confirmation vous sera demandée.'
      : 'Cliquez sur les photos à supprimer. Astuce : Maj + clic coche toute une série.';
    $('#sel-remove').hidden = true;
    $('#sel-clear').hidden = !n;
    return;
  }
  // Photos sans date : donner une date est l'action principale.
  $('#sel-date').disabled = !n;
  $('#sel-date').className = state.view === 'review' ? 'btn btn-primary' : 'btn btn-soft';
  $('#sel-album').className = state.view === 'review' ? 'btn btn-soft' : 'btn btn-primary';
  $('#sel-count').textContent = n ? `${countLabel(picked)} ${n > 1 ? 'choisies' : 'choisie'}` : 'Aucune photo choisie';
  $('#sel-hint').textContent = n
    ? 'Vous pouvez changer d’année, de mois ou d’album : vos choix sont gardés.'
    : 'Cliquez sur les photos voulues. Astuce : Maj + clic choisit toute une série.';
  $('#sel-album').disabled = !n;
  $('#sel-group').disabled = !n;
  $('#sel-remove').hidden = state.view !== 'album';
  $('#sel-remove').disabled = !n;
  $('#sel-clear').hidden = !n;
}

// ---------- Fenêtre « nom » (album, regroupement) ----------
// Renvoie une promesse : { action: 'ok' | 'alt', name } ou null si annulé.
function askName({ title, lead, label, placeholder = '', value = '', ok, alt = null, chips = [], chipsLabel = '', note = '', error = '' }) {
  return new Promise((resolve) => {
    $('#nb-title').textContent = title;
    $('#nb-lead').textContent = lead || '';
    $('#nb-label').textContent = label;
    const input = $('#nb-input');
    input.value = value;
    input.placeholder = placeholder;
    $('#nb-chips-label').textContent = chipsLabel;
    $('#nb-chips-box').hidden = !chips.length;
    $('#nb-chips').replaceChildren(...chips.map((c) => el('button', {
      type: 'button', class: 'chip', onclick: () => done({ action: 'ok', name: c }),
    }, c)));
    $('#nb-note').textContent = note;
    $('#nb-note').hidden = !note;
    $('#nb-error').textContent = error;
    $('#nb-error').hidden = !error;
    $('#nb-ok').textContent = ok;
    $('#nb-alt').hidden = !alt;
    $('#nb-alt').textContent = alt || '';
    $('#namebox').hidden = false;
    input.focus();
    input.select();

    function done(v) {
      document.removeEventListener('keydown', onKey, true);
      $('#namebox').hidden = true;
      resolve(v);
    }
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    document.addEventListener('keydown', onKey, true);
    $('#nb-form').onsubmit = (e) => {
      e.preventDefault();
      if (!input.value.trim()) {
        $('#nb-error').textContent = 'Écrivez un nom.';
        $('#nb-error').hidden = false;
        input.focus();
        return;
      }
      done({ action: 'ok', name: input.value });
    };
    $('#nb-alt').onclick = () => done({ action: 'alt', name: input.value });
    $('#nb-cancel').onclick = () => done(null);
  });
}

// ---------- Albums : regrouper sans copier ----------
const albumByName = (name) => state.albums.find((a) => a.name === name);
const albumItems = (a) => state.items.filter((i) => !i.trashed && a.ids.has(i.id));

function setAlbums(list) {
  if (!Array.isArray(list)) return;
  state.albums = list.map((a) => ({ name: a.name, ids: new Set(a.ids) }));
}

async function addToAlbumFlow() {
  const picked = pickedItems();
  if (!picked.length) return;
  const names = state.albums.map((a) => a.name);
  let error = '';
  let value = '';
  for (;;) {
    const answer = await askName({
      title: `Ajouter ${countLabel(picked)} à un album`,
      lead: 'Les photos ne sont ni copiées ni déplacées : l’album les regroupe, pour les retrouver d’un coup d’œil.',
      chips: names,
      chipsLabel: 'Dans un album existant :',
      label: names.length ? 'Ou dans un nouvel album :' : 'Nom de l’album',
      placeholder: 'Par exemple : Vacances Gaspésie 2026',
      ok: 'Ajouter',
      value,
      error,
    });
    if (!answer) return;
    value = answer.name;
    const res = await window.api.addToAlbum(answer.name, picked.map((i) => i.id));
    if (res?.error) { error = res.error; continue; }
    setAlbums(res.albums);
    stopPicking();
    renderSidebar();
    const already = picked.length - res.added;
    showMessage('Ajouté à l’album ✓', '');
    const ul = $('#m-summary');
    ul.replaceChildren(el('li', {}, `✅ ${plural(res.added, 'photo ajoutée', 'photos ajoutées')} à l’album « ${res.name} »`));
    if (already) ul.append(el('li', {}, `↪ ${plural(already, 'photo y était', 'photos y étaient')} déjà`));
    $('#m-close').textContent = 'Voir l’album';
    $('#m-close').onclick = () => { closeModal(); openAlbum(res.name); };
    $('#m-cancel').textContent = 'Rester ici';
    $('#m-cancel').hidden = false;
    $('#m-cancel').onclick = closeModal;
    return;
  }
}

function openAlbum(name) {
  select({ view: 'album', album: name, year: null, month: null });
  $('#grid').scrollTop = 0;
}

async function removeFromAlbumFlow() {
  const picked = pickedItems().filter((i) => albumByName(state.album)?.ids.has(i.id));
  if (!picked.length) return;
  const res = await window.api.removeFromAlbum(state.album, picked.map((i) => i.id));
  if (res?.error) { showMessage('Impossible de retirer ces photos', res.error); return; }
  setAlbums(res.albums);
  stopPicking();
  renderSidebar();
  showMessage('Retirées de l’album ✓',
    `${plural(res.removed, 'photo retirée', 'photos retirées')} de l’album « ${state.album} ». ${res.removed > 1 ? 'Elles restent' : 'Elle reste'} dans vos photos, à leur place.`);
}

async function renameAlbumFlow() {
  let error = '';
  let value = state.album;
  for (;;) {
    const answer = await askName({ title: 'Renommer l’album', label: 'Nouveau nom', value, ok: 'Renommer', error });
    if (!answer) return;
    value = answer.name;
    const res = await window.api.renameAlbum(state.album, answer.name);
    if (res?.error) { error = res.error; continue; }
    setAlbums(res.albums);
    openAlbum(res.name);
    return;
  }
}

async function deleteAlbumFlow() {
  const a = albumByName(state.album);
  if (!a) return;
  const n = albumItems(a).length;
  const ok = await confirmDialog(`Supprimer l’album « ${a.name} » ?`,
    n
      ? `Seul l’album est supprimé. ${n > 1 ? `Les ${plural(n, 'photo', 'photos')} restent` : 'La photo reste'} dans vos photos, à leur place.`
      : 'Cet album est vide.',
    'Supprimer l’album', true);
  if (!ok) return;
  const res = await window.api.deleteAlbum(a.name);
  if (res?.error) { showMessage('Impossible de supprimer l’album', res.error); return; }
  setAlbums(res.albums);
  select({ view: 'all', album: null, favOnly: false, year: null, month: null });
}

function renderAlbumsNav() {
  const nav = $('#albums');
  nav.replaceChildren();
  if (!state.albums.length) {
    nav.append(el('p', { class: 'side-hint' }, 'Cliquez sur « Créer un album » : cochez les photos, puis « Ajouter à un album ».'));
    return;
  }
  const live = new Set(state.items.filter((i) => !i.trashed).map((i) => i.id));
  for (const a of state.albums) {
    let n = 0;
    for (const id of a.ids) if (live.has(id)) n++;
    nav.append(el('button', {
      class: `nav-item album-item${state.view === 'album' && state.album === a.name ? ' active' : ''}`,
      title: a.name,
      onclick: () => openAlbum(a.name),
    }, el('span', {}, icon('album'), a.name), el('em', {}, nf.format(n))));
  }
}

// ---------- Regroupements temporaires : copier pour exporter ----------
let groupCopying = false;
let groupDeleting = false;

async function refreshGroups() {
  const res = await window.api.listGroups();
  if (!Array.isArray(res)) return;
  state.groups = res;
  $('#count-groups').textContent = res.length ? nf.format(res.length) : '';
  if (state.view === 'groups' && $('#viewer').hidden) renderGrid();
}

async function copyToGroupFlow(ids, suggested = '') {
  if (!ids.length) return;
  await refreshGroups();
  const names = state.groups.map((g) => g.name);
  let error = '';
  let value = suggested;
  for (;;) {
    const answer = await askName({
      title: `Copier ${countLabel(state.items.filter((i) => ids.includes(i.id)))} dans un regroupement temporaire`,
      lead: 'Les photos sont copiées dans un dossier, prêtes à être exportées (imprimeur, clé USB, livre photo…). Les originales restent à leur place.',
      chips: names,
      chipsLabel: 'Compléter un regroupement :',
      label: names.length ? 'Ou nouveau regroupement :' : 'Nom du regroupement',
      placeholder: 'Par exemple : Vacances Gaspésie 2026',
      value,
      ok: 'Copier dans « Regroupements temporaires »',
      alt: 'Copier sur un autre disque ou une clé USB…',
      error,
    });
    if (!answer || groupCopying) return;
    value = answer.name;
    const opts = answer.action === 'alt' ? { choose: true, name: answer.name } : { name: answer.name };
    // La fenêtre de progression est ouverte ici, et remplacée ici quoi qu'il arrive.
    if (!opts.choose) startGroupProgress(ids.length);
    groupCopying = true;
    let res;
    try {
      res = await window.api.copyToGroup(ids, opts);
    } catch (e) {
      res = { error: e.message || String(e) };
    } finally {
      groupCopying = false;
    }
    if (res?.canceled) { closeModal(); continue; }
    if (res?.busy) { showMessage('Un instant…', BUSY_TEXT); return; }
    if (res?.error) { closeModal(); error = res.error; continue; }
    showGroupResult(res);
    refreshGroups();
    return;
  }
}

function startGroupProgress(total) {
  showModal('Copie en cours…');
  $('#m-count').textContent = `0 sur ${nf.format(total)}`;
}

function showGroupResult(r) {
  const folder = r.dir.split(/[\\/]/).filter(Boolean).pop();
  showMessage(r.errors.length ? 'Copie terminée, avec des erreurs' : 'Copie terminée ✓', '');
  const ul = $('#m-summary');
  ul.replaceChildren();
  const line = (txt, cls) => ul.append(el('li', cls ? { class: cls } : {}, txt));
  if (r.copied) line(`✅ ${plural(r.copied, 'photo copiée', 'photos copiées')} dans « ${folder} »`);
  if (r.same) line(`↪ ${plural(r.same, 'photo y était', 'photos y étaient')} déjà`);
  if (r.errors.length) line(`❗ ${plural(r.errors.length, 'photo n’a pas pu être copiée', 'photos n’ont pas pu être copiées')} :`);
  for (const e of r.errors.slice(0, 5)) line(`${e.file} : ${e.message}`, 'err');
  if (r.errors.length > 5) line(`… et ${r.errors.length - 5} autres`, 'err');
  line(r.dir, 'path');
  $('#m-close').textContent = 'Ouvrir le dossier';
  $('#m-close').onclick = () => { closeModal(); window.api.openGroup(); };
  $('#m-cancel').textContent = 'Fermer';
  $('#m-cancel').hidden = false;
  $('#m-cancel').onclick = closeModal;
  if (!r.errors.length && state.selecting) stopPicking(); // en cas d'erreur, on garde le choix pour réessayer
}

function groupsPanel() {
  const intro = el('p', {}, 'Des copies de photos, rangées dans des dossiers pour les exporter (imprimeur, clé USB, livre photo…). Une fois exportées, vous pouvez les effacer : les photos originales restent dans vos photos.');
  if (!state.groups.length) {
    return el('div', {}, el('h3', {}, 'Aucun regroupement temporaire'), intro,
      el('p', {}, 'Pour en faire un : « Choisir des photos », puis « Copier pour exporter ».'));
  }
  const list = el('ul', { class: 'group-list' });
  for (const g of state.groups) {
    list.append(el('li', {},
      el('div', { class: 'group-text' },
        el('strong', {}, icon('folder-up', 'ni sm'), g.name),
        el('span', { class: 'muted' }, `${plural(g.count, 'fichier', 'fichiers')} · ${formatSize(g.bytes)}`)),
      el('button', { class: 'btn btn-soft', onclick: () => openGroupFolder(g.name) }, 'Ouvrir le dossier'),
      el('button', { class: 'btn btn-soft btn-soft-danger', onclick: () => deleteGroupFlow(g) }, 'Supprimer les copies')));
  }
  return el('div', { class: 'panel groups-panel' }, el('h3', {}, plural(state.groups.length, 'regroupement', 'regroupements')), intro, list);
}

async function openGroupFolder(name) {
  const res = await window.api.openGroup(name);
  if (res?.error) showMessage('Impossible d’ouvrir le dossier', res.error);
}

async function deleteGroupFlow(g) {
  const ok = await confirmDialog(`Effacer « ${g.name} » ?`,
    'Attention : les photos seront effacées de votre regroupement temporaire, mais cela n’effacera pas les photos originales.',
    'Effacer le regroupement', true);
  if (!ok) return;
  groupDeleting = true;
  let res;
  try { res = await window.api.deleteGroup(g.name); } catch (e) { res = { error: e.message || String(e) }; } finally { groupDeleting = false; }
  closeModal();
  if (res?.busy) { showMessage('Un instant…', BUSY_TEXT); return; }
  if (res?.error) { showMessage('Impossible d’effacer ce regroupement', res.error); return; }
  if (res.kept) {
    showMessage('Regroupement effacé en partie',
      `${plural(res.deleted, 'copie effacée', 'copies effacées')}. ${plural(res.kept, 'fichier a été gardé', 'fichiers ont été gardés')} : ce ne sont pas des copies de vos photos (ajoutés à la main, ou photo d’origine supprimée). Le dossier est gardé pour que vous puissiez vérifier.`);
  }
  refreshGroups();
}

$('#sel-album').onclick = addToAlbumFlow;
$('#sel-date').onclick = dateBatchFlow;
$('#sel-trash').onclick = trashBatchFlow;
$('#sel-group').onclick = () => copyToGroupFlow(pickedItems().map((i) => i.id), state.view === 'album' ? state.album : '');
$('#sel-remove').onclick = removeFromAlbumFlow;
$('#sel-clear').onclick = () => { state.selected.clear(); state.lastPick = -1; renderGrid({ keepScroll: true }); };
$('#sel-done').onclick = async () => {
  const n = pickedItems().length;
  if (state.pickMode === 'delete') { stopPicking(); return; } // rien n'est effacé sans confirmation
  if (n && !(await confirmDialog('Arrêter de choisir ?',
    `Vos ${plural(n, 'photo choisie', 'photos choisies')} ne seront plus cochées. Rien n’est copié ni supprimé.`, 'Arrêter'))) return;
  stopPicking();
};
// Après le choix du dossier (autre disque, clé USB) : la copie commence.
window.api.on('groups:start', ({ total }) => { if (groupCopying) startGroupProgress(total); });
window.api.on('groups:deleting', () => { if (groupDeleting) showModal('Effacement des copies…'); });
window.api.on('groups:progress', ({ done, total, file }) => {
  if (!groupCopying && !groupDeleting) return; // message en retard : la copie est déjà finie
  $('#m-bar').style.width = `${(done / Math.max(total, 1)) * 100}%`;
  $('#m-count').textContent = `${nf.format(done)} sur ${nf.format(total)}`;
  $('#m-file').textContent = file;
});

function duplicatesPanel() {
  const { count, bytes } = state.dups;
  if (!count) {
    return el('div', {}, el('h3', {}, 'Aucun doublon ✓'),
      el('p', {}, 'Quand une photo déjà rangée est importée une deuxième fois, sa copie est mise de côté ici.'));
  }
  return el('div', { class: 'panel' },
    el('h3', {}, plural(count, 'doublon', 'doublons')),
    el('p', { class: 'big' }, `${plural(count, 'copie exacte', 'copies exactes')} de photos déjà rangées dans votre bibliothèque, qui ${count > 1 ? 'prennent' : 'prend'} ${formatSize(bytes)}.`),
    el('p', {}, 'Ils ont été mis de côté pendant le classement. Avant de les supprimer, l’application vérifie à nouveau que chaque fichier est bien la copie exacte d’une photo toujours présente. Les autres sont gardés.'),
    el('div', { class: 'actions' },
      el('button', { class: 'btn btn-danger', onclick: deleteDuplicatesFlow }, 'Supprimer les doublons'),
      el('button', { class: 'btn btn-soft', onclick: () => window.api.openFolder('duplicates') }, 'Ouvrir le dossier')));
}

function fillSection(section) {
  const { items, start } = section._group;
  const tiles = section.querySelector('.tiles');
  const frag = document.createDocumentFragment();
  items.forEach((it, i) => {
    const img = el('img', { loading: 'lazy', decoding: 'async', draggable: 'false', alt: '', src: `fp://thumb/${it.id}` });
    const btn = el('button', {
      class: state.selected.has(it.id) ? 'tile picked' : 'tile',
      'data-id': it.id,
      title: it.name,
      onclick: (e) => (canPick() ? pickTile(start + i, e.shiftKey) : openViewer(start + i)),
    }, img);
    btn.append(el('span', { class: 'pick', 'aria-hidden': 'true' }));
    // Pendant le choix, un clic coche la photo ; la loupe l'ouvre en grand (on peut aussi la cocher là).
    btn.append(el('span', {
      class: 'peek',
      title: 'Voir en grand',
      onclick: (e) => { e.stopPropagation(); openViewer(start + i); },
    }, icon('zoom-in')));
    img.onload = () => img.classList.add('loaded');
    img.onerror = () => btn.classList.add('broken');
    if (it.type === 'video') btn.append(el('span', { class: 'badge' }, '▶ Vidéo'));
    if (it.fav) btn.append(el('span', { class: 'heart' }, icon('heart')));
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
      el('div', { class: 'actions' },
        el('button', { class: 'btn btn-primary', onclick: () => window.api.openFolder('inbox') }, 'Ouvrir le dossier « À classer »'),
        el('button', { class: 'btn btn-soft', onclick: () => select({ view: 'guide', year: null, month: null }) }, icon('circle-help'), 'Lire le guide')));
  }
  if (state.favOnly && !state.year && !activeFilterCount() && state.view === 'all') {
    return el('div', {}, el('h3', {}, 'Pas encore de favoris'), el('p', {}, 'Ouvrez une photo et cliquez sur « Favori » (le cœur) pour la retrouver ici.'));
  }
  if (activeFilterCount() || state.type !== 'all') {
    return el('div', {}, el('h3', {}, 'Aucune photo'), el('p', {}, 'Aucune photo ne correspond à ces filtres.'),
      el('button', { class: 'btn btn-soft', onclick: clearFilters }, 'Enlever les filtres'));
  }
  if (state.view === 'album') {
    return el('div', {}, el('h3', {}, 'Cet album est vide'),
      el('p', {}, 'Pour y mettre des photos : allez dans « Toutes les photos », cliquez sur « Choisir des photos », puis sur « Ajouter à un album ». Les photos ne sont ni copiées ni déplacées.'));
  }
  if (state.view === 'review') return el('div', {}, el('h3', {}, 'Tout est en ordre ✓'), el('p', {}, 'Toutes vos photos ont une date.'));
  if (state.view === 'trash') return el('div', {}, el('h3', {}, 'La corbeille est vide'), el('p', {}, 'Les photos que vous supprimez arrivent ici. Vous pouvez les remettre en place tant que la corbeille n’est pas vidée.'));
  if (state.favOnly && !state.year) {
    return el('div', {}, el('h3', {}, 'Aucun favori pour l’instant'), el('p', {}, 'Ouvrez une photo et cliquez sur « Favori » (le cœur) pour la retrouver ici.'));
  }
  return el('div', {}, el('h3', {}, 'Aucune photo'), el('p', {}, 'Aucune photo ne correspond à ces filtres.'));
}

// ---------- Onglets de la barre de gauche : Photos / Albums / Rangement ----------
const TAB_OF_VIEW = { all: 'photos', album: 'albums', groups: 'albums', review: 'rangement', duplicates: 'rangement', trash: 'rangement' };
let currentTab = 'photos'; // au démarrage, la vue est « Toutes les photos »

function showTab(tab) {
  if (!['photos', 'albums', 'rangement'].includes(tab)) return;
  currentTab = tab;
  document.querySelectorAll('.side-tab').forEach((b) => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  document.querySelectorAll('.side-panel').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
  updateSideStatus();
}
document.querySelectorAll('.side-tab').forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });

// Pastille sur « Rangement » : des photos attendent d'être classées ou vérifiées, ou des doublons.
function updateTabDot() {
  const review = state.items.some((i) => !i.trashed && !i.date);
  const waiting = (typeof inboxCount === 'number' && inboxCount > 0) || review;
  $('#tab-dot').hidden = !waiting;
  $('#tab-dot').parentElement.title = waiting ? 'Des photos vous attendent ici' : '';
}

// Classement ou copie en cours, visible depuis les autres onglets.
function updateSideStatus() {
  const copying = typeof inboxCount === 'number' && inboxCount > 0 && inboxCount !== handledCount && !classifying;
  const busyNow = classifying || copying;
  $('#side-status').hidden = !busyNow || currentTab === 'rangement';
  $('#side-status-text').textContent = classifying ? 'Classement en cours…' : 'Copie en cours…';
}
$('#side-status').onclick = () => showTab('rangement');

function select(changes) {
  Object.assign(state, changes);
  if (state.selecting && !canPick()) {
    state.selecting = false;
    state.selected.clear();
    state.lastPick = -1;
    document.body.classList.remove('selecting', 'deleting');
  }
  document.body.classList.toggle('no-filters', ['duplicates', 'groups', 'guide'].includes(state.view));
  if ('view' in changes && TAB_OF_VIEW[state.view]) showTab(TAB_OF_VIEW[state.view]);
  renderSidebar();
  renderGrid();
}

// ---------- Lots : une date pour plusieurs photos, ou la corbeille ----------
window.api.on('batch:progress', ({ done, total, file }) => {
  if ($('#modal').hidden) return;
  $('#m-bar').style.width = `${(done / Math.max(total, 1)) * 100}%`;
  $('#m-count').textContent = `${nf.format(done)} sur ${nf.format(total)}`;
  $('#m-file').textContent = file;
});

function errorsText(errors) {
  const first = errors[0]?.message || '';
  return `${plural(errors.length, 'photo n’a pas pu être traitée', 'photos n’ont pas pu être traitées')}${first ? ` (${first})` : ''}. Elles sont restées à leur place.`;
}

// Fenêtre « Donner une date » : renvoie { year, month, day, name } ou null si annulé.
function askBatchDate(picked) {
  return new Promise((resolve) => {
    const n = picked.length;
    $('#db-title').textContent = `Donner une date à ${countLabel(picked)}`;
    fillSelect($('#db-year'), 'Année', Array.from({ length: THIS_YEAR - 1899 }, (_, i) => [THIS_YEAR - i, THIS_YEAR - i]), lastDate.year);
    fillSelect($('#db-month'), 'Mois', MONTHS.map((m, i) => [i + 1, m]), lastDate.month);
    $('#db-name').value = '';
    $('#db-error').hidden = true;
    const ext = (picked[0].name.match(/\.[^.]+$/) || ['.jpg'])[0].toLowerCase();
    const update = () => {
      const keep = $('#db-day').value;
      const y = $('#db-year').value;
      const m = $('#db-month').value;
      fillSelect($('#db-day'), 'Jour (facultatif)', Array.from({ length: daysIn(+y, +m) }, (_, i) => [i + 1, i + 1]), keep);
      const d = $('#db-day').value;
      $('#db-ok').disabled = !(y && m);
      const name = $('#db-name').value.replace(/[<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim();
      const date = y && m ? `${y}-${pad2(m)}${d ? `-${pad2(d)}` : ''}` : 'date';
      if (name) {
        const num = n > 1 ? ` ${'1'.padStart(Math.max(2, String(n).length), '0')}` : '';
        $('#db-preview').textContent = `Nom des fichiers : ${date}_${name}${num}${ext}${n > 1 ? ', puis 02, 03…' : ''}`;
      } else {
        $('#db-preview').textContent = 'Sans nouveau nom, les fichiers gardent leur nom, avec la date devant.';
      }
    };
    $('#db-day').replaceChildren();
    update();
    $('#db-year').onchange = update;
    $('#db-month').onchange = update;
    $('#db-day').onchange = update;
    $('#db-name').oninput = update;
    $('#datebox').hidden = false;
    ($('#db-year').value ? $('#db-day') : $('#db-year')).focus();

    function done(v) {
      document.removeEventListener('keydown', onKey, true);
      $('#datebox').hidden = true;
      resolve(v);
    }
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    document.addEventListener('keydown', onKey, true);
    $('#db-form').onsubmit = (e) => {
      e.preventDefault();
      const year = +$('#db-year').value;
      const month = +$('#db-month').value;
      if (!year || !month) {
        $('#db-error').textContent = 'Choisissez au moins le mois et l’année.';
        $('#db-error').hidden = false;
        return;
      }
      done({ year, month, day: +$('#db-day').value || null, name: $('#db-name').value.trim() });
    };
    $('#db-cancel').onclick = () => done(null);
  });
}

async function dateBatchFlow() {
  // Dans l'ordre de l'écran : « Noël 01 » est la première photo affichée.
  const order = new Map(state.list.map((it, i) => [it.id, i]));
  const picked = pickedItems().sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
  if (!picked.length) return;
  const answer = await askBatchDate(picked);
  if (!answer) return;
  const { year, month, day, name } = answer;
  Object.assign(lastDate, { year: String(year), month: String(month) });
  showModal(`Rangement de ${countLabel(picked)}…`);
  $('#m-count').textContent = `0 sur ${nf.format(picked.length)}`;
  const res = await window.api.setDateMany(picked.map((i) => i.id), { year, month, day }, name);
  if (res?.busy) { showMessage('Un instant…', BUSY_TEXT); return; }
  if (res?.error) { showMessage('Impossible de ranger ces photos', res.error); return; }
  const byId = new Map(res.items.map((i) => [i.id, i]));
  for (const it of state.items) if (byId.has(it.id)) Object.assign(it, byId.get(it.id));
  for (const id of res.done) state.selected.delete(id);
  state.lastPick = -1;
  const when = `${day ? `le ${day === 1 ? '1er' : day} ` : 'en '}${MONTHS[month - 1].toLowerCase()} ${year}`;
  if (res.errors.length) {
    showMessage('Rangement terminé, avec des erreurs', `${plural(res.done.length, 'photo rangée', 'photos rangées')} ${when}. ${errorsText(res.errors)}`);
  } else {
    closeModal();
  }
  renderSidebar();
  renderGrid({ keepScroll: true });
}

async function trashBatchFlow() {
  const picked = pickedItems();
  if (!picked.length) return;
  const ok = await confirmDialog(
    `Mettre ${countLabel(picked)} à la corbeille ?`,
    `${picked.length > 1 ? 'Elles seront mises' : 'Elle sera mise'} dans la corbeille de l’application. Vous pourrez ${picked.length > 1 ? 'les' : 'la'} remettre en place tant que la corbeille n’est pas vidée.`,
    'Mettre à la corbeille', true,
  );
  if (!ok) return;
  if (picked.length > 20) {
    showModal(`Mise à la corbeille de ${countLabel(picked)}…`);
    $('#m-count').textContent = `0 sur ${nf.format(picked.length)}`;
  }
  const res = await window.api.trashMany(picked.map((i) => i.id));
  if (res?.busy) { showMessage('Un instant…', BUSY_TEXT); return; }
  if (res?.error) { showMessage('Impossible de supprimer', res.error); return; }
  const gone = new Set(res.ids);
  for (const it of state.items) if (gone.has(it.id)) it.trashed = true;
  for (const id of gone) state.selected.delete(id);
  state.lastPick = -1;
  if (res.errors.length) showMessage('Corbeille : terminé, avec des erreurs', errorsText(res.errors));
  else closeModal();
  renderSidebar();
  renderGrid({ keepScroll: true });
}

// ---------- Choix de dates ----------
const longDayFmt = new Intl.DateTimeFormat('fr-CA', { day: 'numeric', month: 'long', year: 'numeric' });
const THIS_YEAR = new Date().getFullYear();
const pad2 = (n) => String(n).padStart(2, '0');
const daysIn = (year, month) => new Date(year || 2000, month || 1, 0).getDate(); // 2000 : bissextile, 29 février possible

function fillSelect(sel, placeholder, options, keep) {
  sel.replaceChildren(el('option', { value: '' }, placeholder), ...options.map(([v, t]) => el('option', { value: v }, t)));
  sel.value = options.some(([v]) => String(v) === String(keep)) ? keep : '';
}

// Visionneuse : trois listes Jour / Mois / Année. Le jour est facultatif.
const lastDate = { year: '', month: '' }; // pré-rempli d'une photo à l'autre (pile de photos scannées)

function setupDateLists() {
  fillSelect($('#v-year'), 'Année', Array.from({ length: THIS_YEAR - 1899 }, (_, i) => [THIS_YEAR - i, THIS_YEAR - i]), '');
  fillSelect($('#v-month'), 'Mois', MONTHS.map((m, i) => [i + 1, m]), '');
  refreshDayList();
}

function refreshDayList() {
  const keep = $('#v-day').value;
  const n = daysIn(+$('#v-year').value, +$('#v-month').value);
  fillSelect($('#v-day'), 'Jour (facultatif)', Array.from({ length: n }, (_, i) => [i + 1, i + 1]), keep);
  $('#v-setdate-ok').disabled = !($('#v-year').value && $('#v-month').value);
}

function resetDateLists() {
  $('#v-year').value = lastDate.year;
  $('#v-month').value = lastDate.month;
  $('#v-day').value = '';
  refreshDayList();
}

$('#v-year').onchange = refreshDayList;
$('#v-month').onchange = refreshDayList;
setupDateLists();

// Filtres « Du / au » : calendrier en français, à la place du champ de Windows.
class DatePicker {
  // near() : date (AAAA-MM-JJ) près de laquelle ouvrir le calendrier quand il est vide.
  constructor(button, onChange, near = () => '') {
    this.near = near;
    this.button = button;
    this.onChange = onChange;
    this.value = ''; // AAAA-MM-JJ
    this.pop = null;
    button.addEventListener('click', () => (this.pop ? this.close() : this.open()));
    this.render();
  }

  set(value, notify = false) {
    this.value = value || '';
    this.render();
    if (notify) this.onChange(this.value);
  }

  render() {
    const [y, m, d] = this.value.split('-').map(Number);
    this.button.textContent = this.value ? longDayFmt.format(new Date(y, m - 1, d)) : 'choisir…';
    this.button.classList.toggle('empty', !this.value);
  }

  open() {
    const now = new Date();
    const start = this.value || this.near();
    const [y, m] = start ? start.split('-').map(Number) : [now.getFullYear(), now.getMonth() + 1];
    this.view = { year: y, month: m };
    this.pop = el('div', { class: 'datepop', role: 'dialog', 'aria-label': 'Choisir une date' });
    document.body.append(this.pop);
    this.draw();
    const r = this.button.getBoundingClientRect();
    this.pop.style.left = `${Math.min(r.left, window.innerWidth - this.pop.offsetWidth - 12)}px`;
    this.pop.style.top = `${r.bottom + 8}px`;
    this.outside = (e) => { if (!this.pop.contains(e.target) && e.target !== this.button) this.close(); };
    this.key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); this.close(); } };
    setTimeout(() => document.addEventListener('mousedown', this.outside), 0);
    document.addEventListener('keydown', this.key, true);
  }

  close() {
    if (!this.pop) return;
    this.pop.remove();
    this.pop = null;
    document.removeEventListener('mousedown', this.outside);
    document.removeEventListener('keydown', this.key, true);
    this.button.focus();
  }

  move(delta) {
    let { year, month } = this.view;
    month += delta;
    if (month < 1) { month = 12; year--; }
    if (month > 12) { month = 1; year++; }
    if (year < 1900 || year > THIS_YEAR + 1) return;
    this.view = { year, month };
    this.draw();
  }

  draw() {
    const { year, month } = this.view;
    const monthSel = el('select', { 'aria-label': 'Mois', onchange: (e) => { this.view.month = +e.target.value; this.draw(); } },
      ...MONTHS.map((name, i) => el('option', { value: i + 1 }, name)));
    monthSel.value = month;
    const yearSel = el('select', { 'aria-label': 'Année', onchange: (e) => { this.view.year = +e.target.value; this.draw(); } },
      ...Array.from({ length: THIS_YEAR + 2 - 1900 }, (_, i) => el('option', { value: THIS_YEAR + 1 - i }, THIS_YEAR + 1 - i)));
    yearSel.value = year;

    const grid = el('div', { class: 'datepop-grid' },
      ...['lu', 'ma', 'me', 'je', 've', 'sa', 'di'].map((d) => el('span', { class: 'dow' }, d)));
    const offset = (new Date(year, month - 1, 1).getDay() + 6) % 7; // semaine commençant le lundi
    for (let i = 0; i < offset; i++) grid.append(el('span'));
    const today = new Date();
    const todayKey = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;
    for (let d = 1; d <= daysIn(year, month); d++) {
      const key = `${year}-${pad2(month)}-${pad2(d)}`;
      const cls = ['day', key === this.value && 'selected', key === todayKey && 'today'].filter(Boolean).join(' ');
      grid.append(el('button', { type: 'button', class: cls, onclick: () => { this.set(key, true); this.close(); } }, String(d)));
    }

    this.pop.replaceChildren(
      el('div', { class: 'datepop-head' },
        el('button', { type: 'button', class: 'nav', 'aria-label': 'Mois précédent', onclick: () => this.move(-1) }, '‹'),
        monthSel, yearSel,
        el('button', { type: 'button', class: 'nav', 'aria-label': 'Mois suivant', onclick: () => this.move(1) }, '›')),
      grid,
      el('div', { class: 'datepop-foot' },
        el('button', { type: 'button', class: 'btn btn-link', onclick: () => { this.set(todayKey, true); this.close(); } }, 'Aujourd’hui'),
        el('button', { type: 'button', class: 'btn btn-link', onclick: () => { this.set('', true); this.close(); } }, 'Effacer')));
  }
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
  dateEditFor = null;
  if (state.needsReload) { state.needsReload = false; state.dirty = false; reloadItems({ keepScroll: true }); return; }
  if (state.dirty) { state.dirty = false; renderSidebar(); renderGrid({ keepScroll: true }); }
}

function showCurrent() {
  const it = state.list[state.viewerIndex];
  if (!it) { closeViewer(); return; }
  const stage = $('#v-stage');
  if (it.type === 'video') {
    const video = el('video', { src: `fp://media/${it.id}`, controls: '', autoplay: '' });
    // Formats que le lecteur intégré ne sait pas lire (AVI, MTS, WMV…) : on propose le lecteur de Windows.
    const fallback = () => { if (stage.contains(video)) stage.replaceChildren(videoFallback(it)); };
    video.addEventListener('error', fallback);
    video.addEventListener('loadedmetadata', () => { if (!video.videoWidth) fallback(); });
    stage.replaceChildren(video);
    vzAttach(null);
  } else {
    const img = el('img', { src: `fp://view/${it.id}`, alt: it.name, class: 'zoomable fitting', draggable: 'false' });
    img.onerror = () => { img.onerror = null; img.src = `fp://thumb/${it.id}`; };
    img.onload = () => { vzFit(); img.classList.remove('fitting'); };
    stage.replaceChildren(img);
    vzAttach(img);
  }
  $('#v-ambient').style.backgroundImage = `url("fp://thumb/${it.id}")`;
  const d = parseDate(it.date);
  $('#v-date').textContent = !d ? 'Date inconnue'
    : it.precision === 'month' ? `${MONTHS[d.getMonth()]} ${d.getFullYear()}`
      : it.precision === 'day' ? dayFmt.format(d)
        : `${dayFmt.format(d)} à ${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`;
  $('#v-meta').textContent = [it.device, it.name, `${state.viewerIndex + 1} / ${state.list.length}`]
    .filter(Boolean).join('  ·  ');
  loadDetails(it);
  const picked = state.selected.has(it.id);
  $('#v-pick').hidden = !canPick() || !!it.trashed;
  $('#v-pick').replaceChildren(icon('square-check'), picked ? 'Cochée' : 'Cocher');
  $('#v-pick').classList.toggle('on', picked);
  $('#v-fav').replaceChildren(icon('heart', it.fav ? 'ni filled' : 'ni'), 'Favori');
  $('#v-fav').classList.toggle('on', it.fav);
  // Dans la corbeille : seulement « Remettre dans mes photos ».
  $('#v-restore').hidden = !it.trashed;
  $('#v-fav').hidden = it.trashed;
  $('#v-trash').hidden = it.trashed;
  $('#v-setdate').hidden = (!!it.date && dateEditFor !== it.id) || it.trashed;
  resetDateLists();
  $('#v-prev').disabled = state.viewerIndex <= 0;
  $('#v-next').disabled = state.viewerIndex >= state.list.length - 1;
}

// ---------- Infos de la photo : lieu, appareil, réglages ----------
let infoOpen = false;
let detailsFor = null;
const detailsCache = new Map();

function placeText(p) {
  if (!p) return '';
  const where = [p.city, p.region, p.country].filter(Boolean).join(', ');
  return p.km > 5 ? `Près de ${where}` : where;
}

function durationText(s) {
  if (!s) return '';
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return m ? `${m} min ${String(sec).padStart(2, '0')} s` : `${sec} s`;
}

async function loadDetails(it) {
  detailsFor = it.id;
  $('#v-place').hidden = true;
  if (infoOpen) renderInfoPanel(it, null);
  let d = detailsCache.get(it.id);
  if (!d) {
    const res = await window.api.details(it.id);
    if (res?.error) {
      if (detailsFor === it.id && infoOpen) $('#v-panel-body').replaceChildren(el('p', { class: 'v-empty' }, 'Les informations de cette photo ne peuvent pas être lues.'));
      return;
    }
    d = res;
    detailsCache.set(it.id, d);
    if (detailsCache.size > 300) detailsCache.delete(detailsCache.keys().next().value);
  }
  if (detailsFor !== it.id) return; // on est déjà passé à une autre photo
  if (d.place) {
    $('#v-place').replaceChildren(icon('map-pin', 'ni sm'), placeText(d.place));
    $('#v-place').hidden = false;
  }
  if (infoOpen) renderInfoPanel(it, d);
}

function renderInfoPanel(it, d) {
  const body = $('#v-panel-body');
  const row = (ico, lab, val, extra) => el('div', { class: 'v-row' },
    el('span', { class: 'ico', 'aria-hidden': 'true' }, icon(ico)), el('span', { class: 'lab' }, lab), el('span', { class: 'val' }, ...[].concat(val)), ...(extra ? [extra] : []));
  if (!d) { body.replaceChildren(el('p', { class: 'v-empty' }, 'Lecture des informations…')); return; }
  const rows = [];
  rows.push(row('calendar', 'Date', $('#v-date').textContent.replace(/^./, (c) => c.toUpperCase())));
  if (d.place) {
    rows.push(row('map-pin', 'Lieu', [placeText(d.place), el('br'), el('small', {}, `${d.place.lat.toFixed(5)}, ${d.place.lon.toFixed(5)}`)],
      el('button', { class: 'btn-map', title: 'Ouvre une carte dans votre navigateur Internet', onclick: () => window.api.openMap(d.place.lat, d.place.lon) }, icon('map'), 'Voir sur une carte')));
  } else {
    rows.push(row('map-pin', 'Lieu', el('small', {}, 'Pas de lieu enregistré dans cette photo (l’appareil n’avait pas le GPS, ou il était éteint).')));
  }
  if (d.camera) rows.push(row('camera', 'Appareil', d.lens ? [d.camera, el('br'), el('small', {}, d.lens)] : d.camera));
  const settings = [d.fnumber && `f/${d.fnumber}`, d.exposure && `${d.exposure} s`, d.iso && `ISO ${d.iso}`, d.focal].filter(Boolean);
  if (settings.length) rows.push(row('sliders-horizontal', 'Réglages', settings.join('  ·  ')));
  if (d.width && d.height) {
    const mp = (d.width * d.height) / 1e6;
    rows.push(row('image', 'Dimensions', `${nf.format(d.width)} × ${nf.format(d.height)} pixels${mp >= 1 ? ` (${mp.toFixed(0)} mégapixels)` : ''}`));
  }
  if (d.duration) rows.push(row('timer', 'Durée', durationText(d.duration)));
  if (d.bytes) rows.push(row('hard-drive', 'Taille du fichier', formatSize(d.bytes)));
  rows.push(row('folder', 'Fichier', [d.name, el('br'), el('small', {}, d.folder)],
    el('div', { class: 'v-actions' },
      it.trashed ? null : el('button', { class: 'btn-map', onclick: () => editDate(it) }, icon('calendar'), 'Changer la date'),
      el('button', { class: 'btn-map', onclick: () => window.api.showInFolder(it.id) }, icon('folder-open'), 'Ouvrir le dossier'))));
  body.replaceChildren(...rows);
}

function toggleInfo(on = !infoOpen) {
  infoOpen = on;
  $('#v-panel').hidden = !on;
  $('#viewer').classList.toggle('info-open', on);
  requestAnimationFrame(() => vzFit());
  $('#v-info').classList.toggle('on', on);
  const it = state.list[state.viewerIndex];
  if (on && it) renderInfoPanel(it, detailsCache.get(it.id) || null);
}
$('#v-info').onclick = () => toggleInfo();
$('#v-panel-close').onclick = () => toggleInfo(false);

// ---------- Zoom dans la visionneuse ----------
// vz.s = agrandissement (1 = photo entière à l'écran, 0.5 = moitié), vz.x / vz.y = déplacement en pixels.
const VZ_MIN = 0.25;
const vz = { img: null, s: 1, x: 0, y: 0, drag: null };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function vzAttach(img) {
  Object.assign(vz, { img, s: 1, x: 0, y: 0, drag: null });
  $('#v-zoom').hidden = !img;
  vzRender();
}

// Taille « ajustée à l'écran » : la photo entière, la plus grande possible.
// Une petite photo est agrandie au plus 2× (au-delà, elle deviendrait floue).
function vzFit() {
  const { img } = vz;
  if (!img || !img.naturalWidth) return;
  const stage = $('#v-stage');
  const cs = getComputedStyle(stage);
  const w = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const h = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const k = Math.min(w / img.naturalWidth, h / img.naturalHeight, 2);
  img.style.width = `${Math.max(1, Math.round(img.naturalWidth * k))}px`;
  img.style.height = `${Math.max(1, Math.round(img.naturalHeight * k))}px`;
  vzBound();
  vzRender(true);
}
window.addEventListener('resize', () => { if (!$('#viewer').hidden) vzFit(); });

// Jusqu'à 3× la résolution réelle de la photo (au moins 4×).
function vzMax() {
  const { img } = vz;
  if (!img || !img.offsetWidth) return 4;
  return Math.max(4, (3 * img.naturalWidth) / img.offsetWidth);
}

// Centre de la photo à l'écran sans zoom (sa place normale dans la visionneuse).
function vzCenter() {
  const stage = $('#v-stage').getBoundingClientRect();
  return {
    x: stage.left + vz.img.offsetLeft + vz.img.offsetWidth / 2,
    y: stage.top + vz.img.offsetTop + vz.img.offsetHeight / 2,
  };
}

// La photo agrandie ne peut pas sortir de l'écran : on borne le déplacement.
function vzBound() {
  const stage = $('#v-stage');
  const mx = Math.max(0, (vz.img.offsetWidth * vz.s - stage.clientWidth) / 2);
  const my = Math.max(0, (vz.img.offsetHeight * vz.s - stage.clientHeight) / 2);
  vz.x = clamp(vz.x, -mx, mx);
  vz.y = clamp(vz.y, -my, my);
}

function vzRender(instant = false) {
  const { img } = vz;
  if (!img) return;
  img.classList.toggle('instant', instant);
  img.classList.toggle('zoomed', vz.s > 1.001);
  img.style.transform = Math.abs(vz.s - 1) > 0.001 ? `translate(${vz.x}px, ${vz.y}px) scale(${vz.s})` : '';
  $('#vz-fit').textContent = Math.abs(vz.s - 1) < 0.001 ? 'Taille écran' : `${Math.round(vz.s * 100)} %`;
  $('#vz-out').disabled = vz.s <= VZ_MIN + 0.001;
  $('#vz-in').disabled = vz.s >= vzMax() - 0.001;
}

// Zoome vers un point de l'écran (la position de la souris) : ce point reste sous la souris.
function vzZoomTo(scale, px, py, instant = false) {
  if (!vz.img) return;
  const c = vzCenter();
  if (px == null) { px = c.x; py = c.y; }
  const next = clamp(scale, VZ_MIN, vzMax());
  const qx = (px - c.x - vz.x) / vz.s;
  const qy = (py - c.y - vz.y) / vz.s;
  vz.x = px - c.x - next * qx;
  vz.y = py - c.y - next * qy;
  vz.s = next;
  if (Math.abs(next - 1) <= 0.02) vz.s = 1; // on « accroche » la taille ajustée à l'écran
  if (vz.s <= 1) { vz.x = 0; vz.y = 0; } // plus petite que l'écran : toujours centrée
  vzBound();
  vzRender(instant);
}

const vzStep = (factor) => vzZoomTo(vz.s * factor);
const vzReset = () => vzZoomTo(1);

const stageEl = $('#v-stage');
stageEl.addEventListener('wheel', (e) => {
  if (!vz.img) return;
  e.preventDefault();
  // Molette ou pincement sur le pavé tactile (ctrlKey) ; le pincement donne de plus petits pas.
  const speed = e.ctrlKey ? 0.01 : 0.0015;
  vzZoomTo(vz.s * Math.exp(-e.deltaY * speed), e.clientX, e.clientY, true);
}, { passive: false });

stageEl.addEventListener('dblclick', (e) => {
  if (!vz.img || e.target !== vz.img) return;
  if (vz.s > 1.001) vzReset();
  else vzZoomTo(Math.max(2.5, vz.img.naturalWidth / vz.img.offsetWidth), e.clientX, e.clientY);
});

stageEl.addEventListener('pointerdown', (e) => {
  if (!vz.img || e.target !== vz.img || vz.s <= 1.001 || e.button !== 0) return;
  vz.drag = { id: e.pointerId, px: e.clientX, py: e.clientY, x: vz.x, y: vz.y };
  vz.img.setPointerCapture(e.pointerId);
  vz.img.classList.add('dragging');
});
stageEl.addEventListener('pointermove', (e) => {
  if (!vz.drag || e.pointerId !== vz.drag.id) return;
  vz.x = vz.drag.x + (e.clientX - vz.drag.px);
  vz.y = vz.drag.y + (e.clientY - vz.drag.py);
  vzBound();
  vzRender(true);
});
const endDrag = () => { if (vz.drag) { vz.drag = null; vz.img?.classList.remove('dragging'); } };
stageEl.addEventListener('pointerup', endDrag);
stageEl.addEventListener('pointercancel', endDrag);

$('#vz-in').onclick = () => vzStep(1.6);
$('#vz-out').onclick = () => vzStep(1 / 1.6);
$('#vz-fit').onclick = vzReset;

function videoFallback(it) {
  const img = el('img', { src: `fp://thumb/${it.id}`, alt: '', draggable: 'false' });
  img.onerror = () => img.remove();
  return el('div', { class: 'video-fallback' },
    img,
    el('p', {}, 'Cette vidéo ne peut pas être lue ici.'),
    el('button', {
      class: 'btn btn-primary',
      onclick: async () => {
        const res = await window.api.openExternal(it.id);
        if (res?.error) showMessage('Impossible d’ouvrir la vidéo', res.error);
      },
    },
      '▶  Ouvrir avec le lecteur de Windows'));
}

function move(delta) {
  const i = state.viewerIndex + delta;
  if (i >= 0 && i < state.list.length) { state.viewerIndex = i; showCurrent(); }
}

async function toggleFavorite() {
  const it = state.list[state.viewerIndex];
  if (!it) return;
  it.fav = !it.fav;
  const res = await window.api.setFavorite(it.id, it.fav);
  if (res?.error) {
    it.fav = !it.fav;
    showMessage('Le favori n’a pas pu être enregistré', res.error);
    return;
  }
  const tile = document.querySelector(`.tile[data-id="${it.id}"]`);
  if (tile) {
    tile.querySelector('.heart')?.remove();
    if (it.fav) tile.append(el('span', { class: 'heart' }, icon('heart')));
  }
  state.dirty = true;
  showCurrent();
}

let dateEditFor = null;
function editDate(it) {
  dateEditFor = it.id;
  const d = parseDate(it.date);
  if (d) Object.assign(lastDate, { year: String(d.getFullYear()), month: String(d.getMonth() + 1) });
  $('#v-setdate').hidden = false;
  resetDateLists();
  $('#v-year').focus();
  requestAnimationFrame(() => vzFit()); // la barre du bas a grandi
}

$('#v-setdate').addEventListener('submit', async (e) => {
  e.preventDefault();
  const it = state.list[state.viewerIndex];
  const year = +$('#v-year').value;
  const month = +$('#v-month').value;
  const day = +$('#v-day').value || null;
  if (!it || !year || !month) return;
  const res = await window.api.setDate(it.id, { year, month, day });
  Object.assign(lastDate, { year: String(year), month: String(month) });
  if (res?.busy) { showMessage('Un instant…', BUSY_TEXT); return; }
  if (res?.error) { showMessage('Impossible de ranger cette photo', res.error); return; }
  Object.assign(it, res.item);
  dateEditFor = null;
  state.dirty = true;
  if (state.view !== 'review') { detailsCache.delete(it.id); showCurrent(); return; } // date corrigée : on reste sur la photo
  state.list.splice(state.viewerIndex, 1); // elle quitte « À vérifier »
  if (state.viewerIndex >= state.list.length) state.viewerIndex = state.list.length - 1;
  if (state.viewerIndex < 0) closeViewer(); else showCurrent();
});

// Retire des éléments de la liste affichée en gardant la visionneuse sur la photo suivante.
function dropFromList(ids) {
  const gone = new Set(ids);
  const before = state.list.slice(0, state.viewerIndex).filter((i) => gone.has(i.id)).length;
  state.list = state.list.filter((i) => !gone.has(i.id));
  state.viewerIndex = Math.min(state.viewerIndex - before, state.list.length - 1);
  state.dirty = true;
  if (state.viewerIndex < 0) closeViewer(); else showCurrent();
}

async function trashCurrent() {
  const it = state.list[state.viewerIndex];
  if (!it || it.trashed) return;
  const ok = await confirmDialog(
    it.type === 'video' ? 'Supprimer cette vidéo ?' : 'Supprimer cette photo ?',
    'Elle sera mise dans la corbeille de l’application. Vous pourrez la remettre en place tant que la corbeille n’est pas vidée.',
    'Mettre à la corbeille',
  );
  if (!ok) return;
  const res = await window.api.trash(it.id);
  if (res?.busy) { showMessage('Un instant…', BUSY_TEXT); return; }
  if (res?.error) { showMessage('Impossible de supprimer', res.error); return; }
  for (const x of state.items) if (res.ids.includes(x.id)) x.trashed = true;
  dropFromList(res.ids);
}

async function restoreCurrent() {
  const it = state.list[state.viewerIndex];
  if (!it || !it.trashed) return;
  const res = await window.api.restore(it.id);
  if (res?.busy) { showMessage('Un instant…', BUSY_TEXT); return; }
  if (res?.error) { showMessage('Impossible de remettre la photo', res.error); return; }
  for (const x of state.items) if (res.ids.includes(x.id)) x.trashed = false;
  dropFromList(res.ids);
}

async function restoreAllFlow() {
  const ids = state.items.filter((i) => i.trashed).map((i) => i.id);
  if (!ids.length) return;
  const ok = await confirmDialog(`Remettre ${plural(ids.length, 'photo', 'photos')} en place ?`,
    `${ids.length > 1 ? 'Elles retournent' : 'Elle retourne'} à ${ids.length > 1 ? 'leur' : 'sa'} place d’origine, dans vos photos.`, 'Tout remettre en place');
  if (!ok) return;
  if (ids.length > 20) { showModal('Remise en place…'); $('#m-count').textContent = `0 sur ${nf.format(ids.length)}`; }
  const res = await window.api.restoreMany(ids);
  if (res?.busy) { showMessage('Un instant…', BUSY_TEXT); return; }
  if (res?.error) { showMessage('Impossible de remettre les photos', res.error); return; }
  const back = new Set(res.ids);
  for (const it of state.items) if (back.has(it.id)) it.trashed = false;
  if (res.errors.length) showMessage('Remise en place terminée, avec des erreurs', errorsText(res.errors));
  else closeModal();
  renderSidebar();
  renderGrid();
}

async function emptyTrashFlow() {
  const n = state.items.filter((i) => i.trashed).length;
  const ok = await confirmDialog('Vider la corbeille ?',
    `${plural(n, 'photo sera supprimée', 'photos seront supprimées')} définitivement. Cette action ne peut pas être annulée.`,
    'Vider la corbeille', true);
  if (!ok) return;
  const res = await window.api.emptyTrash();
  if (res?.busy) { showMessage('Un instant…', BUSY_TEXT); return; }
  if (res?.error) { showMessage('Impossible de vider la corbeille', res.error); return; }
  state.items = state.items.filter((i) => !i.trashed);
  renderSidebar();
  renderGrid();
  showMessage('Corbeille vidée', `${plural(res.count, 'fichier supprimé', 'fichiers supprimés')} · ${formatSize(res.bytes)} libérés.`);
}

async function deleteDuplicatesFlow() {
  const ok = await confirmDialog('Supprimer les doublons ?',
    `${plural(state.dups.count, 'copie exacte sera supprimée', 'copies exactes seront supprimées')} définitivement. Vos photos rangées ne sont pas touchées.`,
    'Supprimer les doublons', true);
  if (!ok) return;
  const res = await window.api.deleteDuplicates();
  if (res?.busy) { showMessage('Un instant…', BUSY_TEXT); return; }
  if (res?.error) { showMessage('Impossible de supprimer les doublons', res.error); return; }
  let text = `${plural(res.deleted, 'doublon supprimé', 'doublons supprimés')} · ${formatSize(res.bytes)} libérés.`;
  if (res.kept) text += ` ${plural(res.kept, 'fichier a été gardé', 'fichiers ont été gardés')} : l’original n’est plus dans la bibliothèque.`;
  showMessage('Ménage terminé ✓', text);
  await refreshInbox();
  renderGrid();
}

$('#v-restore').onclick = restoreCurrent;
$('#v-trash').onclick = trashCurrent;
$('#v-close').onclick = closeViewer;
$('#v-prev').onclick = () => move(-1);
$('#v-next').onclick = () => move(1);
$('#v-fav').onclick = toggleFavorite;
function togglePickCurrent() {
  const it = state.list[state.viewerIndex];
  if (!it || !canPick()) return;
  setPicked(it, !state.selected.has(it.id));
  state.lastPick = state.viewerIndex;
  afterPick();
  showCurrent();
}
$('#v-pick').onclick = togglePickCurrent;

document.addEventListener('keydown', (e) => {
  if (!$('#modal').hidden) return; // une fenêtre de confirmation a la main
  if ($('#viewer').hidden) return;
  if (e.key === 'Escape') { closeViewer(); return; }
  if (['INPUT', 'SELECT'].includes(e.target.tagName)) return;
  const it = state.list[state.viewerIndex];
  if (e.key === '+' || e.key === '=') vzStep(1.6);
  else if (e.key === '-' || e.key === '_') vzStep(1 / 1.6);
  else if (e.key === '0') vzReset();
  else if (e.key === 'ArrowLeft') move(-1);
  else if (e.key === 'ArrowRight') move(1);
  else if (e.key.toLowerCase() === 'f' && it && !it.trashed) toggleFavorite();
  else if (e.key.toLowerCase() === 'i') toggleInfo();
  else if (e.key === ' ' && canPick()) { e.preventDefault(); togglePickCurrent(); }
  else if (e.key === 'Delete' && it && !it.trashed) trashCurrent();
});

// ---------- Classement ----------
let inboxCount = 0;
let refreshing = null;

// Une seule vérification à la fois (le dossier « À classer » peut contenir des milliers de fichiers).
function refreshInbox() {
  if (!refreshing) refreshing = doRefreshInbox().finally(() => { refreshing = null; });
  return refreshing;
}

async function doRefreshInbox() {
  const info = await window.api.info();
  if (!info || info.error) return;
  inboxCount = info.inbox;
  maybeAutoClassify();
  if (info.duplicates && info.duplicates.count !== state.dups.count) {
    state.dups = info.duplicates;
    $('#count-dups').textContent = state.dups.count ? nf.format(state.dups.count) : '';
    if (state.view === 'duplicates' && $('#viewer').hidden) renderGrid();
  }
  const card = $('#inbox-card');
  card.classList.toggle('has-items', inboxCount > 0);
  $('#inbox-title').textContent = inboxCount
    ? `${plural(inboxCount, 'nouvelle photo', 'nouvelles photos')} à classer`
    : 'Rien à classer';
  $('#inbox-sub').textContent = inboxCount
    ? (inboxCount > 1 ? 'Elles seront rangées' : 'Elle sera rangée') + ' par année et par mois.'
    : 'Glissez des photos sur la fenêtre, ou déposez-les dans « À classer ».';
  $('#btn-classify').hidden = inboxCount === 0;
  const waiting = inboxCount > 0 && inboxCount !== handledCount && !classifying;
  $('#inbox-spin').hidden = !waiting;
  updateTabDot();
  updateSideStatus();
  if (waiting) $('#inbox-sub').textContent = 'Copie en cours… Le classement commencera tout seul.';
}

// ---------- Classement automatique ----------
// Des photos arrivent dans « À classer » (copiées avec l'Explorateur) : dès que leur nombre ne bouge plus
// (copie terminée), on les classe. Après un classement, on attend qu'il en arrive d'autres :
// ce qui reste (arrêté, fichiers encore en copie, erreurs) ne relance pas le classement en boucle.
let lastSeenCount = -1;
let handledCount = 0;
let classifying = false;

function maybeAutoClassify() {
  const stable = inboxCount > 0 && inboxCount === lastSeenCount;
  lastSeenCount = inboxCount;
  if (!stable || inboxCount === handledCount || classifying || state.syncing) return;
  const busyScreen = ['#modal', '#namebox', '#welcome', '#viewer'].some((s) => !$(s).hidden);
  if (busyScreen) return; // on attend qu'elle ait fini ce qu'elle fait
  runClassifyUI();
}

async function runClassifyUI() {
  if (classifying) return;
  classifying = true;
  updateSideStatus();
  let summary;
  try {
    summary = await window.api.classify();
    await afterClassify(summary);
  } finally {
    classifying = false;
    updateSideStatus();
    handledCount = inboxCount;
    lastSeenCount = inboxCount;
    // Fichiers encore en cours de copie : on réessaie dans une minute.
    if (summary?.enAttente && !summary.arrete) setTimeout(() => { handledCount = -1; }, 60000);
  }
}

// « environ 1 h 20 restantes »
function remainingText(done, total, startedAt) {
  const elapsed = (Date.now() - startedAt) / 1000;
  if (done < 20 || elapsed < 10) return '';
  const secs = ((total - done) * elapsed) / done;
  if (secs < 60) return 'moins d’une minute';
  const min = Math.round(secs / 60);
  if (min < 60) return `environ ${min} min restantes`;
  return `environ ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} restantes`;
}

const BUSY_TEXT = 'Une autre opération est en cours. Réessayez dans quelques secondes.';

function showModal(title) {
  $('#modal').hidden = false;
  $('#m-spin').hidden = false; // ça travaille (caché pour les messages et les résumés)
  $('#m-bar').parentElement.hidden = false;
  $('#m-count').hidden = false;
  $('#m-file').hidden = false;
  $('#m-title').textContent = title;
  $('#m-bar').style.width = '0';
  $('#m-count').textContent = '';
  $('#m-file').textContent = '';
  $('#m-summary').hidden = true;
  $('#m-close').hidden = true;
  $('#m-close').className = 'btn btn-primary';
  $('#m-close').onclick = closeModal;
  $('#m-cancel').hidden = true;
  $('#m-cancel').disabled = false;
  $('#m-cancel').textContent = 'Annuler';
}

function closeModal() { $('#modal').hidden = true; }

// Demande de confirmation. Renvoie une promesse : true si la personne confirme.
function confirmDialog(title, text, okLabel, danger = false) {
  return new Promise((resolve) => {
    showMessage(title, text);
    const ok = $('#m-close');
    const cancel = $('#m-cancel');
    ok.textContent = okLabel;
    ok.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    cancel.hidden = false;
    const done = (v) => {
      document.removeEventListener('keydown', onKey, true);
      closeModal();
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); done(false); }
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(e.target !== cancel); }
    };
    ok.onclick = () => done(true);
    cancel.onclick = () => done(false);
    document.addEventListener('keydown', onKey, true);
    ok.focus();
  });
}

// Message simple dans la fenêtre centrale, avec un bouton pour la fermer.
function showMessage(title, text) {
  showModal(title);
  $('#m-spin').hidden = true;
  $('#m-bar').parentElement.hidden = true;
  $('#m-count').hidden = true;
  $('#m-file').hidden = true;
  $('#m-summary').replaceChildren(el('li', {}, text));
  $('#m-summary').hidden = false;
  $('#m-close').textContent = 'D’accord';
  $('#m-close').hidden = false;
}

function showSummary(s) {
  if (!s) { $('#modal').hidden = true; return; }
  if (s.busy) { showMessage('Un instant…', BUSY_TEXT); return; }
  if (s.error) {
    showMessage('Le classement n’a pas pu se faire',
      `${s.error} — Vos photos ne sont pas perdues : celles qui n’ont pas été rangées sont toujours dans « À classer ».`);
    return;
  }
  $('#m-cancel').hidden = true;
  $('#m-spin').hidden = true;
  $('#m-close').textContent = 'Voir mes photos';
  $('#m-title').textContent = s.arrete ? 'Classement arrêté' : 'Classement terminé ✓';
  $('#m-bar').style.width = '100%';
  $('#m-count').textContent = '';
  $('#m-file').textContent = '';
  const ul = $('#m-summary');
  ul.replaceChildren();
  const line = (txt) => ul.append(el('li', {}, txt));
  if (s.classes) line(`✅ ${plural(s.classes, 'photo rangée', 'photos rangées')}`);
  else if (s.doublons && !s.aVerifier) line('Aucune nouvelle photo : vous les aviez déjà toutes');
  if (s.doublons) line(`🔁 ${plural(s.doublons, 'doublon mis de côté', 'doublons mis de côté')} (dossier « Doublons »)`);
  if (s.aVerifier) line(`⚠️ ${plural(s.aVerifier, 'photo sans date', 'photos sans date')} : voir « À vérifier »`);
  if (s.ignores) line(`📄 ${plural(s.ignores, 'autre fichier', 'autres fichiers')} (pas des photos) mis dans « Autres fichiers »`);
  if (s.arrete) line(`⏸ ${plural(s.restants, 'fichier attend', 'fichiers attendent')} dans « À classer ». Cliquez sur « Classer maintenant » pour continuer.`);
  if (s.enAttente) line(`⏳ ${plural(s.enAttente, 'fichier était', 'fichiers étaient')} encore en cours de copie : ils seront classés tout seuls ensuite.`);
  if (s.erreurs.length) line(`❗ ${plural(s.erreurs.length, 'fichier n’a pas pu être traité', 'fichiers n’ont pas pu être traités')} :`);
  for (const e of s.erreurs.slice(0, 5)) ul.append(el('li', { class: 'err' }, `${e.file} : ${e.message}`));
  if (s.erreurs.length > 5) ul.append(el('li', { class: 'err' }, `… et ${s.erreurs.length - 5} autres`));
  ul.hidden = false;
  $('#m-close').hidden = false;
}

async function reloadItems({ keepScroll = false } = {}) {
  const res = await window.api.list();
  if (res?.error) { showMessage('Impossible de lire la bibliothèque', res.error); return null; }
  state.items = res.items;
  setAlbums(res.albums);
  if (state.view === 'album' && !albumByName(state.album)) Object.assign(state, { view: 'all', album: null });
  renderDevices();
  renderSidebar();
  renderGrid({ keepScroll });
  if (res.notice) showMessage('Vos photos ont été vérifiées', res.notice);
  return res;
}

async function afterClassify(summary) {
  showSummary(summary);
  if (summary && !summary.busy) await reloadItems();
  await refreshInbox(); // nombre à jour : ce qui reste ne relance pas le classement tout seul
}

$('#btn-classify').onclick = () => runClassifyUI();
$('#btn-open-inbox').onclick = () => window.api.openFolder('inbox');
window.api.on('duplicates:start', () => showModal('Vérification des doublons…'));
window.api.on('duplicates:progress', ({ done, total }) => {
  $('#m-bar').style.width = `${(done / Math.max(total, 1)) * 100}%`;
  $('#m-count').textContent = `${nf.format(done)} sur ${nf.format(total)}`;
});

window.api.on('import:copying', () => showModal('Copie des photos…'));
window.api.on('import:progress', ({ done, file }) => {
  $('#m-count').textContent = plural(done, 'fichier copié', 'fichiers copiés');
  $('#m-file').textContent = file;
});
window.api.on('sync:start', ({ total }) => {
  showModal('Mise à jour de la bibliothèque…');
  $('#m-count').textContent = plural(total, 'fichier à examiner', 'fichiers à examiner');
});
window.api.on('sync:progress', ({ done, total }) => {
  $('#m-bar').style.width = `${(done / Math.max(total, 1)) * 100}%`;
  $('#m-count').textContent = `${nf.format(done)} sur ${nf.format(total)}`;
});
window.api.on('sync:end', () => { if ($('#m-close').hidden) $('#modal').hidden = true; });
// Des photos ont été ajoutées, supprimées ou déplacées dans l'Explorateur : on recharge sans perdre sa place.
window.api.on('library:changed', () => {
  if ($('#viewer').hidden) reloadItems({ keepScroll: true });
  else state.needsReload = true;
});
let classifyStartedAt = 0;
window.api.on('classify:start', () => {
  classifyStartedAt = Date.now();
  showModal('Classement en cours…');
  $('#m-count').textContent = 'Préparation…'; // liste des fichiers avant la première photo
  // Long classement (toute une collection) : on peut l'arrêter, le reste attend dans « À classer ».
  const stop = $('#m-cancel');
  stop.textContent = 'Arrêter';
  stop.disabled = false;
  stop.hidden = false;
  stop.onclick = () => {
    stop.disabled = true;
    $('#m-title').textContent = 'Arrêt après la photo en cours…';
    window.api.stopClassify();
  };
});
window.api.on('classify:progress', ({ done, total, file }) => {
  $('#m-bar').style.width = `${(done / Math.max(total, 1)) * 100}%`;
  const left = remainingText(done, total, classifyStartedAt);
  $('#m-count').textContent = `${nf.format(done)} sur ${nf.format(total)}${left ? ` · ${left}` : ''}`;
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
  b.onclick = () => {
    const v = b.dataset.view;
    if (v === 'all') select({ view: 'all', favOnly: false, year: null, month: null });
    else if (v === 'favorites') select({ view: 'all', favOnly: true, year: null, month: null });
    else select({ view: v, year: null, month: null });
    if (v === 'groups') refreshGroups();
  };
});

// Filtres avancés : recherche, période, favoris
$('#btn-filters').onclick = () => {
  const row = $('#filter-row');
  row.hidden = !row.hidden;
  $('#btn-filters').setAttribute('aria-expanded', String(!row.hidden));
  if (!row.hidden) $('#f-search').focus();
};
let searchTimer;
$('#f-search').oninput = (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => select({ search: e.target.value }), 200);
};
const fromPicker = new DatePicker($('#f-from'), (v) => select({ from: v }));
const toPicker = new DatePicker($('#f-to'), (v) => select({ to: v }), () => state.from);
function clearFilters() {
  $('#f-search').value = '';
  fromPicker.set('');
  toPicker.set('');
  document.querySelectorAll('.segmented button').forEach((x) => x.classList.toggle('active', x.dataset.type === 'all'));
  $('#filter-device').value = '';
  select({ search: '', from: '', to: '', favOnly: false, type: 'all', device: '' });
}
$('#f-clear').onclick = clearFilters;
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
zoom.onchange = () => { try { localStorage.setItem('zoom', zoom.value); } catch { /* rien */ } renderGrid({ keepScroll: true }); };

// Apparence : « sobre » (sauge) ou « tricot » (pastel, laine). Retenue d'une fois à l'autre.
const themeToggle = $('#theme-toggle');
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  themeToggle.checked = t === 'tricot';
}
try { applyTheme(localStorage.getItem('theme') || 'sobre'); } catch { applyTheme('sobre'); }
themeToggle.onchange = () => {
  const t = themeToggle.checked ? 'tricot' : 'sobre';
  document.documentElement.classList.add('theme-anim');
  applyTheme(t);
  setTimeout(() => document.documentElement.classList.remove('theme-anim'), 600);
  try { localStorage.setItem('theme', t); } catch { /* rien */ }
};

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => renderGrid({ keepScroll: true }), 250);
});

// ---------- Premier lancement ----------
function showWelcome(status) {
  $('#welcome').hidden = false;
  const update = (root, warning) => {
    $('#w-path').textContent = root;
    $('#w-warning').textContent = warning || '';
    $('#w-warning').hidden = !warning;
  };
  update(status.root, status.warning);
  $('#w-shortcut-row').hidden = !status.canShortcut;
  const opts = () => ({ shortcut: status.canShortcut && $('#w-shortcut').checked });
  const fail = (msg) => { $('#w-error').textContent = msg; $('#w-error').hidden = false; };

  $('#w-confirm').onclick = async () => {
    $('#w-error').hidden = true;
    const res = await window.api.setupConfirm(opts());
    if (res?.error) { fail(res.error); return; }
    $('#welcome').hidden = true;
    start();
  };
  $('#w-choose').onclick = async () => {
    $('#w-error').hidden = true;
    const res = await window.api.setupChoose(opts());
    if (res?.error) {
      // On revient à l'écran de départ : boutons actifs, dossier proposé au départ.
      update(status.root, status.warning);
      $('#w-confirm').disabled = false;
      $('#w-choose').disabled = false;
      fail(res.error);
    } else if (res?.relaunching) $('#w-path').textContent = `${res.root} — redémarrage…`;
    else if (res?.root) update(res.root, res.warning);
  };
}

window.api.on('setup:copying', () => {
  $('#w-path').textContent = 'Copie de l’application dans ce dossier…';
  $('#w-confirm').disabled = true;
  $('#w-choose').disabled = true;
});

// Onglet « Albums » : créer un album = choisir des photos, puis « Ajouter à un album ».
$('#btn-new-album').onclick = () => {
  select({ view: 'all', favOnly: false, year: null, month: null });
  if (!state.selecting || state.pickMode !== 'choose') startPicking('choose');
  $('#sel-hint').textContent = 'Étape 1 : cochez les photos de votre album. Étape 2 : cliquez sur « Ajouter à un album ».';
};

// ---------- Démarrage ----------
hydrateIcons();
showTab(currentTab);
// Disque externe qui se réveille : on rassure après quelques secondes.
const splashTimer = setTimeout(() => {
  $('#splash-hint').textContent = 'Un petit instant… Si vos photos sont sur un disque externe, il est peut-être en train de se réveiller.';
}, 4000);
function hideSplash() {
  clearTimeout(splashTimer);
  const s = $('#splash');
  if (!s || s.classList.contains('done')) return;
  s.classList.add('done');
  setTimeout(() => s.remove(), 400);
}

(async () => {
  const status = await window.api.setupStatus();
  if (status?.isNew) { hideSplash(); showWelcome(status); }
  else start();
})();

// Vérification du disque au démarrage, en arrière-plan.
let syncPill = null;
function showSyncPill(on) {
  state.syncing = on;
  if (on && !syncPill) {
    syncPill = el('div', { class: 'sync-pill', role: 'status' },
      el('span', { class: 'spinner small', 'aria-hidden': 'true' }), 'Vérification de vos dossiers…');
    document.body.append(syncPill);
  } else if (!on && syncPill) { syncPill.remove(); syncPill = null; }
}
window.api.on('library:synced', async ({ changed } = {}) => {
  showSyncPill(false);
  if (!changed) { refreshInbox(); return; }
  if (!$('#viewer').hidden) { state.needsReload = true; return; }
  await reloadItems({ keepScroll: true });
  refreshInbox();
});

async function start() {
  $('#title').textContent = 'Chargement…';
  $('#grid').hidden = true;
  $('#empty').hidden = false;
  $('#empty').replaceChildren(el('div', { class: 'loading' },
    el('span', { class: 'spinner big', 'aria-hidden': 'true' }),
    el('p', {}, 'Chargement de vos photos…')));
  const res = await reloadItems();
  hideSplash();
  showSyncPill(!!res?.syncing);
  refreshInbox();
  refreshGroups();
  // Même quand la fenêtre n'est pas au premier plan (on copie des photos avec l'Explorateur) :
  // le classement automatique doit voir arriver les fichiers.
  setInterval(() => { if ($('#modal').hidden) refreshInbox(); }, 4000);
  window.addEventListener('focus', refreshInbox);
}
