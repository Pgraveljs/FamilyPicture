// Trouve la vraie date de prise de vue d'une photo ou d'une vidéo.
// On ne se fie JAMAIS à la date du fichier : après un téléchargement
// (Amazon Photos, etc.), c'est la date du téléchargement.
const path = require('path');

const MIN_YEAR = 1900;

function isPlausible(d) {
  if (!d) return false;
  const maxYear = new Date().getFullYear() + 1;
  return d.year >= MIN_YEAR && d.year <= maxYear &&
    d.month >= 1 && d.month <= 12 && d.day >= 1 && d.day <= 31;
}

// Convertit une valeur exiftool (ExifDateTime ou texte) en heure locale "telle qu'affichée".
function fromExif(value, { utc = false } = {}) {
  if (!value || typeof value !== 'object' || value.year == null) return null;
  let d = {
    year: value.year, month: value.month, day: value.day,
    hour: value.hour ?? 0, minute: value.minute ?? 0, second: value.second ?? 0, hasTime: true,
  };
  if (!isPlausible(d)) return null;
  if (utc) {
    // Les vidéos stockent souvent l'heure en UTC : on la ramène à l'heure locale du PC.
    const t = new Date(Date.UTC(d.year, d.month - 1, d.day, d.hour, d.minute, d.second));
    d = {
      year: t.getFullYear(), month: t.getMonth() + 1, day: t.getDate(),
      hour: t.getHours(), minute: t.getMinutes(), second: t.getSeconds(), hasTime: true,
    };
  }
  return d;
}

// Dates présentes dans le nom : IMG_20230512_153022, PXL_20230512_153022123,
// IMG-20230512-WA0001 (WhatsApp), Screenshot_2023-05-12-15-30-22, 2023-05-12 15.30.22 ...
const NAME_RE = /(?<!\d)((?:19|20)\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:[ _T-]?([01]\d|2[0-3])[-_.:h]?([0-5]\d)[-_.:m]?([0-5]\d))?/;

// Dates à la française dans le nom : 05-04-2008.jpg, 25.12.2010 (2).jpg = jour-mois-année.
// (Appareils dont l'horloge n'a jamais été réglée, photos renommées à la main.)
// Si le premier nombre ne peut pas être un jour mais le second oui (04-25-2008), c'est l'ordre américain.
const DMY_RE = /(?<!\d)(\d{1,2})[-_.](\d{1,2})[-_.]((?:19|20)\d{2})(?!\d)/;

function fromDayMonthYear(name) {
  const m = DMY_RE.exec(name);
  if (!m) return null;
  let day = +m[1];
  let month = +m[2];
  if (month > 12 && day <= 12) [day, month] = [month, day];
  const d = { year: +m[3], month, day, hour: 12, minute: 0, second: 0, hasTime: false };
  if (!isPlausible(d) || day > new Date(d.year, month, 0).getDate()) return null;
  return d;
}

function fromFileName(file) {
  const m = NAME_RE.exec(path.basename(file));
  if (!m) return fromDayMonthYear(path.basename(file));
  const d = {
    year: +m[1], month: +m[2], day: +m[3],
    hour: m[4] ? +m[4] : 0, minute: m[5] ? +m[5] : 0, second: m[6] ? +m[6] : 0,
    hasTime: !!m[4],
  };
  return isPlausible(d) ? d : null;
}

// Renvoie { date, source } ou null si aucune date fiable.
function findDate(tags, file, type) {
  const candidates = type === 'video'
    ? [
        // Apple écrit CreationDate en heure locale avec fuseau : le plus fiable.
        ['CreationDate', false],
        ['DateTimeOriginal', false],
        ['MediaCreateDate', true],
        ['TrackCreateDate', true],
        ['CreateDate', true],
      ]
    : [
        ['DateTimeOriginal', false],
        ['SubSecDateTimeOriginal', false],
        ['CreateDate', false],
        ['DateCreated', false],
        ['GPSDateTime', true],
      ];

  for (const [tag, utc] of candidates) {
    const d = fromExif(tags[tag], { utc });
    if (d) return { date: d, source: tag };
  }
  const d = fromFileName(file);
  if (d) return { date: d, source: 'nom du fichier' };
  return null;
}

const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet',
  'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];

const pad = (n, w = 2) => String(n).padStart(w, '0');

function monthFolder(d) {
  return path.join(String(d.year), `${d.year}-${pad(d.month)} ${MONTHS[d.month - 1]}`);
}

function baseName(d, originalStem) {
  const day = `${d.year}-${pad(d.month)}-${pad(d.day)}`;
  return d.hasTime
    ? `${day}_${pad(d.hour)}${pad(d.minute)}${pad(d.second)}`
    : `${day}_${originalStem}`;
}

function toIso(d) {
  return `${d.year}-${pad(d.month)}-${pad(d.day)}T${pad(d.hour)}:${pad(d.minute)}:${pad(d.second)}`;
}

module.exports = { findDate, fromFileName, monthFolder, baseName, toIso, MONTHS };
