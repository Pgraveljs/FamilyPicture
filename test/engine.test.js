// Tests du moteur : npm test
// Chaque test travaille dans un dossier temporaire neuf ; aucune vraie photo n'est touchée.
const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Library } = require('../src/engine/library');
const { classifyInbox, setDate, exiftool } = require('../src/engine/classify');
const { syncLibrary } = require('../src/engine/sync');
const { importPaths } = require('../src/engine/import');
const { fromFileName } = require('../src/engine/dates');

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
  JSON.parse(fs.readFileSync(lib.indexFile, 'utf8'));
});

test('index abîmé : réparé depuis la copie de secours, favoris conservés', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await classifyInbox(lib);
  const [id] = Object.keys(lib.items);
  lib.items[id].favorite = true;
  await lib.save();
  await new Library(lib.root).open(); // fait la copie de secours
  fs.writeFileSync(lib.indexFile, '{"version":1,"items":{');
  const reopened = await new Library(lib.root).open();
  assert.equal(reopened.recovered, 'backup');
  assert.equal(reopened.items[id].favorite, true);
});

test('index et copie abîmés : reconstruit depuis les dossiers', async () => {
  await photo(inbox('a.jpg'), { DateTimeOriginal: '2020:01:01 10:00:00' });
  await photo(inbox('b.jpg'), { DateTimeOriginal: '2021:01:01 10:00:00' });
  await classifyInbox(lib);
  fs.writeFileSync(lib.indexFile, 'xx');
  fs.writeFileSync(lib.backupFile, 'xx');
  const reopened = await new Library(lib.root).open();
  assert.equal(reopened.recovered, 'rebuild');
  assert.equal((await syncLibrary(reopened)).ajoutees, 2);
  assert.ok(fs.readdirSync(lib.paths.data).some((f) => f.includes('abime')), 'index abîmé gardé de côté');
});

test('premier lancement : rien n’est créé avant ouverture', async () => {
  const fresh = path.join(tmp, 'neuf');
  fs.mkdirSync(fresh);
  assert.equal(await Library.exists(fresh), false);
  assert.deepEqual(fs.readdirSync(fresh), []);
  await new Library(fresh).open();
  assert.equal(await Library.exists(fresh), true);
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
