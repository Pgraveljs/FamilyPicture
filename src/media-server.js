// Sert les photos, vidéos et vignettes à l'interface via l'adresse fp://
//   fp://thumb/<id>  vignette (en cache)
//   fp://view/<id>   photo affichable par le navigateur (HEIC/RAW convertis en grand aperçu)
//   fp://media/<id>  fichier original (vidéos, avec avance rapide)
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { Readable } = require('stream');
const { nativeImage } = require('electron');
const { exiftool } = require('./engine/classify');

const BROWSER_IMAGES = new Set(['.jpg', '.jpeg', '.jpe', '.png', '.gif', '.webp', '.bmp', '.avif']);

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.jpe': 'image/jpeg', '.png': 'image/png',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.3gp': 'video/3gpp',
};

// File d'attente : on limite le nombre de vignettes calculées en même temps.
const MAX_JOBS = 4;
let running = 0;
const waiting = [];
async function limited(fn) {
  if (running >= MAX_JOBS) await new Promise((r) => waiting.push(r));
  running++;
  try { return await fn(); } finally { running--; waiting.shift()?.(); }
}

const pending = new Map(); // évite de calculer deux fois la même vignette

async function exists(p) { try { await fsp.access(p); return true; } catch { return false; } }

// Fabrique une image JPEG réduite. Windows sait faire les vignettes des photos ET des vidéos
// (et des HEIC si l'extension HEIF est installée). En secours : l'aperçu intégré au fichier.
async function makePreview(src, dest, size) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  try {
    const img = await nativeImage.createThumbnailFromPath(src, { width: size, height: size });
    if (!img.isEmpty()) { await fsp.writeFile(dest, img.toJPEG(82)); return true; }
  } catch { /* on essaie autre chose */ }
  for (const extract of ['extractPreview', 'extractJpgFromRaw', 'extractThumbnail']) {
    try { await exiftool[extract](src, dest); if (await exists(dest)) return true; } catch { /* suivant */ }
  }
  return false;
}

function cached(lib, kind, id, size) {
  const dest = path.join(lib.paths.data, kind, id.slice(0, 2), `${id}.jpg`);
  const key = `${kind}/${id}`;
  if (!pending.has(key)) {
    pending.set(key, (async () => {
      if (await exists(dest)) return dest;
      const ok = await limited(() => makePreview(lib.abs(lib.items[id].path), dest, size));
      return ok ? dest : null;
    })().finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

// Envoie un fichier, en gérant les « morceaux » demandés par le lecteur vidéo.
async function sendFile(file, request) {
  const { size } = await fsp.stat(file);
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = /bytes=(\d*)-(\d*)/.exec(request.headers.get('range') || '');
  if (range) {
    const start = range[1] ? +range[1] : 0;
    const end = range[2] ? Math.min(+range[2], size - 1) : size - 1;
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
      status: 206,
      headers: {
        'Content-Type': type, 'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1),
      },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), {
    headers: { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(size) },
  });
}

function createHandler(getLib) {
  return async (request) => {
    const lib = getLib();
    const url = new URL(request.url);
    const id = url.pathname.replace(/^\//, '');
    if (!lib || !lib.items[id]) return new Response('Introuvable', { status: 404 });
    const file = lib.abs(lib.items[id].path);
    try {
      if (url.host === 'thumb') {
        const t = await cached(lib, 'thumbs', id, 400);
        return t ? sendFile(t, request) : new Response('', { status: 404 });
      }
      if (url.host === 'view') {
        if (BROWSER_IMAGES.has(path.extname(file).toLowerCase())) return sendFile(file, request);
        const big = await cached(lib, 'previews', id, 2560);
        return big ? sendFile(big, request) : new Response('', { status: 404 });
      }
      if (url.host === 'media') return sendFile(file, request);
    } catch (e) {
      return new Response(e.message, { status: 500 });
    }
    return new Response('', { status: 404 });
  };
}

module.exports = { createHandler };
