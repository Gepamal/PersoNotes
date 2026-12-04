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
- La synchro écrit un fichier chiffré par note dans le dépôt **privé** `PersoNotes-data` (`notes/`, images dans `attachments/`).
- Elle se déclenche toute seule : à l'ouverture, au retour dans l'appli, quelques secondes après chaque modif, et à la fermeture. Le bouton ⟳ la force.

## Confidentialité et chiffrement

Tes notes sont **chiffrées sur ton téléphone ou ton PC avant d'être envoyées**. GitHub ne reçoit que des fichiers illisibles.

- **Phrase de passe** : tu la choisis à la première connexion, puis tu la tapes une fois sur chaque appareil. Elle ne quitte jamais l'appareil.
- **Clé** : dérivée de la phrase par PBKDF2-SHA256 (600 000 itérations, sel aléatoire). Elle est rangée dans le navigateur sous une forme non exportable.
- **Chiffrement** : AES-256-GCM, avec le moteur cryptographique intégré au navigateur (WebCrypto). Le texte, les images, les libellés et la liste des suppressions sont chiffrés. Les noms de fichiers sont anonymisés (`notes/n1ub9hiksa97.pne`), donc aucun titre n'apparaît.
- **Intégrité** : un fichier modifié par un tiers est détecté, et la synchro s'arrête au lieu d'afficher une note falsifiée.
- **Changer de phrase** : ⚙️ > Changer la phrase de passe. Tout est rechiffré, puis tu te reconnectes sur les autres appareils avec la nouvelle phrase.

**Ce qu'il faut savoir :**
- **Phrase perdue = copie GitHub irrécupérable.** Tes notes restent sur tes appareils et dans la copie dossier, mais range la phrase dans un gestionnaire de mots de passe.
- **Une phrase faible se casse** : quelqu'un qui récupère le dépôt peut tester des phrases sans limite. Choisis 5 ou 6 mots au hasard (l'appli affiche la solidité).
- **Sur tes appareils, les notes sont en clair** : un téléphone déverrouillé volé ou un logiciel espion peut les lire.
- **Le code de l'appli est servi par ce dépôt** : active la double authentification sur ton compte GitHub, pour que personne ne puisse le modifier à ta place.
- **Métadonnées visibles** : nombre de notes, tailles, heures de synchro. Le contenu, non.
- **Copie dossier sur PC** : elle est chiffrée par défaut (case "Chiffrer aussi cette copie"). Décoche-la si tu préfères des `.md` lisibles, mais ils partiront alors en clair vers kDrive, MEGA et ton SFTP. Une copie chiffrée ne se modifie pas à la main.
- Ce dépôt-ci est public (GitHub Pages l'exige sur un compte gratuit) mais ne contient que du code. N'y mets jamais un export `.json` de tes notes : l'export, lui, est **en clair**.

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
3. ⚙️ > Synchro téléphone ↔ PC > onglet **GitHub privé** : dépôt `Gepamal/PersoNotes-data`, colle le jeton, tape ta phrase de passe (deux fois sur le premier appareil) > Connecter.

Bonus : PersoNotes apparaît dans le menu **Partager** d'Android. Partager un lien ou un texte depuis une autre appli crée une note.

### 4. Importer tes notes Keep (sur un seul appareil)
takeout.google.com > "Tout désélectionner" > coche seulement **Keep** > export `.zip`. Puis dans PersoNotes : ⚙️ > **Choisir le .zip**.

Repris : titre, texte, listes, couleur, épingle, archive, corbeille, libellés, images, liens, dates. L'import peut être relancé sans créer de doublons. Non repris, parce que Keep ne les exporte pas : rappels, dessins, audio, collaborateurs.

### 5. Sur le PC
1. Ouvre l'appli dans **Chrome ou Edge** (Brave désactive l'accès aux dossiers, nécessaire à l'étape 3), puis l'icône "Installer" de la barre d'adresse.
2. Connecte GitHub privé avec un jeton créé pour le PC et ta phrase de passe.
3. Optionnel : ⚙️ > Copie dans un dossier > Choisir le dossier > `D:\SkyDrive\Perso\1-Apps\PersoNotes`. L'appli y recopie tes notes (chiffrées par défaut, voir plus haut), et kDrive/MEGA/SFTP s'occupent du reste. Le dossier est mis à jour chaque fois que l'appli tourne sur le PC. Le dossier contient encore une vieille copie du code de l'appli : tu peux la supprimer, elle ne sert pas.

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
