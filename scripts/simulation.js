// Simulation « vraie vie » : npm run simulation [-- --photos 1000]
//
// Fabrique une fausse collection qui ressemble à la vraie situation :
//   - un export Amazon Photos, une copie sur le PC, une copie sur le disque externe (beaucoup de doublons),
//   - photos iPhone / Samsung / appareil photo, WhatsApp, captures d'écran, scans sans date,
//   - vidéos, Live Photos (photo + vidéo), noms accentués, mêmes noms dans des dossiers différents,
//   - compteur d'iPhone recommencé (IMG_0001.JPG différents portant le même nom),
//   - fichiers système (Thumbs.db, desktop.ini, .AAE…).
// Puis : import (comme un glisser-déposer) → classement → synchronisation → réouverture,
// et vérifie qu'aucune photo n'est perdue, dédoublée ou mal rangée, et que les originaux sont intacts.
// Deuxième partie : classement coupé net en plein milieu (comme une panne de courant), puis reprise.
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');
const { Library, hashFile, walk } = require('../src/engine/library');
const { classifyInbox, exiftool } = require('../src/engine/classify');
const { syncLibrary } = require('../src/engine/sync');
const { importPaths } = require('../src/engine/import');
const { monthFolder, fromFileName } = require('../src/engine/dates');
const { mediaType } = require('../src/engine/media');

const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
  'base64',
);
const SAMPLE_MP4 = 'C:/Windows/SystemApps/Microsoft.Windows.CloudExperienceHost_cw5n1h2txyewy/media/oobe-intro.mp4';
const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? Number(process.argv[i + 1]) : def; };

// Hasard reproductible : la même simulation donne toujours les mêmes fichiers.
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const p2 = (n) => String(n).padStart(2, '0');

const DEVICES = [
  { Make: 'Apple', Model: 'iPhone 13' }, { Make: 'Apple', Model: 'iPhone 8' },
  { Make: 'samsung', Model: 'SM-G991B' }, { Make: 'Canon', Model: 'Canon EOS 2000D' }, {},
];
const ALBUMS = ['Noël chez grand-maman', 'Vacances été', 'Fête de Léa', 'Été 2019 🌞', 'Divers', 'iPhone', 'Camping à l’île'];

function randomMoment() {
  return { year: int(2004, 2026), month: int(1, 12), day: int(1, 28), hour: int(0, 23), minute: int(0, 59), second: int(0, 59) };
}
const exifDate = (d) => `${d.year}:${p2(d.month)}:${p2(d.day)} ${p2(d.hour)}:${p2(d.minute)}:${p2(d.second)}`;

async function makePhoto(file, tags) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JPEG);
  await exiftool.write(file, tags, { writeArgs: ['-overwrite_original'] });
}

// ---------- 1. La collection « de référence » : chaque photo/vidéo unique ----------
async function buildMaster(dir, count) {
  const items = []; // { file, kind, expectFolder | null (à vérifier), twin }
  let iphoneCounter = 1;
  for (let i = 0; i < count; i++) {
    const r = rnd();
    const d = randomMoment();
    const uniq = { ImageDescription: `photo-${i}` }; // rend chaque fichier unique
    let name; let tags; let expect;
    if (r < 0.55) { // photo d'appareil avec date EXIF
      const dev = pick(DEVICES);
      name = dev.Make === 'Apple' ? `IMG_${p2(iphoneCounter++ % 9999).padStart(4, '0')}.JPG` : `DSC${int(1000, 9999)}_${i}.jpg`;
      tags = { ...uniq, ...dev, DateTimeOriginal: exifDate(d) };
      expect = monthFolder(d);
    } else if (r < 0.75) { // pas d'EXIF mais date dans le nom (WhatsApp, Pixel, capture d'écran)
      const ymd = `${d.year}${p2(d.month)}${p2(d.day)}`;
      name = pick([`IMG-${ymd}-WA${p2(i % 100).padStart(4, '0')}.jpg`, `PXL_${ymd}_${p2(d.hour)}${p2(d.minute)}${p2(d.second)}${i}.jpg`,
        `Screenshot_${d.year}-${p2(d.month)}-${p2(d.day)}-${p2(d.hour)}-${p2(d.minute)}-${p2(d.second)}_${i}.png`]);
      if (name.endsWith('.png')) name = name.replace('.png', '.jpg'); // contenu JPEG
      tags = uniq;
      const f = fromFileName(name);
      expect = monthFolder(f);
    } else if (r < 0.85) { // scan / photo sans aucune date
      name = pick(['scan', 'photo', 'image', 'Numérisation', 'Copie de photo']) + ` ${i}.jpg`;
      tags = uniq;
      expect = null;
    } else if (r < 0.93) { // Live Photo : photo + vidéo, même nom, même moment
      const n = `IMG_${String(5000 + i)}`;
      const album = pick(ALBUMS);
      const photo = path.join(dir, album, `${n}.JPG`);
      await makePhoto(photo, { ...uniq, Make: 'Apple', Model: 'iPhone 13', DateTimeOriginal: exifDate(d) });
      const video = path.join(dir, album, `${n}.MOV`);
      fs.copyFileSync(SAMPLE_MP4, video);
      await exiftool.write(video, { 'Keys:CreationDate': `${exifDate({ ...d, second: Math.min(59, d.second + 1) })}-05:00`, 'Keys:Description': `video-${i}` }, { writeArgs: ['-overwrite_original'] });
      items.push({ file: photo, expect: monthFolder(d) }, { file: video, expect: monthFolder(d), twinOf: photo });
      continue;
    } else { // vidéo seule
      name = `VID_${i}.mp4`;
      const file = path.join(dir, pick(ALBUMS), name);
      await fsp.mkdir(path.dirname(file), { recursive: true });
      fs.copyFileSync(SAMPLE_MP4, file);
      await exiftool.write(file, { 'Keys:CreationDate': `${exifDate(d)}-05:00`, 'Keys:Description': `video-${i}` }, { writeArgs: ['-overwrite_original'] });
      items.push({ file, expect: monthFolder(d), video: true });
      continue;
    }
    const file = path.join(dir, pick(ALBUMS), name);
    if (fs.existsSync(file)) { i--; continue; } // même nom dans le même album : on retire au sort
    await makePhoto(file, tags);
    items.push({ file, expect });
  }
  // Compteur d'iPhone recommencé : même nom, même dossier, photo différente (sur l'autre copie)
  return items;
}

// ---------- 2. Les trois copies (Amazon, PC, disque externe) ----------
async function copyTree(items, master, dest, { share = 1, rename = 0 } = {}) {
  let n = 0;
  for (const it of items) {
    if (it.twinOf ? false : rnd() > share) continue;
    let rel = path.relative(master, it.file);
    if (it.twinOf) rel = path.relative(master, it.file); // la vidéo suit toujours sa photo
    if (rnd() < rename && !it.twinOf && !/IMG_\d+\.JPG$/.test(rel)) rel = path.join(path.dirname(rel), `Copie de ${path.basename(rel)}`);
    const to = path.join(dest, rel);
    await fsp.mkdir(path.dirname(to), { recursive: true });
    await fsp.copyFile(it.file, to);
    n++;
  }
  return n;
}

async function addJunk(dir) {
  const junk = ['Thumbs.db', 'desktop.ini', '.DS_Store', 'IMG_0001.AAE', 'liste des photos.txt', 'facture.pdf'];
  for (const j of junk) for (const sub of ALBUMS.slice(0, 3)) {
    await fsp.mkdir(path.join(dir, sub), { recursive: true });
    await fsp.writeFile(path.join(dir, sub, j), `pas une photo ${j}`);
  }
}

async function hashesOf(dir) {
  const m = new Map();
  for await (const f of walk(dir)) if (mediaType(f)) m.set(f, await hashFile(f));
  return m;
}

// ---------- 3. Vérifications ----------
async function verify(lib, master, uniqueHashes, label) {
  const problems = [];
  const ok = (cond, msg) => { if (!cond) problems.push(msg); };
  const items = Object.entries(lib.items);
  ok(items.length === uniqueHashes.size, `${label} : ${items.length} fiches dans l'index au lieu de ${uniqueHashes.size}`);
  const inLib = new Map();
  for (const dir of fs.readdirSync(lib.root)) {
    if (!/^\d{4}$/.test(dir) && dir !== path.basename(lib.paths.review)) continue;
    for await (const f of walk(path.join(lib.root, dir))) {
      const h = await hashFile(f);
      ok(!inLib.has(h), `${label} : photo en double dans la bibliothèque : ${lib.rel(f)} et ${inLib.get(h)}`);
      inLib.set(h, lib.rel(f));
    }
  }
  for (const [h, info] of uniqueHashes) {
    const where = inLib.get(h);
    if (!where) { problems.push(`${label} : PERDUE : ${info.name}`); continue; }
    const rec = lib.items[h];
    ok(rec && rec.path === where, `${label} : index faux pour ${info.name} (${rec?.path} ≠ ${where})`);
    if (info.expect) ok(path.dirname(where) === info.expect, `${label} : mal rangée : ${info.name} → ${where} (attendu ${info.expect})`);
    else ok(where.startsWith(path.basename(lib.paths.review)), `${label} : ${info.name} devrait être « À vérifier » (${where})`);
  }
  ok(inLib.size === uniqueHashes.size, `${label} : ${inLib.size} photos rangées au lieu de ${uniqueHashes.size}`);
  const left = []; for await (const f of walk(lib.paths.inbox)) left.push(f);
  ok(left.length === 0, `${label} : ${left.length} fichiers restés dans « À classer »`);
  const again = await syncLibrary(lib);
  ok(Object.values(again).every((v) => v === 0), `${label} : la synchronisation trouve encore des écarts ${JSON.stringify(again)}`);
  const reopened = await new Library(lib.root).open();
  ok(Object.keys(reopened.items).length === uniqueHashes.size, `${label} : après réouverture, ${Object.keys(reopened.items).length} fiches`);
  reopened.close();
  return problems;
}

// ---------- Processus enfant : classe puis se fait couper net ----------
if (process.argv[2] === '--child') {
  (async () => {
    const lib = await new Library(process.argv[3]).open();
    await classifyInbox(lib, (p) => process.send?.(p));
    process.send?.({ finished: true });
  })();
  return;
}

(async () => {
  const count = arg('photos', 800);
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'simulation-photos-'));
  const t0 = Date.now();
  const say = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s]`, ...a);
  const report = [];
  try {
    say(`Fabrication de ${count} photos/vidéos uniques…`);
    const master = path.join(root, 'reference');
    const items = await buildMaster(master, count);
    const uniqueHashes = new Map();
    for (const it of items) uniqueHashes.set(await hashFile(it.file), { name: path.relative(master, it.file), expect: it.expect });
    say(`${uniqueHashes.size} fichiers uniques (${items.filter((i) => i.expect === null).length} sans date, ${items.filter((i) => i.twinOf).length} Live Photos, ${items.filter((i) => i.video).length} vidéos)`);

    const sources = {
      amazon: path.join(root, 'Amazon Photos Downloads'),
      pc: path.join(root, 'PC', 'Photos'),
      hdd: path.join(root, 'Disque externe', 'Photos'),
    };
    const nA = await copyTree(items, master, sources.amazon, { share: 1 });
    const nP = await copyTree(items, master, sources.pc, { share: 0.9, rename: 0.1 });
    const nH = await copyTree(items, master, sources.hdd, { share: 0.8, rename: 0.05 });
    // Compteur d'iPhone recommencé : sur le disque externe, un autre IMG_0001.JPG… dans « iPhone »
    const reset = [];
    for (let k = 1; k <= 5; k++) {
      const d = randomMoment();
      const file = path.join(sources.hdd, 'iPhone', `IMG_${String(k).padStart(4, '0')}.JPG`);
      const other = path.join(sources.pc, 'iPhone', `IMG_${String(k).padStart(4, '0')}.JPG`);
      await makePhoto(file, { ImageDescription: `recommence-${k}`, Make: 'Apple', Model: 'iPhone 15', DateTimeOriginal: exifDate(d) });
      if (!fs.existsSync(other)) await makePhoto(other, { ImageDescription: `ancien-${k}`, Make: 'Apple', Model: 'iPhone 4', DateTimeOriginal: exifDate(randomMoment()) });
      for (const f of [file, other]) uniqueHashes.set(await hashFile(f), { name: path.relative(root, f), expect: null, fromFile: f });
      reset.push(file);
    }
    for (const v of uniqueHashes.values()) if (v.fromFile) {
      const tags = await exiftool.read(v.fromFile);
      const dt = tags.DateTimeOriginal;
      v.expect = monthFolder({ year: dt.year, month: dt.month });
    }
    for (const s of Object.values(sources)) await addJunk(s);
    const before = new Map();
    for (const src of Object.values(sources)) for (const [f, h] of await hashesOf(src)) before.set(f, h);
    const totalMedia = before.size;
    say(`Copies : Amazon ${nA}, PC ${nP}, disque externe ${nH} (+ fichiers système) → ${totalMedia} fichiers pour ${uniqueHashes.size} photos uniques`);


    // ---------- Partie A : tout d'un coup ----------
    const lib = await new Library(path.join(root, 'Bibliotheque A')).open();
    let t = Date.now();
    // PC et disque externe ont tous les deux un dossier « Photos » : glissés ensemble, comme en vrai.
    const imp = await importPaths(lib, Object.values(sources));
    const importSec = (Date.now() - t) / 1000;
    say(`Import : ${imp.copied} fichiers copiés dans « À classer » en ${importSec.toFixed(1)} s (${imp.same} copies identiques ignorées, ${imp.errors.length} erreurs)`);
    if (imp.copied + imp.same !== totalMedia) report.push(`IMPORT : ${totalMedia - imp.copied - imp.same} photos/vidéos n'ont PAS été copiées dans « À classer »`);
    t = Date.now();
    const s = await classifyInbox(lib);
    const classSec = (Date.now() - t) / 1000;
    say(`Classement en ${classSec.toFixed(1)} s : ${s.classes} rangées, ${s.aVerifier} à vérifier, ${s.doublons} doublons, ${s.erreurs.length} erreurs`);
    report.push(...s.erreurs.map((e) => `Erreur de classement : ${e.file} : ${e.message}`));
    report.push(...await verify(lib, master, uniqueHashes, 'A'));
    const dupFiles = []; for await (const f of walk(lib.paths.duplicates)) dupFiles.push(f);
    if (dupFiles.length !== imp.copied - uniqueHashes.size) report.push(`A : ${dupFiles.length} fichiers dans Doublons au lieu de ${imp.copied - uniqueHashes.size}`);
    lib.close();

    // ---------- Partie B : classement coupé net en plein milieu, puis reprise ----------
    const libB = await new Library(path.join(root, 'Bibliotheque B')).open();
    await importPaths(libB, Object.values(sources));
    libB.close();
    const cutAt = Math.floor(imp.copied * 0.4);
    await new Promise((resolve) => {
      const child = fork(__filename, ['--child', libB.root], { stdio: 'ignore' });
      child.on('message', (p) => { if (p.done >= cutAt || p.finished) child.kill(); });
      child.on('exit', resolve);
    });
    say(`Partie B : classement coupé net vers ${cutAt}/${imp.copied} fichiers (comme une panne)`);
    const reopened = await new Library(libB.root).open();
    const sync = await syncLibrary(reopened);
    await classifyInbox(reopened);
    say(`Reprise : synchronisation ${JSON.stringify(sync)}, puis classement du reste`);
    report.push(...await verify(reopened, master, uniqueHashes, 'B (après coupure)'));
    reopened.close();

    // ---------- Les originaux n'ont pas bougé ----------
    let touched = 0;
    for (const [f, h] of before) { if (!fs.existsSync(f) || (await hashFile(f)) !== h) touched++; }
    if (touched) report.push(`ORIGINAUX : ${touched} fichiers modifiés ou disparus dans les sources !`);

    // ---------- Bilan ----------
    const perFile = classSec / imp.copied;
    console.log('\n================ BILAN ================');
    console.log(`Fichiers traités : ${imp.copied} (dont ${uniqueHashes.size} uniques)`);
    console.log(`Vitesse : import ${(imp.copied / importSec).toFixed(0)} fichiers/s, classement ${(1 / perFile).toFixed(0)} fichiers/s`);
    console.log(`Estimation pour 20 000 fichiers (petits) : ~${Math.ceil((20000 * perFile) / 60)} min de classement`);
    if (report.length) {
      console.log(`\n❌ ${report.length} problème(s) :`);
      for (const r of report.slice(0, 40)) console.log('  -', r);
      process.exitCode = 1;
    } else {
      console.log('\n✅ Aucune photo perdue, aucun double dans la bibliothèque, toutes bien rangées, originaux intacts,');
      console.log('   reprise correcte après une coupure en plein classement.');
    }
  } finally {
    await exiftool.end();
    if (!process.argv.includes('--garder')) await fsp.rm(root, { recursive: true, force: true }).catch(() => {});
    else console.log('Dossier gardé :', root);
  }
})();
