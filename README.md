# PersoNotes

Remplaçant perso de Google Keep : notes texte, listes à cocher, images, couleurs, libellés, épingles, archives, corbeille, recherche, thème sombre. Fonctionne hors ligne, s'installe comme une appli sur Android et sur PC, importe tes notes Keep et se synchronise entre téléphone et PC via un **dépôt GitHub privé**.

Appli : https://gepamal.github.io/PersoNotes/

## Comment ça marche

```
 Pixel (PersoNotes) ──┐                                ┌── PC (PersoNotes dans Chrome/Edge)
                      ├── dépôt GitHub privé ──────────┤
                      │   Gepamal/PersoNotes-data      └── option "Copie dans un dossier"
                                                             └─> D:\SkyDrive\Perso\1-Apps\PersoNotes
                                                                  (puis kDrive, MEGA, SFTP comme d'habitude)
```

- L'appli est un site statique (ce dépôt-ci, public). Pas de serveur, pas de base de données.
- Chaque appareil garde ses notes dans le navigateur (IndexedDB) : tout marche hors ligne.
- La synchro écrit un fichier Markdown par note dans le dépôt **privé** `PersoNotes-data` (`notes/`, images dans `attachments/`).
- Elle se déclenche toute seule : à l'ouverture, au retour dans l'appli, quelques secondes après chaque modif, et à la fermeture. Le bouton ⟳ la force.

## Confidentialité

- Ce dépôt-ci est public parce que GitHub Pages l'exige sur un compte gratuit, mais il ne contient **que le code**. N'y mets jamais un export `.json` de tes notes.
- Tes notes sont dans `PersoNotes-data`, qui doit rester **privé**. L'appli te prévient si tu le connectes alors qu'il est public.
- Le jeton est stocké dans le navigateur de chaque appareil et n'ouvre **que** ce dépôt. Crée un jeton par appareil : tu pourras en révoquer un (perte du téléphone) sans toucher à l'autre.
- Un dépôt privé reste hébergé par GitHub (Microsoft, États-Unis) et n'est pas chiffré de bout en bout. N'y mets pas de données vraiment sensibles.

## Installation

### 1. Créer le dépôt de données (une fois, sur PC)
github.com/new > nom **`PersoNotes-data`** > **Private** > Create repository. Ne coche rien d'autre : l'appli initialise le dépôt toute seule.

### 2. Créer un jeton (une fois par appareil)
Fais-le **directement sur l'appareil concerné** (le navigateur du téléphone pour le téléphone) : ça évite d'avoir à recopier une longue chaîne d'un appareil à l'autre.

1. Ouvre https://github.com/settings/personal-access-tokens/new
2. Token name : `PersoNotes Pixel` (ou `PersoNotes PC`). Expiration : la durée la plus longue proposée. À l'expiration, l'appli affichera "jeton refusé" : il suffira d'en recréer un.
3. Repository access : **Only select repositories** > `PersoNotes-data`.
4. Permissions > Repository permissions > **Contents : Read and write**. Laisse tout le reste tel quel.
5. Generate token, puis copie le jeton (`github_pat_…`) : il ne sera plus affiché.

### 3. Sur le Pixel
1. Ouvre https://gepamal.github.io/PersoNotes/ dans **un seul** navigateur (Chrome conseillé) : chaque navigateur garde ses propres notes.
2. Menu ⋮ > **Ajouter à l'écran d'accueil** > Installer.
3. ⚙️ > Synchro téléphone ↔ PC > onglet **GitHub privé** : dépôt `Gepamal/PersoNotes-data`, colle le jeton > Connecter.

Bonus : PersoNotes apparaît dans le menu **Partager** d'Android. Partager un lien ou un texte depuis une autre appli crée une note.

### 4. Importer tes notes Keep (sur un seul appareil)
takeout.google.com > "Tout désélectionner" > coche seulement **Keep** > export `.zip`. Puis dans PersoNotes : ⚙️ > **Choisir le .zip**.

Repris : titre, texte, listes, couleur, épingle, archive, corbeille, libellés, images, liens, dates. L'import peut être relancé sans créer de doublons. Non repris, parce que Keep ne les exporte pas : rappels, dessins, audio, collaborateurs.

### 5. Sur le PC
1. Ouvre l'appli dans **Chrome ou Edge** (Brave désactive l'accès aux dossiers, nécessaire à l'étape 3), puis l'icône "Installer" de la barre d'adresse.
2. Connecte GitHub privé avec un jeton créé pour le PC.
3. Optionnel : ⚙️ > Copie dans un dossier > Choisir le dossier > `D:\SkyDrive\Perso\1-Apps\PersoNotes`. L'appli y recopie un `.md` par note, et kDrive/MEGA/SFTP s'occupent du reste. Le dossier est mis à jour chaque fois que l'appli tourne sur le PC.

## Bon à savoir
- **Conflits** : si une note a été modifiée sur les deux appareils entre deux synchros, la plus récente gagne et l'autre est conservée en copie "(conflit)".
- **Garde-fou** : si plus de la moitié des notes disparaissent d'un coup, l'appli demande confirmation avant de supprimer quoi que ce soit.
- **Corbeille** vidée automatiquement après 30 jours. **Sauvegarde ponctuelle** : ⚙️ > Exporter (.json).
- Pas de rappels/notifications ni de partage, texte brut (les liens sont cliquables).
- **Mises à jour** : rouvrir l'appli suffit. La version est indiquée en bas des Réglages.

## Autres modes de synchro (déjà dans l'appli)
- **kDrive (WebDAV)** : nécessite une offre kDrive qui inclut WebDAV. Ce n'est pas le cas de my kSuite / my kSuite+ ni de kSuite Free / Standard.
- **Dossier seul** (PC, Chrome/Edge) : sans relais en ligne, donc sans téléphone.

## Raccourcis (PC)
`c` nouvelle note, `l` nouvelle liste, `/` rechercher, `Échap` fermer, `Ctrl+S` synchroniser, `Ctrl+V` colle une image dans la note ouverte. Dans une liste : `Entrée` ajoute un élément, `Retour arrière` sur un élément vide le supprime, la poignée ⠿ réordonne.
