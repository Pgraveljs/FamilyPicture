# Photos de famille

Application Windows pour garder les photos et vidéos de famille **sur son propre disque**, sans service en ligne.
On dépose les photos dans un dossier « À classer » et l'application les range toute seule par **année et par mois**.
Elle met aussi les doublons de côté et regroupe les photos sans date pour qu'on les vérifie.
Les photos restent des fichiers normaux, visibles dans l'Explorateur Windows.

Un **Guide d'utilisation**, simple et illustré, est intégré à l'application (en bas du menu de gauche).

Le menu de gauche a trois onglets :
- **Photos** : toutes les photos, les favoris, les années et les mois ;
- **Albums** : les albums et les regroupements temporaires (copies pour exporter) ;
- **Rangement** : la carte « À classer », les photos « À vérifier », les doublons et la corbeille. Un point orange s'y allume quand des photos attendent d'être classées ou vérifiées.

---

## Installation

### Ce qu'il faut
- Un PC sous **Windows 10 ou 11**.
- Assez de place sur le disque où iront les photos : la taille de la collection, plus un peu de marge.
- Le fichier **`Photos de famille.zip`** (environ 150 Mo). Voir [Fabriquer le fichier .zip](#fabriquer-le-fichier-zip) plus bas.

Aucun droit d'administrateur n'est nécessaire et rien n'est installé dans Windows.

### Étape 1 : extraire le .zip
1. Faites un clic droit sur `Photos de famille.zip`, puis **Extraire tout…**, puis **Extraire**.
2. Vous obtenez un dossier **Photos de famille** qui contient :
   ```
   Photos de famille\
   ├── Application\                       ← le programme (ne pas y toucher)
   ├── Ouvrir Photos de famille.cmd       ← pour le premier lancement
   └── LISEZ-MOI - Photos de famille.txt
   ```

> ⚠️ N'ouvrez pas l'application directement depuis le .zip : il faut d'abord l'extraire.

### Étape 2 : mettre le dossier au bon endroit
Déplacez le dossier **Photos de famille** là où vous voulez **garder vos photos**, par exemple :
- `D:\Photos de famille` (deuxième disque du PC),
- `E:\Photos de famille` (disque dur externe).

**Les photos sont rangées dans ce même dossier**, à côté de l'application. Choisissez donc un disque qui a assez de place.
Évitez le Bureau, Téléchargements et les dossiers temporaires : l'application affiche un avertissement si vous le faites.

### Étape 3 : premier lancement
1. Ouvrez le dossier, puis double-cliquez sur **Ouvrir Photos de famille**.
2. Si Windows affiche **« Windows a protégé votre ordinateur »**, cliquez sur **Informations complémentaires**, puis sur **Exécuter quand même**.
   Ce message vient du fait que l'application n'est pas signée par un éditeur commercial.
3. L'écran **Bienvenue** affiche le dossier choisi. Laissez la case **Créer un raccourci sur le Bureau** cochée, puis cliquez sur **Ranger mes photos ici**.

Ensuite :
- un raccourci **Photos de famille** apparaît sur le Bureau et dans le dossier. C'est lui qu'on utilise à partir de maintenant ;
- le fichier `Ouvrir Photos de famille.cmd` disparaît, il ne sert plus.

### Si l'antivirus bloque l'application
Certains antivirus (Avast, par exemple) bloquent par prudence les programmes récents ou non signés.
Si c'est le cas, ouvrez l'antivirus et ajoutez le dossier **`Photos de famille\Application`** à ses **exceptions**, puis relancez.

---

## Premier import des photos

> 💡 Conseil : commencez par **quelques centaines de photos** pour vérifier que tout se passe bien avant d'importer toute la collection.

Il y a deux façons d'ajouter des photos :
- **Glisser-déposer** des photos ou des dossiers entiers sur la fenêtre de l'application. Elles sont **copiées**, les originaux ne bougent pas. On peut glisser un disque externe entier : seules les photos et vidéos sont prises.
- **Copier les fichiers** dans le dossier **📥 À classer** avec l'Explorateur : le classement démarre tout seul quand la copie est finie (le bouton **Classer maintenant** de l'onglet Rangement le lance tout de suite).

On peut tout importer, même plusieurs copies de la même collection (export Amazon Photos, copie du PC, copie du disque externe). Les doublons sont reconnus à leur contenu et mis de côté.

Durée indicative : environ **20 minutes pour 20 000 photos** sur un disque interne rapide. Un disque externe peut être plus lent.
On peut fermer l'application en cours de route : le classement reprend proprement à l'ouverture suivante.

---

## Choisir des photos

1. Cliquez sur **Choisir des photos**, sous le titre.
2. Cliquez sur les photos voulues : une coche ✓ apparaît.
   - **Maj + clic** choisit toute une série d'un coup.
   - **Tout choisir**, à côté du nom d'un mois, prend tout le mois.
   - Vous pouvez changer d'année, de mois ou d'album : les choix sont gardés.
   - Dans la grande visionneuse, le bouton **Cocher** (ou la barre d'espace) fonctionne aussi.
3. Dans la barre du bas, choisissez quoi en faire : **Donner une date…**, **Ajouter à un album** ou **Copier pour exporter**. **Fermer** quitte le mode choix.

## Donner une date à plusieurs photos d'un coup

Pratique pour une pile de photos scannées, rangées dans **À vérifier** (onglet Rangement) parce qu'elles n'ont pas de date.

1. Allez dans **Rangement › À vérifier**, puis cliquez sur **Choisir des photos**.
2. Cliquez sur les photos du même moment (Maj + clic pour une série).
3. Cliquez sur **Donner une date…**, puis choisissez le mois et l'année. Le jour est facultatif.
4. Si vous voulez, écrivez un **nouveau nom**, par exemple « Noël chez mamie ». Les fichiers s'appelleront alors
   `1987-12_Noël chez mamie 01.jpg`, `… 02.jpg`, dans l'ordre de l'écran. Sans nouveau nom, ils gardent leur nom, avec la date devant.
5. Cliquez sur **Ranger à cette date** : les photos vont dans le dossier de ce mois-là.

Le bouton existe aussi dans **Toutes les photos**, pour corriger une mauvaise date.
Pour une seule photo déjà datée : ouvrez-la, **Infos**, puis **Changer la date**.

## Supprimer des photos rapidement

1. Cliquez sur **Supprimer des photos**, sous le titre (dans **Toutes les photos** ou **À vérifier**).
2. Cliquez sur les photos à supprimer : elles sont marquées d'une croix ✕ rouge.
3. Cliquez sur **Mettre à la corbeille**, puis confirmez.

Les photos vont dans la **Corbeille** (onglet Rangement). Pour en récupérer une : l'ouvrir, puis **Remettre dans mes photos** ; **Tout remettre en place** les récupère toutes. Seul **Vider la corbeille** supprime pour de bon.

## Albums : regrouper par thème, sans copier

Un album regroupe des photos sous un thème (« Vacances Gaspésie 2026 », « Noël », « Emilie »…) pour les retrouver d'un coup d'œil.
**Rien n'est copié ni déplacé** : les photos restent rangées par année et par mois, l'album ne fait que les regrouper.

- **Créer ou compléter un album** : choisissez des photos, puis **Ajouter à un album…**. Cliquez sur un album existant, ou tapez le nom d'un nouvel album.
- **Créer** : onglet **Albums**, bouton **Créer un album** (étape 1 : cocher les photos ; étape 2 : **Ajouter à un album**).
- **Consulter** : les albums sont dans l'onglet **Albums**.
- **Retirer des photos d'un album** : dans l'album, **Choisir des photos**, puis **Retirer de l'album**. Elles restent dans vos photos.
- **Renommer** ou **Supprimer l'album** : boutons sous le titre de l'album. Supprimer un album ne supprime aucune photo.
- Une même photo peut être dans plusieurs albums.

## Regroupements temporaires : copier pour exporter

Pour donner des photos à l'imprimeur, les mettre sur une clé USB ou faire un livre photo, il faut de vraies copies.
1. Choisissez des photos (ou ouvrez un album), puis **Copier pour exporter…**.
2. Tapez un nom, par exemple « Vacances Gaspésie 2026 », puis choisissez :
   - **Copier dans « Regroupements temporaires »** : un dossier `📤 Regroupements temporaires\Vacances Gaspésie 2026` est créé à côté de vos photos ;
   - **Copier sur un autre disque ou une clé USB…** : choisissez le disque, le dossier « Vacances Gaspésie 2026 » y est créé.

Les photos sont **copiées** : les originales restent à leur place. Pour compléter un regroupement plus tard, cliquez sur son nom : les photos déjà dedans ne sont pas recopiées.

Une fois exportés, les regroupements peuvent être effacés : onglet **Albums › Regroupements temporaires**, bouton **Supprimer les copies**.
Un avertissement le rappelle : les photos sont effacées du regroupement temporaire, mais cela n'efface pas les photos originales.
Par prudence, seuls les fichiers qui sont des copies de vos photos sont effacés ; un fichier ajouté à la main dans le dossier est gardé.

---

## Infos d'une photo : où et quand

Dans la grande visionneuse, la date est affichée en bas, avec le lieu quand la photo en a un (« Près de Québec, Canada »).
Le bouton **Infos** (ou la touche **I**) ouvre le détail : lieu, appareil, réglages, dimensions, taille du fichier, avec **Changer la date** et **Ouvrir le dossier**.
Les boutons **−** et **+** rapetissent (jusqu'à 25 %) ou agrandissent la photo ; **Taille écran** la remet en entier à l'écran.

- Le lieu vient des coordonnées GPS enregistrées par le téléphone ou l'appareil photo. Sans GPS, aucun lieu n'est affiché.
- Le nom de la ville est trouvé **sans Internet**, grâce à une liste de villes incluse dans l'application
  ([GeoNames](https://www.geonames.org), licence CC BY 4.0).
- **Voir sur une carte** ouvre OpenStreetMap dans le navigateur. C'est le seul moment où un lieu quitte l'ordinateur, et seulement si on clique.

## Où sont mes photos ?

```
Photos de famille\
├── 2023\
│   ├── 2023-01 Janvier\
│   │   ├── 2023-01-14_153022.jpg
│   │   └── …
│   └── 2023-02 Février\
├── 2024\ …
├── 📥 À classer\            ← dépôt : tout ce qui est mis ici est rangé automatiquement
├── ⚠️ À vérifier\           ← photos sans date (on peut leur donner une date dans l'application)
├── 🔁 Doublons\             ← copies exactes de photos déjà rangées (à supprimer depuis l'application)
├── 🗑️ Corbeille\            ← photos supprimées, récupérables tant que la corbeille n'est pas vidée
├── 🗂️ Autres fichiers\      ← fichiers qui ne sont pas des photos
├── 📤 Regroupements temporaires\  ← copies de photos choisies, pour les exporter
├── Application\             ← le programme
└── Photos de famille.lnk    ← raccourci
```

Un dossier caché, `.photos-de-famille`, contient l'index (favoris, albums, dates corrigées…), les vignettes et le journal des opérations.
**Ne le supprimez pas.** S'il est abîmé, l'application le répare toute seule au démarrage.

On peut aussi renommer, déplacer ou supprimer des photos avec l'Explorateur : l'application s'en rend compte à l'ouverture suivante.

---

## Mettre à jour l'application
1. Fermez l'application.
2. Extrayez le nouveau `Photos de famille.zip` dans un dossier temporaire.
3. Remplacez le dossier **`Application`** de votre bibliothèque par le nouveau dossier `Application`.

Les photos, les favoris et les réglages sont conservés : ils ne sont pas dans le dossier `Application`.

## Déplacer la bibliothèque sur un autre disque
Fermez l'application et déplacez **tout** le dossier `Photos de famille`, avec le dossier caché `.photos-de-famille` qu'il contient.
Ouvrez ensuite l'application depuis le raccourci du nouveau dossier. Le raccourci du Bureau pointe encore vers l'ancien emplacement : supprimez-le et faites-en un nouveau.

## Désinstaller
Supprimez le dossier **`Application`** et le raccourci du Bureau. Vos photos restent là où elles sont.

---

## Problèmes fréquents

| Situation | Que faire |
|---|---|
| « Windows a protégé votre ordinateur » | **Informations complémentaires** puis **Exécuter quand même**. |
| L'antivirus bloque `Photos de famille.exe` | Ajouter le dossier `Application` aux exceptions de l'antivirus. |
| « Impossible d'ouvrir la bibliothèque » au démarrage | Mettre le dossier sur un disque où l'on peut écrire (pas un CD, pas un dossier protégé). |
| Une vidéo ne se lit pas | Cliquer sur **Ouvrir avec le lecteur de Windows** dans la visionneuse. |
| Une photo n'a pas la bonne date | L'ouvrir, **Infos**, puis **Changer la date** : elle est déplacée dans le bon mois. |
| Une photo supprimée par erreur | Onglet **Rangement › Corbeille**, ouvrir la photo, **Remettre dans mes photos**. |

---

## Pour les développeurs

### Prérequis
- **Node.js 22.13 ou plus récent** (le moteur utilise `node:sqlite`) et **npm**.
- Windows. ExifTool est fourni par le paquet `exiftool-vendored`.

### Commandes
```bash
npm install          # dépendances
npm start            # lance l'app en développement (bibliothèque : ./test-library, ou la variable FP_LIBRARY)
npm test             # tests du moteur
npm run simulation   # simulation « vraie vie » : ~3 000 fichiers, doublons, coupure en plein classement
npm run classer      # classe « À classer » en ligne de commande, sans interface
npm run dist         # fabrique dist/Photos de famille.zip
```

### Fabriquer le fichier .zip
```bash
npm install
npm run dist
```
Le fichier prêt à donner est **`dist/Photos de famille.zip`**. Il n'est pas dans le dépôt Git : on le transmet par clé USB, disque externe, etc.

### Organisation du code
| Dossier | Contenu |
|---|---|
| `src/main.js` | Processus principal Electron : fenêtre, emplacement de la bibliothèque, communication avec l'interface |
| `src/engine/` | Moteur : classement, dates, doublons, synchronisation avec le disque, corbeille, import, index SQLite |
| `src/ui/` | Interface (HTML/CSS/JS) : styles « sobre » et « tricot » ; guide intégré (`guide.js`) ; icônes [Lucide](https://lucide.dev) (licence ISC), copiées par `npm run icons` |
| `src/media-server.js` | Vignettes et aperçus (protocole `fp://`) |
| `scripts/` | Fabrication du .zip, de l'icône, classement en ligne de commande, simulation |
| `test/` | Tests automatiques |

### Branches
- `develop` : le travail en cours.
- `main` : versions jugées stables, fusionnées depuis `develop`.
