// npm run icons : copie dans src/ui/icons.js les icônes utilisées par l'interface.
// Icônes : Lucide (https://lucide.dev), licence ISC. Copiées dans l'application : rien n'est chargé d'Internet.
// Pour ajouter une icône : ajoutez son nom (voir lucide.dev) à la liste, puis relancez npm run icons.
const fs = require('fs');
const path = require('path');

const NAMES = [
  'images', 'book-heart', 'inbox', 'layout-grid', 'heart', 'triangle-alert', 'copy', 'trash-2',
  'folder-up', 'album', 'circle-help', 'palette',
  'square-check', 'calendar', 'info', 'folder-open', 'undo-2', 'map-pin', 'camera', 'sliders-horizontal',
  'image', 'timer', 'hard-drive', 'folder', 'map', 'keyboard', 'shield-check', 'plus', 'zoom-in',
];
const DIR = path.join(__dirname, '..', 'node_modules', 'lucide-static', 'icons');
const OUT = path.join(__dirname, '..', 'src', 'ui', 'icons.js');

const icons = {};
for (const name of NAMES) {
  const svg = fs.readFileSync(path.join(DIR, `${name}.svg`), 'utf8');
  icons[name] = svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')).replace(/\s+/g, ' ').trim();
}
const version = require(path.join(DIR, '..', 'package.json')).version;
fs.writeFileSync(OUT, `// Fichier fabriqué par « npm run icons » : ne pas modifier à la main.
// Icônes Lucide v${version} (https://lucide.dev) — licence ISC :
// Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee
// is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.
// Copyright (c) Lucide Icons and Contributors.

const ICONS = ${JSON.stringify(icons, null, 2)};

// Crée une icône <svg> (trait fin, couleur du texte).
function icon(name, cls = 'ni') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', cls);
  svg.innerHTML = ICONS[name] || '';
  return svg;
}

// Remplace les <i data-icon="nom"></i> de la page par les icônes.
function hydrateIcons(root = document) {
  for (const i of root.querySelectorAll('i[data-icon]')) i.replaceWith(icon(i.dataset.icon, i.className || 'ni'));
}
`);
console.log(`${NAMES.length} icônes → ${OUT}`);
