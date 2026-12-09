// npm run dist : construit l'app et prépare dist/Photos de famille.zip, prêt à donner.
//
// Contenu du .zip (Windows « Extraire tout » le met dans un dossier « Photos de famille ») :
//   Application\                         l'app
//   Ouvrir Photos de famille.cmd          lanceur pour le premier lancement (remplacé ensuite par un raccourci)
//   LISEZ-MOI - Photos de famille.txt     mode d'emploi en 3 étapes
const { execFileSync, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const STAGE = path.join(DIST, 'zip');
const ZIP = path.join(DIST, 'Photos de famille.zip');
const crlf = (s) => s.replace(/\r?\n/g, '\r\n');

console.log('1/3 Construction de l’application…');
execSync('npx electron-builder --win dir', { cwd: ROOT, stdio: 'inherit' });

console.log('2/3 Préparation du dossier…');
fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(STAGE, { recursive: true });
fs.cpSync(path.join(DIST, 'win-unpacked'), path.join(STAGE, 'Application'), { recursive: true });
fs.writeFileSync(path.join(STAGE, 'Ouvrir Photos de famille.cmd'), crlf(
  '@echo off\nstart "" "%~dp0Application\\Photos de famille.exe"\n',
));
fs.writeFileSync(path.join(STAGE, 'LISEZ-MOI - Photos de famille.txt'), '\ufeff' + crlf(`PHOTOS DE FAMILLE

Pour commencer :

  1. Mettez ce dossier « Photos de famille » là où vous voulez garder vos photos
     (par exemple sur le disque D: ou sur votre disque externe).

  2. Ouvrez-le, puis double-cliquez sur « Ouvrir Photos de famille ».

  3. Cliquez sur « Ranger mes photos ici ».
     Un raccourci « Photos de famille » est créé sur le Bureau.

Ensuite, ouvrez simplement l'application avec le raccourci du Bureau.

Vos photos sont rangées dans ce dossier, par année et par mois.
Ce sont des fichiers normaux : vous pouvez aussi les voir dans l'Explorateur.

Important : ne supprimez pas le dossier « Application ».
`));

console.log('3/3 Création du .zip…');
fs.rmSync(ZIP, { force: true });
const tar = 'C:\\Windows\\System32\\tar.exe'; // outil de Windows, sait faire les .zip
if (fs.existsSync(tar)) {
  // On nomme le contenu un par un : avec « . », les chemins commencent par « ./ »
  // et l'Explorateur de Windows refuse le .zip (« dossier compressé non valide »).
  execFileSync(tar, ['-a', '-c', '-f', ZIP, '-C', STAGE, ...fs.readdirSync(STAGE)], { stdio: 'inherit' });
} else {
  execFileSync('powershell', ['-NoProfile', '-Command',
    `Compress-Archive -Path '${STAGE}\\*' -DestinationPath '${ZIP}'`], { stdio: 'inherit' });
}
const mb = (fs.statSync(ZIP).size / 1024 / 1024).toFixed(0);
console.log(`Prêt : ${ZIP} (${mb} Mo)`);
