// npm run places : fabrique src/engine/places.json, la liste des villes servant à dire
// « où la photo a été prise » sans Internet (à partir des coordonnées GPS de la photo).
//
// Source : GeoNames (https://www.geonames.org), villes de plus de 5 000 habitants,
// licence Creative Commons Attribution 4.0. À relancer seulement pour mettre la liste à jour.
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE = 'https://download.geonames.org/export/dump/';
const OUT = path.join(__dirname, '..', 'src', 'engine', 'places.json');

async function download(name, dir) {
  const res = await fetch(BASE + name);
  if (!res.ok) throw new Error(`${name} : ${res.status}`);
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  return file;
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'geonames-'));
  console.log('Téléchargement…');
  const zip = await download('cities5000.zip', dir);
  const admin = await download('admin1CodesASCII.txt', dir);
  execFileSync(process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'unzip',
    process.platform === 'win32' ? ['-xf', zip, '-C', dir] : ['-o', zip, '-d', dir]);

  const adminNames = new Map();
  for (const line of fs.readFileSync(admin, 'utf8').split('\n')) {
    const [code, name] = line.split('\t');
    if (code && name) adminNames.set(code, name);
  }
  const cities = [];
  const usedAdmin = {};
  for (const line of fs.readFileSync(path.join(dir, 'cities5000.txt'), 'utf8').split('\n')) {
    const f = line.split('\t');
    if (f.length < 15) continue;
    // Quartiers (« Paris 16 Passy ») et lieux disparus : on garde les vraies villes.
    if (/^PPL(X|H|Q|W|CH)$/.test(f[7])) continue;
    const [name, lat, lon, cc, a1] = [f[1], +f[4], +f[5], f[8], f[10]];
    const key = `${cc}.${a1}`;
    if (adminNames.has(key)) usedAdmin[key] = adminNames.get(key);
    const pop = Math.round((+f[14] || 0) / 1000); // en milliers
    cities.push([name, Math.round(lat * 1e4), Math.round(lon * 1e4), cc, adminNames.has(key) ? a1 : '', pop]);
  }
  fs.writeFileSync(OUT, JSON.stringify({
    source: 'GeoNames (www.geonames.org), CC BY 4.0, villes de plus de 5 000 habitants',
    admin: usedAdmin,
    cities,
  }));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`${cities.length} villes → ${OUT} (${(fs.statSync(OUT).size / 1e6).toFixed(1)} Mo)`);
})();
