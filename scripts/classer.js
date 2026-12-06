// Test en ligne de commande du moteur :  npm run classer -- "D:\Photos de famille"
const { Library } = require('../src/engine/library');
const { classifyInbox, exiftool } = require('../src/engine/classify');

(async () => {
  const root = process.argv[2];
  if (!root) { console.log('Usage : npm run classer -- "<dossier de la bibliothèque>"'); process.exit(1); }
  const lib = await new Library(root).open();
  console.log(`Bibliothèque : ${lib.root}\nDossier de dépôt : ${lib.paths.inbox}\n`);
  const summary = await classifyInbox(lib, ({ done, total, file, status }) =>
    console.log(`[${done}/${total}] ${status.padEnd(10)} ${file}`));
  console.log('\nRésumé :', JSON.stringify(summary, null, 2));
  await exiftool.end();
})().catch(async (e) => { console.error(e); await exiftool.end(); process.exit(1); });
