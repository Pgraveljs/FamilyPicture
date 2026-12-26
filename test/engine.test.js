// Tests du moteur : npm test
// Chaque test travaille dans un dossier temporaire neuf ; aucune vraie photo n'est touchée.
const { test, after, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Library } = require('../src/engine/library');
const { classifyInbox, setDate, setDateMany, cleanFileName, exiftool } = require('../src/engine/classify');
const { syncLibrary } = require('../src/engine/sync');
const { importPaths } = require('../src/engine/import');
const { trashItem, trashMany, restoreMany, restoreItem, emptyTrash, deleteDuplicates } = require('../src/engine/trash');
const { fromFileName } = require('../src/engine/dates');
const { nearestPlace } = require('../src/engine/places');
const { groupName, listGroups, checkDestination, copyToFolder, deleteGroup } = require('../src/engine/regroupements');

// Petite image JPEG valide (1×1) ; chaque date EXIF écrite la rend unique.
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64',
);
// Vraie vidéo MP4 de Windows, si présente (sinon les tests vidéo sont ignorés).
const SAMPLE_MP4 = 'C:/Windows/SystemApps/Microsoft.Windows.CloudExperienceHost_cw5n1h2txyewy/media/oobe-intro.mp4';
const hasVideo = fs.existsSync(SAMPLE_MP4);

let tmp;
let lib;
beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'photos-test-'));
  lib = await new Library(path.join(tmp, 'bibliotheque')).open();
});
afterEach(() => lib.close());
after(() => exiftool.end());

async function photo(file, tags = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JPEG);
  await exiftool.write(file, tags, { writeArgs: ['-overwrite_original'] });
  return file;
}
async function video(file, creationDate) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(SAMPLE_MP4, file);
  await exiftool.write(file, { 'Keys:CreationDate': creationDate }, { writeArgs: ['-overwrite_original'] });
  return file;
}
const inbox = (...p) => path.join(lib.paths.inbox, ...p);
const find = (re) => Object.values(lib.items).find((r) => re.test(r.path));
const filesIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => path.extname(f)) : []);

// ---------- Dates ----------
test('dates lues dans les noms de fichiers', () => {
  const cases = {
    'IMG_20230512_153022.jpg': [2023, 5, 12, true],
    'PXL_20230512_153022123.jpg': [2023, 5, 12, true],
    'IMG-20190704-WA0001.jpg': [2019, 7, 4, false],
    'Screenshot_2023-05-12-15-30-22.png': [2023, 5, 12, true],
    '2023-05-12 15.30.22.jpg': [2023, 5, 12, true],
    'scan_19991231.jpg': [1999, 12, 31, false],
  };
  for (const [name, [y, m, d, hasTime]] of Object.entries(cases)) {
    const r = fromFileName(name);
    assert.ok(r, name);
    assert.deepEqual([r.year, r.month, r.day, r.hasTime], [y, m, d, hasTime], name);
  }
  assert.equal(fromFileName('IMG_1234.jpg'), null);
  assert.equal(fromFileName('photo 12345678.jpg'), null);
});

// ---------- Classement ----------
test('classement par année/mois, doublon mis de côté, photo sans date à vérifier', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2023:05:12 15:30:22' });
  fs.mkdirSync(inbox('sous'));
  fs.copyFileSync(inbox('a.jpg'), inbox('sous', 'copie.jpg'));
  await photo(inbox('sans-date.jpg'));
  const s = await classifyInbox(lib);
  assert.equal(s.classes, 1);
  assert.equal(s.doublons, 1);
  assert.equal(s.aVerifier, 1);
  assert.ok(fs.existsSync(path.join(lib.root, '2023', '2023-05 Mai', '2023-05-12_153022.jpg')));
  assert.equal(filesIn(lib.paths.duplicates).length, 1);
  assert.deepEqual(fs.readdirSync(lib.paths.inbox), []);
});

test('date choisie à la main : la photo quitte « À vérifier »', async () => {
  await photo(inbox('scan.jpg'));
  await classifyInbox(lib);
  const [id] = Object.keys(lib.items);
  await setDate(lib, id, { year: 2018, month: 12, day: 25 });
  assert.ok(fs.existsSync(path.join(lib.root, '2018', '2018-12 Décembre', '2018-12-25_scan.jpg')));
  assert.equal(filesIn(lib.paths.review).length, 0);
});

test('autres fichiers : rangés à part, fichiers système supprimés', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  fs.writeFileSync(inbox('Thumbs.db'), 'x');
  fs.writeFileSync(inbox('IMG_0001.AAE'), '<plist/>');
  const s = await classifyInbox(lib);
  assert.equal(s.ignores, 1);
  assert.deepEqual(fs.readdirSync(lib.paths.inbox), []);
  assert.deepEqual(filesIn(lib.paths.other).map((f) => path.basename(f)), ['IMG_0001.AAE']);
});

test('Live Photo : la vidéo suit sa photo seulement si les dates concordent', { skip: !hasVideo && 'pas de vidéo d’exemple' }, async () => {
  await photo(inbox('IMG_0001.JPG'), { DateTimeOriginal: '2023:06:10 14:00:00' });
  await video(inbox('IMG_0001.MOV'), '2023:06:10 14:00:01-04:00');
  // Compteur de l'iPhone recommencé : même nom, 5 ans plus tard
  await photo(inbox('b', 'IMG_0002.JPG'), { DateTimeOriginal: '2019:01:01 10:00:00' });
  await video(inbox('b', 'IMG_0002.MOV'), '2024:08:15 18:30:00-04:00');
  await classifyInbox(lib);
  assert.equal(find(/2023-06-10.*\.mov$/i).path, path.join('2023', '2023-06 Juin', '2023-06-10_140000.mov'));
  assert.ok(find(/^2024.*\.mov$/i), 'la vidéo de 2024 garde sa date');
});

// ---------- Synchronisation avec le disque ----------
test('photo supprimée dans l’Explorateur puis réimportée : rangée, pas en doublon', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2021:03:04 10:00:00' });
  await classifyInbox(lib);
  const rec = Object.values(lib.items)[0];
  const bytes = fs.readFileSync(lib.abs(rec.path));
  fs.unlinkSync(lib.abs(rec.path));
  assert.equal((await syncLibrary(lib)).retirees, 1);
  fs.writeFileSync(inbox('a.jpg'), bytes);
  const s = await classifyInbox(lib);
  assert.equal(s.classes, 1);
  assert.equal(s.doublons, 0);
});

test('photo renommée à la main : retrouvée avec son favori', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2022:05:06 11:00:00' });
  await classifyInbox(lib);
  const [id] = Object.keys(lib.items);
  lib.items[id].favorite = true;
  fs.renameSync(lib.abs(lib.items[id].path), path.join(lib.root, '2022', 'renommee.jpg'));
  assert.equal((await syncLibrary(lib)).deplacees, 1);
  assert.equal(lib.items[id].path, path.join('2022', 'renommee.jpg'));
  assert.equal(lib.items[id].favorite, true);
});

test('classement interrompu / photo ajoutée à la main : inscrite avec la bonne date', async () => {
  await photo(path.join(lib.root, '2020', '2020-02 Février', 'x.jpg'), { DateTimeOriginal: '2020:02:02 09:00:00' });
  await photo(path.join(lib.root, '2019', '2019-06 Juin', 'scan.jpg'));
  assert.equal((await syncLibrary(lib)).ajoutees, 2);
  assert.equal(find(/x\.jpg$/).date, '2020-02-02T09:00:00');
  assert.equal(find(/scan\.jpg$/).date, '2019-06-01T12:00:00');
  assert.equal(find(/scan\.jpg$/).dateSource, 'dossier');
  const again = await syncLibrary(lib);
  assert.deepEqual(again, { ajoutees: 0, retirees: 0, deplacees: 0, doublons: 0 });
});

test('deuxième exemplaire copié dans la bibliothèque : mis dans Doublons', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await classifyInbox(lib);
  fs.copyFileSync(lib.abs(Object.values(lib.items)[0].path), path.join(lib.root, '2020', 'copie.jpg'));
  assert.equal((await syncLibrary(lib)).doublons, 1);
  assert.ok(!fs.existsSync(path.join(lib.root, '2020', 'copie.jpg')));
});

// ---------- Index ----------
test('sauvegardes simultanées de l’index : aucune erreur', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await classifyInbox(lib);
  await Promise.all(Array.from({ length: 50 }, () => lib.save()));
  lib.close();
  const reopened = await new Library(lib.root).open();
  assert.equal(Object.keys(reopened.items).length, 1);
  reopened.close();
});

test('modifier une fiche l’enregistre automatiquement (sans save)', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await classifyInbox(lib);
  const [id] = Object.keys(lib.items);
  lib.items[id].favorite = true;
  await new Promise((r) => setImmediate(r));
  lib.db.close(); // fermeture brutale : seul ce qui a déjà été écrit compte
  lib.db = null;
  const reopened = await new Library(lib.root).open();
  assert.equal(reopened.items[id].favorite, true);
  reopened.close();
});

test('ancien index.json : converti, favoris conservés', async () => {
  lib.close();
  const legacy = { version: 1, items: { abc: { path: '2020/x.jpg', type: 'photo', date: '2020-01-01T10:00:00', favorite: true } } };
  for (const f of fs.readdirSync(lib.paths.data)) if (f.endsWith('.db') || f.includes('.db-')) fs.rmSync(path.join(lib.paths.data, f));
  fs.writeFileSync(lib.legacyIndex, JSON.stringify(legacy));
  const reopened = await new Library(lib.root).open();
  assert.equal(reopened.items.abc.favorite, true);
  assert.ok(!fs.existsSync(lib.legacyIndex));
  reopened.close();
  const again = await new Library(lib.root).open();
  assert.equal(again.items.abc.favorite, true, 'gardé dans la base');
  again.remove('abc'); // bibliothèque vidée : l'ancien index ne doit pas revenir
  again.close();
  fs.writeFileSync(path.join(lib.paths.data, 'index.copie-de-secours.json'), JSON.stringify(legacy));
  const emptied = await new Library(lib.root).open();
  assert.equal(Object.keys(emptied.items).length, 0);
  emptied.close();
});

test('écriture automatique qui échoue : pas de plantage, réessayée au save()', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await classifyInbox(lib);
  const [id] = Object.keys(lib.items);
  const realDb = lib.db;
  lib.db = { prepare() { throw new Error('disque débranché'); }, exec() {}, close() {} };
  const errors = [];
  const orig = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try {
    lib.items[id].favorite = true;
    await new Promise((r) => setImmediate(r));
  } finally {
    console.error = orig;
  }
  assert.equal(errors.length, 1);
  await assert.rejects(lib.save(), /débranché/);
  lib.db = realDb; // disque rebranché
  await lib.save();
  lib.close();
  const reopened = await new Library(lib.root).open();
  assert.equal(reopened.items[id].favorite, true);
  reopened.close();
});

test('index abîmé : réparé depuis la copie de secours, favoris conservés', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await classifyInbox(lib);
  const [id] = Object.keys(lib.items);
  lib.items[id].favorite = true;
  lib.close();
  (await new Library(lib.root).open()).close(); // fait la copie de secours
  fs.writeFileSync(lib.dbFile, 'pas une base de données '.repeat(500));
  const reopened = await new Library(lib.root).open();
  assert.equal(reopened.recovered, 'backup');
  assert.equal(reopened.items[id].favorite, true);
  reopened.close();
});

test('index et copie abîmés : reconstruit depuis les dossiers', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await photo(inbox('b.jpg'), { DateTimeOriginal: '2021:01:01 10:00:00' });
  await classifyInbox(lib);
  lib.close();
  fs.writeFileSync(lib.dbFile, 'xx');
  fs.writeFileSync(lib.backupFile, 'xx');
  const reopened = await new Library(lib.root).open();
  assert.equal(reopened.recovered, 'rebuild');
  assert.equal((await syncLibrary(reopened)).ajoutees, 2);
  assert.ok(fs.readdirSync(lib.paths.data).some((f) => f.includes('abime')), 'index abîmé gardé de côté');
  reopened.close();
});

test('premier lancement : rien n’est créé avant ouverture', async () => {
  const fresh = path.join(tmp, 'neuf');
  fs.mkdirSync(fresh);
  assert.equal(await Library.exists(fresh), false);
  assert.deepEqual(fs.readdirSync(fresh), []);
  (await new Library(fresh).open()).close();
  assert.equal(await Library.exists(fresh), true);
});

// ---------- Corbeille et doublons ----------
test('corbeille : supprimer puis remettre en place (avec la vidéo Live Photo)', { skip: !hasVideo && 'pas de vidéo d’exemple' }, async () => {
  await photo(inbox('IMG_0001.JPG'), { DateTimeOriginal: '2023:06:10 14:00:00' });
  await video(inbox('IMG_0001.MOV'), '2023:06:10 14:00:01-04:00');
  await classifyInbox(lib);
  const [photoId] = Object.entries(lib.items).find(([, r]) => r.type === 'photo');
  const before = Object.values(lib.items).map((r) => r.path).sort();
  const ids = await trashItem(lib, photoId);
  assert.equal(ids.length, 2, 'la vidéo jumelle part avec la photo');
  assert.equal(filesIn(path.join(lib.root, '2023')).length, 0);
  assert.equal(filesIn(lib.paths.trash).length, 2);
  // La synchronisation ne doit pas prendre les photos de la corbeille pour des photos disparues
  assert.deepEqual(await syncLibrary(lib), { ajoutees: 0, retirees: 0, deplacees: 0, doublons: 0 });
  assert.equal((await restoreItem(lib, photoId)).length, 2);
  assert.deepEqual(Object.values(lib.items).map((r) => r.path).sort(), before);
  assert.ok(Object.values(lib.items).every((r) => !r.trashed));
});

test('corbeille vidée : fichiers supprimés et sortis de l’index', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await photo(inbox('b.jpg'), { DateTimeOriginal: '2021:01:01 10:00:00' });
  await classifyInbox(lib);
  const [a] = Object.keys(lib.items);
  await trashItem(lib, a);
  const r = await emptyTrash(lib);
  assert.equal(r.count, 1);
  assert.equal(filesIn(lib.paths.trash).length, 0);
  assert.equal(Object.keys(lib.items).length, 1);
});

test('photo réimportée alors qu’elle est dans la corbeille : rangée de nouveau', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await classifyInbox(lib);
  const [id] = Object.keys(lib.items);
  const bytes = fs.readFileSync(lib.abs(lib.items[id].path));
  await trashItem(lib, id);
  fs.writeFileSync(inbox('a.jpg'), bytes);
  const s = await classifyInbox(lib);
  assert.equal(s.classes, 1);
  assert.equal(s.doublons, 0);
  assert.ok(!lib.items[id].trashed);
});

test('suppression des doublons : seulement les copies dont l’original est encore là', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await photo(inbox('b.jpg'), { DateTimeOriginal: '2021:01:01 10:00:00' });
  await classifyInbox(lib);
  const [a, b] = Object.keys(lib.items);
  fs.copyFileSync(lib.abs(lib.items[a].path), inbox('a2.jpg'));
  fs.copyFileSync(lib.abs(lib.items[b].path), inbox('b2.jpg'));
  assert.equal((await classifyInbox(lib)).doublons, 2);
  await trashItem(lib, b); // l'original de b2 n'est plus dans la bibliothèque
  const r = await deleteDuplicates(lib);
  assert.deepEqual([r.deleted, r.kept], [1, 1]);
  assert.deepEqual(filesIn(lib.paths.duplicates).map((f) => path.basename(f)), ['b2.jpg']);
});

// ---------- Glisser-déposer ----------
test('import : seulement photos et vidéos, originaux intacts, pas de double copie', async () => {
  const src = path.join(tmp, 'Vacances');
  await photo(path.join(src, 'a.jpg'));
  await photo(path.join(src, 'sous', 'b.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  fs.writeFileSync(path.join(src, 'Thumbs.db'), 'x');
  fs.mkdirSync(path.join(src, 'System Volume Information'));
  fs.writeFileSync(path.join(src, 'System Volume Information', 'c.jpg'), JPEG);
  const r = await importPaths(lib, [src, path.join(tmp, 'nexiste-pas.jpg')]);
  assert.equal(r.copied, 2);
  assert.equal(r.errors.length, 1);
  assert.deepEqual(filesIn(lib.paths.inbox).sort(), [path.join('Vacances', 'a.jpg'), path.join('Vacances', 'sous', 'b.jpg')]);
  assert.ok(fs.existsSync(path.join(src, 'a.jpg')));
  assert.equal((await importPaths(lib, [src])).copied, 0);
});

test('import : deux dossiers « Photos » avec un IMG_0001.JPG différent → les deux sont gardés', async () => {
  const pc = path.join(tmp, 'PC', 'Photos');
  const disque = path.join(tmp, 'Disque', 'Photos');
  await photo(path.join(pc, 'IMG_0001.JPG'), { DateTimeOriginal: '2015:01:01 10:00:00' });
  await photo(path.join(disque, 'IMG_0001.JPG'), { DateTimeOriginal: '2021:06:06 10:00:00' });
  fs.copyFileSync(path.join(pc, 'IMG_0001.JPG'), path.join(disque, 'pareil.jpg'));
  await photo(path.join(pc, 'pareil.jpg'), { DateTimeOriginal: '2015:01:01 10:00:00' }); // même contenu
  const r = await importPaths(lib, [pc, disque]);
  assert.equal(r.copied, 3);
  assert.equal(r.same, 1);
  const s = await classifyInbox(lib);
  assert.equal(s.classes, 2, 'les deux IMG_0001 sont rangées');
});

test('date choisie sans le jour : rangée dans le bon mois, sans faux jour ; dates impossibles refusées', async () => {
  fs.mkdirSync(lib.paths.review, { recursive: true });
  fs.writeFileSync(path.join(lib.paths.review, 'scan.jpg'), JPEG);
  await syncLibrary(lib);
  const [id] = Object.keys(lib.items);
  await assert.rejects(setDate(lib, id, { year: 2023, month: 2, day: 30 }), /n’existe pas/);
  await assert.rejects(setDate(lib, id, { year: 2023, month: 13 }), /n’existe pas/);
  await setDate(lib, id, { year: 2004, month: 7 });
  assert.equal(lib.items[id].path, path.join('2004', '2004-07 Juillet', '2004-07_scan.jpg'));
  assert.equal(lib.list()[0].precision, 'month');
  await setDate(lib, id, { year: 2004, month: 7, day: 14 }); // on précise le jour plus tard
  assert.equal(lib.items[id].path, path.join('2004', '2004-07 Juillet', '2004-07-14_scan.jpg'));
  assert.equal(lib.list()[0].precision, 'day');
});

test('classement arrêté en cours de route : le reste attend dans « À classer », puis reprend', async () => {
  for (let i = 1; i <= 5; i++) await photo(inbox(`p${i}.jpg`), { DateTimeOriginal: `2025:03:0${i} 10:00:00` });
  let seen = 0;
  const s1 = await classifyInbox(lib, () => { seen++; }, { shouldStop: () => seen >= 2 });
  assert.equal(s1.arrete, true);
  assert.equal(s1.classes, 2);
  assert.equal(s1.restants, 3);
  assert.equal(filesIn(lib.paths.inbox).length, 3);
  const s2 = await classifyInbox(lib);
  assert.equal(s2.classes, 3);
  assert.equal(s2.arrete, false);
  assert.equal(Object.keys(lib.items).length, 5);
});

test('dates à la française dans le nom (appareil jamais réglé) : jour-mois-année', async () => {
  const cases = { '05-04-2008 (1).jpg': [2008, 4, 5], '25.12.2010.jpg': [2010, 12, 25], '04-25-2008.jpg': [2008, 4, 25] };
  for (const [name, [y, m, d]] of Object.entries(cases)) {
    const r = fromFileName(name);
    assert.deepEqual([r.year, r.month, r.day, r.hasTime], [y, m, d, false], name);
  }
  assert.equal(fromFileName('31-02-2008.jpg'), null);
  assert.equal(fromFileName('13-13-2008.jpg'), null);
  // Horloge jamais réglée (EXIF à zéro) : c'est le nom qui donne la date.
  await photo(inbox('05-04-2008 (1).jpg'), { DateTimeOriginal: '0000:00:00 00:00:00' });
  const sum = await classifyInbox(lib);
  assert.equal(sum.classes, 1);
  const [item] = lib.list();
  assert.equal(item.date.slice(0, 10), '2008-04-05');
  assert.equal(item.precision, 'day');
});

// ---------- Albums (sans copie) ----------
async function threePhotos() {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2026:07:01 10:00:00' });
  await photo(inbox('b.jpg'), { DateTimeOriginal: '2026:07:02 10:00:00' });
  await photo(inbox('c.jpg'), { DateTimeOriginal: '2026:08:03 10:00:00' });
  await classifyInbox(lib);
  return Object.keys(lib.items);
}

test('album : regroupe sans copier ni déplacer, gardé à la réouverture', async () => {
  const ids = await threePhotos();
  const before = filesIn(lib.root).sort();
  let r = lib.addToAlbum('  Vacances   Gaspésie ', ids.slice(0, 2));
  assert.deepEqual(r, { name: 'Vacances Gaspésie', added: 2 });
  r = lib.addToAlbum('vacances gaspésie', ids); // même album, majuscules différentes ; pas de double
  assert.deepEqual(r, { name: 'Vacances Gaspésie', added: 1 });
  lib.addToAlbum('Noël', [ids[0]]);
  assert.deepEqual(filesIn(lib.root).sort(), before, 'aucun fichier copié ni déplacé');

  assert.equal(lib.removeFromAlbum('Vacances Gaspésie', [ids[2]]), 1);
  assert.equal(lib.renameAlbum('Noël', 'Noël 2026'), 'Noël 2026');
  assert.throws(() => lib.renameAlbum('Noël 2026', 'VACANCES GASPÉSIE'), /existe déjà/);
  assert.throws(() => lib.addToAlbum('   ', ids), /nom/);

  lib.close();
  lib = await new Library(lib.root).open();
  assert.deepEqual(lib.albumList().map((a) => [a.name, a.ids.length]), [['Noël 2026', 1], ['Vacances Gaspésie', 2]]);

  lib.deleteAlbum('Noël 2026');
  assert.deepEqual(lib.albumList().map((a) => a.name), ['Vacances Gaspésie']);
  assert.ok(fs.existsSync(lib.abs(lib.items[ids[0]].path)), 'la photo reste après suppression de l’album');
});

test('album : une photo déplacée dans l’Explorateur reste dans son album', async () => {
  const ids = await threePhotos();
  lib.addToAlbum('Été', [ids[0]]);
  const old = lib.abs(lib.items[ids[0]].path);
  const moved = path.join(lib.root, '2026', '2026-07 Juillet', 'renommée.jpg');
  fs.renameSync(old, moved);
  await syncLibrary(lib);
  assert.equal(lib.items[ids[0]].path, path.relative(lib.root, moved));
  assert.deepEqual(lib.albumList()[0].ids, [ids[0]]);
});

test('album : photo supprimée pour de bon (corbeille vidée) → retirée de l’album', async () => {
  const ids = await threePhotos();
  lib.addToAlbum('Été', ids);
  await trashItem(lib, ids[0]);
  assert.equal(lib.albumList()[0].ids.length, 3, 'dans la corbeille : encore dans l’album (on peut la remettre)');
  await emptyTrash(lib);
  assert.deepEqual(lib.albumList()[0].ids.sort(), ids.slice(1).sort());
});

// ---------- Copies à exporter ----------
test('regroupement temporaire : copies, originaux en place, complété sans double', async () => {
  const ids = await threePhotos();
  const dir = path.join(lib.paths.exports, groupName('Vacances : Gaspésie / 2026'));
  assert.equal(path.basename(dir), 'Vacances - Gaspésie - 2026');

  fs.chmodSync(lib.abs(lib.items[ids[0]].path), 0o444); // original en lecture seule (disque externe, Amazon)
  let r = await copyToFolder(lib, ids.slice(0, 2), dir);
  assert.deepEqual([r.copied, r.same, r.errors.length], [2, 0, 0]);
  r = await copyToFolder(lib, ids, dir); // on complète plus tard
  assert.deepEqual([r.copied, r.same], [1, 2]);
  assert.equal(filesIn(dir).length, 3);
  for (const f of filesIn(dir)) fs.accessSync(path.join(dir, f), fs.constants.W_OK); // copies modifiables
  const groups = await listGroups(lib);
  assert.deepEqual(groups.map((g) => [g.name, g.count]), [['Vacances - Gaspésie - 2026', 3]]);

  // Les copies ne gênent pas la synchronisation : rien d'ajouté, aucun doublon.
  const s = await syncLibrary(lib);
  assert.deepEqual([s.ajoutees, s.doublons], [0, 0]);
  assert.equal(Object.keys(lib.items).length, 3);
});

test('regroupement temporaire effacé : copies effacées, originaux intacts, fichier étranger gardé', async () => {
  const ids = await threePhotos();
  const dir = path.join(lib.paths.exports, 'Imprimeur');
  await copyToFolder(lib, ids, dir);
  fs.writeFileSync(path.join(dir, 'note.txt'), 'à garder');
  let r = await deleteGroup(lib, 'Imprimeur');
  assert.deepEqual(r, { deleted: 3, kept: 1 });
  for (const rec of Object.values(lib.items)) assert.ok(fs.existsSync(lib.abs(rec.path)), 'original toujours là');
  assert.ok(fs.existsSync(path.join(dir, 'note.txt')));

  fs.unlinkSync(path.join(dir, 'note.txt'));
  r = await deleteGroup(lib, 'Imprimeur');
  assert.deepEqual(r, { deleted: 0, kept: 0 });
  assert.ok(!fs.existsSync(dir), 'dossier retiré');
  await assert.rejects(deleteGroup(lib, '..'), /introuvable/);
  await assert.rejects(deleteGroup(lib, ''), /introuvable/);
});

test('regroupement temporaire : destinations refusées dans les dossiers rangés', () => {
  assert.ok(checkDestination(lib, path.join(lib.root, '2026')));
  assert.ok(checkDestination(lib, lib.paths.inbox));
  assert.ok(checkDestination(lib, lib.root));
  assert.equal(checkDestination(lib, path.join(lib.paths.exports, 'Noël')), null);
  assert.equal(checkDestination(lib, path.join(tmp, 'Clé USB', 'Vacances')), null);
  assert.equal(groupName('  ...  '), '');
  assert.equal(groupName('CON'), 'CON (regroupement)');
});

test('lot de photos à vérifier : même date, renommées « Noël 01, 02… » dans l’ordre', async () => {
  fs.mkdirSync(lib.paths.review, { recursive: true });
  for (const n of ['a', 'b', 'c']) fs.writeFileSync(path.join(lib.paths.review, `scan_${n}.jpg`), Buffer.concat([JPEG, Buffer.from(n)]));
  await syncLibrary(lib);
  const ids = ['a', 'b', 'c'].map((n) => Object.keys(lib.items).find((id) => lib.items[id].path.endsWith(`scan_${n}.jpg`)));
  const res = await setDateMany(lib, ids, { year: 1987, month: 12 }, { name: '  Noël chez mamie?  ' });
  assert.equal(res.done.length, 3);
  assert.deepEqual(res.errors, []);
  const dir = path.join('1987', '1987-12 Décembre');
  assert.equal(lib.items[ids[0]].path, path.join(dir, '1987-12_Noël chez mamie 01.jpg'));
  assert.equal(lib.items[ids[2]].path, path.join(dir, '1987-12_Noël chez mamie 03.jpg'));
  assert.equal(filesIn(lib.paths.review).length, 0);
  // Sans nom : les noms restent, la date passe devant.
  fs.writeFileSync(path.join(lib.paths.review, 'vieux.jpg'), Buffer.concat([JPEG, Buffer.from('d')]));
  await syncLibrary(lib);
  const d = Object.keys(lib.items).find((id) => lib.items[id].path.endsWith('vieux.jpg'));
  await setDateMany(lib, [d], { year: 1990, month: 6, day: 2 });
  assert.equal(lib.items[d].path, path.join('1990', '1990-06 Juin', '1990-06-02_vieux.jpg'));
  // Date impossible : rien n'est déplacé.
  const bad = await setDateMany(lib, ids, { year: 1990, month: 2, day: 31 });
  assert.equal(bad.done.length, 0);
  assert.ok(lib.items[ids[0]].path.startsWith('1987'));
  assert.equal(cleanFileName('a/b:c*  . '), 'a b c');
});

test('mode effacer : un lot mis à la corbeille d’un coup, puis remis en place', async () => {
  await photo(inbox('un.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await photo(inbox('deux.jpg'), { DateTimeOriginal: '2020:01:02 10:00:00' });
  await classifyInbox(lib);
  const ids = Object.keys(lib.items);
  const res = await trashMany(lib, [...ids, 'inconnue']);
  assert.equal(res.ids.length, 2);
  assert.equal(res.errors.length, 1);
  assert.ok(ids.every((id) => lib.items[id].trashed));
  assert.equal(filesIn(path.join(lib.root, '2020')).length, 0);
  await restoreItem(lib, ids[0]);
  assert.ok(!lib.items[ids[0]].trashed);
});

test('lieu de la photo : ville la plus proche, sans Internet', () => {
  assert.deepEqual(nearestPlace(46.9900, 6.9300), { city: 'Neuchâtel', region: '', country: 'Suisse', km: 0 });
  assert.equal(nearestPlace(48.8584, 2.2945).city, 'Paris'); // tour Eiffel : Paris, pas le nom du quartier
  assert.equal(nearestPlace(46.2, 6.15).city, 'Genève'); // nom français
  assert.equal(nearestPlace(45.57, -73.69).city, 'Laval'); // une vraie ville à côté de Montréal reste elle-même
  assert.equal(nearestPlace(45.5, -73.57).region, 'Québec');
  assert.equal(nearestPlace(0, 0), null); // GPS pas accroché
  assert.equal(nearestPlace(NaN, 3), null);
});

test('date pour un lot : la vidéo d’une Live Photo suit sa photo, numérotation sans trou', { skip: !hasVideo && 'pas de vidéo d’exemple' }, async () => {
  fs.mkdirSync(lib.paths.review, { recursive: true });
  fs.writeFileSync(path.join(lib.paths.review, 'IMG_1.jpg'), Buffer.concat([JPEG, Buffer.from('1')]));
  fs.copyFileSync(SAMPLE_MP4, path.join(lib.paths.review, 'IMG_1.mp4'));
  fs.writeFileSync(path.join(lib.paths.review, 'IMG_2.jpg'), Buffer.concat([JPEG, Buffer.from('2')]));
  await syncLibrary(lib);
  const idOf = (n) => Object.keys(lib.items).find((id) => lib.items[id].path.endsWith(n));
  const ids = [idOf('IMG_1.jpg'), idOf('IMG_1.mp4'), idOf('IMG_2.jpg')];
  const res = await setDateMany(lib, ids, { year: 2001, month: 5 }, { name: 'Pâques' });
  assert.equal(res.errors.length, 0);
  const dir = path.join('2001', '2001-05 Mai');
  assert.equal(lib.items[ids[0]].path, path.join(dir, '2001-05_Pâques 01.jpg'));
  assert.equal(lib.items[ids[1]].path, path.join(dir, '2001-05_Pâques 01.mp4'));
  assert.equal(lib.items[ids[2]].path, path.join(dir, '2001-05_Pâques 02.jpg'));
  // Tout remettre de la corbeille d'un coup
  await trashMany(lib, [ids[2]]);
  const back = await restoreMany(lib, [ids[2]]);
  assert.deepEqual(back.ids, [ids[2]]);
  assert.ok(!lib.items[ids[2]].trashed);
});

test('ancien dossier « Regroupements temporaires » : renommé en « Copies à exporter », copies gardées', async () => {
  const old = path.join(lib.root, '📤 Regroupements temporaires', 'Noël');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'a.jpg'), JPEG);
  lib.close();
  lib = await new Library(lib.root).open();
  assert.ok(fs.existsSync(path.join(lib.root, '📤 Copies à exporter', 'Noël', 'a.jpg')));
  assert.ok(!fs.existsSync(path.join(lib.root, '📤 Regroupements temporaires')));
  assert.deepEqual((await listGroups(lib)).map((g) => g.name), ["Noël"]);
});
