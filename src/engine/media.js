// Types de fichiers reconnus comme photos ou vidéos.
const path = require('path');

const PHOTO_EXT = new Set([
  '.jpg', '.jpeg', '.jpe', '.png', '.heic', '.heif', '.gif', '.bmp', '.tif', '.tiff', '.webp',
  '.dng', '.cr2', '.cr3', '.nef', '.arw', '.orf', '.rw2', '.raf',
]);

const VIDEO_EXT = new Set([
  '.mp4', '.mov', '.m4v', '.avi', '.mkv', '.3gp', '.mts', '.m2ts', '.wmv', '.mpg', '.mpeg', '.webm',
]);

function mediaType(file) {
  const ext = path.extname(file).toLowerCase();
  if (PHOTO_EXT.has(ext)) return 'photo';
  if (VIDEO_EXT.has(ext)) return 'video';
  return null;
}

module.exports = { mediaType };
