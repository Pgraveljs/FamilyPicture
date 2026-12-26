// « Où la photo a été prise » : la ville la plus proche des coordonnées GPS, sans Internet.
// Liste des villes : places.json (GeoNames, CC BY 4.0), fabriquée par scripts/build-places.js.
const path = require('path');
const fs = require('fs');

let data = null;
function load() {
  if (!data) data = JSON.parse(fs.readFileSync(path.join(__dirname, 'places.json'), 'utf8'));
  return data;
}

// Noms anglais de GeoNames → noms français, là où ça se remarque.
const REGION_FR = {
  Quebec: 'Québec',
  'British Columbia': 'Colombie-Britannique',
  'New Brunswick': 'Nouveau-Brunswick',
  'Nova Scotia': 'Nouvelle-Écosse',
  'Newfoundland and Labrador': 'Terre-Neuve-et-Labrador',
  'Northwest Territories': 'Territoires du Nord-Ouest',
  'Prince Edward Island': 'Île-du-Prince-Édouard',
};

// GeoNames donne souvent le nom anglais des grandes villes : leur nom français.
const CITY_FR = {
  Geneva: 'Genève', Basel: 'Bâle', Bern: 'Berne', Zurich: 'Zurich', Lucerne: 'Lucerne', Sion: 'Sion',
  London: 'Londres', Edinburgh: 'Édimbourg', Dublin: 'Dublin', Brussels: 'Bruxelles', Antwerp: 'Anvers', Ghent: 'Gand', Bruges: 'Bruges',
  Rome: 'Rome', Milan: 'Milan', Naples: 'Naples', Turin: 'Turin', Florence: 'Florence', Venice: 'Venise', Genoa: 'Gênes',
  Lisbon: 'Lisbonne', Seville: 'Séville', Barcelona: 'Barcelone', Saragossa: 'Saragosse', Majorca: 'Majorque',
  Munich: 'Munich', Cologne: 'Cologne', Vienna: 'Vienne', Prague: 'Prague', Warsaw: 'Varsovie', Krakow: 'Cracovie',
  Copenhagen: 'Copenhague', Stockholm: 'Stockholm', Athens: 'Athènes', Moscow: 'Moscou', 'Saint Petersburg': 'Saint-Pétersbourg',
  'The Hague': 'La Haye', Bucharest: 'Bucarest', Beijing: 'Pékin', 'Mexico City': 'Mexico', 'New York City': 'New York',
  'Quebec': 'Québec', 'Trois-Rivieres': 'Trois-Rivières', Montreal: 'Montréal',
};

let countryNames = null;
function countryName(cc) {
  try {
    countryNames ??= new Intl.DisplayNames(['fr'], { type: 'region' });
    return countryNames.of(cc) || cc;
  } catch { return cc; }
}

const toRad = (d) => (d * Math.PI) / 180;
function km(lat1, lon1, lat2, lon2) {
  const a = Math.sin(toRad(lat2 - lat1) / 2) ** 2
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Ville la plus proche : { city, region, country, km } ou null si coordonnées invalides. */
function nearestPlace(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  if (lat === 0 && lon === 0) return null; // GPS pas encore accroché : « 0, 0 » n'est pas un vrai lieu
  const { cities, admin } = load();
  // 1. La ville la plus proche. 2. Parmi les villes presque aussi proches, la plus peuplée :
  // on dit « Paris » ou « Québec » plutôt que le nom d'un quartier ou d'une banlieue collée.
  const dist = cities.map((c) => km(lat, lon, c[1] / 1e4, c[2] / 1e4));
  let nearest = Infinity;
  for (const d of dist) if (d < nearest) nearest = d;
  if (!Number.isFinite(nearest)) return null;
  const limit = nearest * 1.5 + 10;
  let best = null;
  for (let i = 0; i < cities.length; i++) {
    if (dist[i] <= limit && (!best || cities[i][5] > best[5])) best = cities[i];
  }
  const [name, la, lo, cc, a1] = best;
  const regionEn = a1 ? admin[`${cc}.${a1}`] : '';
  const region = REGION_FR[regionEn] || regionEn || '';
  return {
    city: CITY_FR[name] || name,
    region: region && region !== name ? region : '',
    country: countryName(cc),
    km: Math.round(km(lat, lon, la / 1e4, lo / 1e4)),
  };
}

module.exports = { nearestPlace };
