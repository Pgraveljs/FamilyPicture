// Guide d'utilisation, affiché dans l'application (menu de gauche : « Guide d'utilisation »).
// Écrit pour quelqu'un qui n'est pas à l'aise avec l'informatique : phrases courtes, pas de jargon.
// Utilise el() et $() définis dans app.js (appelés seulement à l'affichage).

const GUIDE = [
  {
    id: 'menu', icon: 'layout-grid', title: 'Le menu de gauche',
    intro: 'Tout se trouve dans trois onglets, en haut à gauche :',
    steps: [
      'Photos : toutes vos photos, vos favoris, et la liste des années et des mois.',
      'Albums : vos albums (des regroupements par thème) et les copies préparées pour exporter.',
      'Rangement : les nouvelles photos à classer, les photos sans date à vérifier, les doublons et la corbeille.',
    ],
    tip: 'Un petit point orange sur « Rangement » veut dire que des photos attendent d’être classées ou vérifiées. Le guide et le style tricot sont toujours en bas du menu.',
  },
  {
    id: 'ajouter', icon: 'inbox', title: 'Ajouter des photos',
    intro: 'Vous n’avez rien à ranger vous-même : l’application s’en occupe.',
    steps: [
      'Glissez vos photos ou un dossier entier sur la fenêtre de l’application. Ou copiez-les dans le dossier « À classer » : onglet « Rangement », bouton « Ouvrir le dossier « À classer » ».',
      'Le classement commence tout seul. Chaque photo est rangée dans un dossier par année, puis par mois, grâce à la date où elle a été prise.',
      'Une fenêtre montre l’avancement. Vous pouvez cliquer sur « Arrêter » à tout moment : rien n’est perdu, le reste sera classé plus tard.',
    ],
    tip: 'Une photo déjà présente n’est jamais rangée deux fois : la copie en trop est mise de côté dans « Doublons » (onglet « Rangement »).',
  },
  {
    id: 'regarder', icon: 'images', title: 'Regarder vos photos',
    steps: [
      'Dans l’onglet « Photos », cliquez sur une année, puis sur un mois. « Toutes les photos » montre tout, des plus récentes aux plus anciennes.',
      'Cliquez sur une photo pour l’ouvrir en grand. Les flèches ← et → du clavier passent à la suivante. La touche Échap referme.',
      'Cliquez sur « Favori » (le cœur) pour retrouver une photo plus tard dans « Favoris ».',
      'Sous la date, le lieu indique où la photo a été prise (si le téléphone avait le GPS). Le bouton « Infos » montre le détail (lieu, appareil, taille…) et permet d’ouvrir le dossier de la photo.',
      'Les boutons − et + en bas agrandissent ou rapetissent la photo. « Taille écran » la remet en entier à l’écran.',
      'Le petit curseur en haut à droite change la taille des vignettes.',
    ],
    tip: 'Le bouton « Filtres » permet de chercher un mot, une période (du… au…) ou un appareil photo. « Enlever les filtres » remet tout comme avant.',
  },
  {
    id: 'dates', icon: 'calendar', title: 'Les dates des photos',
    intro: 'Certaines photos (scans, vieilles photos, images reçues) n’ont pas de date. Elles attendent dans « À vérifier » (onglet « Rangement »).',
    steps: [
      'Pour une seule photo : ouvrez-la, choisissez le mois et l’année (le jour est facultatif), puis « Ranger à cette date ».',
      'Pour plusieurs photos du même moment : cliquez sur « Choisir des photos », cochez-les, puis « Donner une date… ».',
      'Si vous voulez, donnez-leur un nouveau nom, par exemple « Noël chez mamie ». Elles s’appelleront « Noël chez mamie 01 », « 02 »…',
    ],
    tip: 'Une date est fausse ? Ouvrez la photo, cliquez sur « Infos », puis « Changer la date ». Vous ne connaissez pas le jour exact ? Le mois et l’année suffisent.',
  },
  {
    id: 'albums', icon: 'book-heart', title: 'Les albums',
    intro: 'Un album regroupe des photos sur un thème (un voyage, un anniversaire…). Les photos ne sont ni copiées ni déplacées : elles restent à leur place.',
    steps: [
      'Dans l’onglet « Albums », cliquez sur « Créer un album » (ou sur « Choisir des photos » au-dessus des photos), puis cochez les photos voulues. Maj + clic coche toute une série d’un coup.',
      'Cliquez sur « Ajouter à un album », puis écrivez un nom ou choisissez un album existant.',
      'L’album apparaît dans l’onglet « Albums ». Une photo peut être dans plusieurs albums.',
      'Ouvrez un album pour le renommer, le supprimer ou en retirer des photos.',
    ],
    tip: 'Supprimer un album ou en retirer une photo n’efface aucune photo. « Tout choisir », à côté du nom d’un mois, coche tout le mois d’un coup.',
  },
  {
    id: 'exporter', icon: 'folder-up', title: 'Copier pour exporter',
    intro: 'Pour envoyer des photos à l’imprimeur, les mettre sur une clé USB ou les donner à quelqu’un.',
    steps: [
      'Choisissez les photos (ou ouvrez un album), puis cliquez sur « Copier pour exporter… ».',
      'Donnez un nom à vos copies, ou choisissez directement une clé USB ou un autre disque.',
      'Les copies se retrouvent dans « Regroupements temporaires » (onglet « Albums »). Quand vous n’en avez plus besoin, cliquez sur « Supprimer les copies ».',
    ],
    tip: 'Supprimer les copies ne touche jamais à vos photos d’origine.',
  },
  {
    id: 'effacer', icon: 'trash-2', title: 'Supprimer des photos',
    steps: [
      'Une seule photo : ouvrez-la et cliquez sur « Supprimer ».',
      'Plusieurs photos : cliquez sur « Supprimer des photos » (au-dessus des photos), cochez-les (une croix rouge apparaît), puis « Mettre à la corbeille ».',
      'Les photos vont dans la « Corbeille » (onglet « Rangement »). Pour en récupérer une, ouvrez-la puis « Remettre dans mes photos ». « Tout remettre en place » les récupère toutes.',
    ],
    tip: 'Seul « Vider la corbeille » supprime pour de bon. Une confirmation est toujours demandée avant.',
  },
  {
    id: 'menage', icon: 'copy', title: 'Les doublons',
    intro: 'Quand la même photo est importée deux fois, la deuxième copie est mise de côté dans « Doublons ».',
    steps: [
      'Dans l’onglet « Rangement », ouvrez « Doublons » pour voir combien de place ils prennent.',
      'Cliquez sur « Supprimer les doublons » : l’application vérifie à nouveau que chaque copie est bien identique à une photo toujours présente avant de l’effacer.',
    ],
  },
];

const GUIDE_SAFE = [
  ['hard-drive', 'Tout reste sur votre ordinateur. Rien n’est envoyé sur Internet.'],
  ['folder', 'Vos photos sont des fichiers normaux, rangés par année et par mois. Vous pouvez aussi les voir dans l’Explorateur de Windows.'],
  ['copy', 'Pensez à faire de temps en temps une copie de tout le dossier sur un autre disque. C’est la meilleure protection contre une panne.'],
  ['triangle-alert', 'Ne supprimez pas le dossier « Application » : c’est lui qui fait marcher l’application.'],
];

const GUIDE_KEYS = [
  ['← →', 'photo précédente / suivante'],
  ['Échap', 'fermer la photo'],
  ['F', 'ajouter aux favoris'],
  ['Espace', 'cocher la photo affichée (pendant « Choisir des photos »)'],
  ['I', 'afficher les infos (lieu, appareil…)'],
  ['+ − 0', 'zoomer, dézoomer, taille normale'],
  ['Suppr', 'mettre à la corbeille'],
  ['Maj + clic', 'choisir toute une série'],
];

function guidePanel() {
  const box = el('div', { class: 'guide' });
  const sections = new Map();

  box.append(
    el('div', { class: 'guide-hello' },
      el('span', { class: 'guide-icon guide-hello-icon', 'aria-hidden': 'true' }, icon('heart')),
      el('div', {},
        el('h3', {}, 'Bienvenue !'),
        el('p', {}, 'Cette application range vos photos et vidéos de famille par année et par mois, toute seule. Vous n’avez qu’à les ajouter, puis à les regarder. Voici l’essentiel, en quelques minutes.'))),
  );

  const toc = el('nav', { class: 'guide-toc', 'aria-label': 'Sommaire' });
  for (const s of GUIDE) {
    toc.append(el('button', { class: 'chip', onclick: () => sections.get(s.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) },
      icon(s.icon), s.title));
  }
  box.append(toc);

  for (const s of GUIDE) {
    const card = el('section', { class: 'guide-card' },
      el('h4', {}, el('span', { class: 'guide-icon', 'aria-hidden': 'true' }, icon(s.icon)), s.title));
    if (s.intro) card.append(el('p', {}, s.intro));
    card.append(el('ol', { class: 'guide-steps' }, ...s.steps.map((t) => el('li', {}, t))));
    if (s.tip) card.append(el('p', { class: 'guide-tip' }, el('strong', {}, 'Bon à savoir : '), s.tip));
    sections.set(s.id, card);
    box.append(card);
  }

  const where = el('p', { class: 'guide-where muted' });
  box.append(el('section', { class: 'guide-card guide-safe' },
    el('h4', {}, el('span', { class: 'guide-icon', 'aria-hidden': 'true' }, icon('shield-check')), 'En toute tranquillité'),
    el('ul', {}, ...GUIDE_SAFE.map(([i, t]) => el('li', {}, icon(i), el('span', {}, t)))),
    where,
    el('button', { class: 'btn btn-soft', onclick: () => window.api.openFolder('root') }, 'Ouvrir le dossier de mes photos')));
  window.api.info().then((info) => { if (info?.root) where.textContent = `Vos photos sont dans : ${info.root}`; }).catch(() => {});

  box.append(el('section', { class: 'guide-card' },
    el('h4', {}, el('span', { class: 'guide-icon', 'aria-hidden': 'true' }, icon('keyboard')), 'Raccourcis clavier (facultatif)'),
    el('table', { class: 'guide-keys' }, ...GUIDE_KEYS.map(([k, t]) => el('tr', {}, el('td', {}, el('kbd', {}, k)), el('td', {}, t))))));

  box.append(el('p', { class: 'guide-end' }, 'Bonne visite dans vos souvenirs ! 🌿'));
  return box;
}
