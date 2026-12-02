# PersoNotes

Remplaçant perso de Google Keep : notes texte, listes à cocher, images, couleurs, libellés, épingles, archives, corbeille, recherche, thème sombre. Fonctionne hors ligne, s'installe comme une appli sur Android et sur PC, importe tes notes Keep et se synchronise entre téléphone et PC via **kDrive** (ou un dépôt GitHub privé).

## Comment ça marche

```
 Pixel (PersoNotes)  ─┐                      ┌─ PC (PersoNotes dans Chrome/Edge)
                      ├── WebDAV ── kDrive ──┤
                      │        Perso/PersoNotes
                      │                      └─ appli kDrive de bureau ──> D:\SkyDrive\Perso\PersoNotes
```

- L'appli est un site statique (HTML/CSS/JS). Pas de serveur, pas de base de données distante.
- Chaque appareil garde ses notes dans le navigateur (IndexedDB), ce qui permet de travailler hors ligne.
- La synchro dépose un fichier Markdown par note dans `Perso/PersoNotes/notes` sur ton kDrive, et les images dans `attachments`. Ton appli kDrive de bureau les redescend dans `D:\SkyDrive\Perso\PersoNotes`, puis MEGA et SFTP suivent comme d'habitude.
- Quand ça synchronise : à l'ouverture de l'appli, quand tu y reviens, quelques secondes après chaque modification, et quand tu la quittes. Le bouton ⟳ force une synchro.

## Confidentialité

- **GitHub Pages n'héberge que le code** de l'appli. Tes notes ne passent jamais par GitHub : elles vont directement de ton navigateur à ton kDrive, chez Infomaniak, en Suisse.
- L'appli ne fait aucun autre appel réseau : pas de polices Google, pas de statistiques. JSZip est inclus dans `vendor/`.
- Le mot de passe d'application kDrive est stocké dans le navigateur de chaque appareil. Utilise un **mot de passe d'application dédié** (jamais ton mot de passe principal) : tu peux le révoquer à tout moment dans ton compte Infomaniak sans rien casser d'autre.
- Le dépôt GitHub est public parce que GitHub Pages l'exige sur un compte gratuit. Il ne contient que du code. N'y mets jamais un export `.json` de tes notes.

## Installation

### 1. Préparer kDrive (une fois)
1. **Identifiant kDrive** : ouvre kDrive dans un navigateur. L'adresse ressemble à `.../kdrive/app/drive/123456/...` : le nombre après `/drive/` est ton identifiant.
2. **Mot de passe d'application** : crée-le dans le Manager Infomaniak en suivant le guide officiel https://faq.infomaniak.com/2855 (nomme-le "PersoNotes"). Copie-le tout de suite : il n'est plus affiché une fois la fenêtre fermée.
3. Vérifie le chemin dans kDrive web : si `D:\SkyDrive\Perso` correspond au dossier `Perso` à la racine de kDrive, le chemin à donner à l'appli est `Perso/PersoNotes`. L'appli crée le dossier `PersoNotes` elle-même.

### 2. Sur le Pixel
1. Ouvre `https://gepamal.github.io/PersoNotes/` dans Chrome.
2. Menu ⋮ > **Ajouter à l'écran d'accueil** > Installer.
3. ⚙️ Réglages > Synchro téléphone ↔ PC > **kDrive** : identifiant, e-mail Infomaniak, mot de passe d'application, dossier `Perso/PersoNotes` > Connecter.

Bonus : PersoNotes apparaît dans le menu **Partager** d'Android. Partager un lien ou un texte depuis n'importe quelle appli crée une note.

### 3. Importer tes notes Keep (sur un seul appareil)
1. Sur **takeout.google.com** : "Tout désélectionner", coche seulement **Keep**, exporte en `.zip`.
2. Dans PersoNotes : ⚙️ > **Choisir le .zip** (inutile de le décompresser). La synchro les envoie ensuite sur kDrive, et l'autre appareil les récupère.

Repris : titre, texte, listes cochées ou non, couleur, épingle, archive, corbeille, libellés, images, liens, dates. Tu peux relancer l'import sans créer de doublons. Non repris, parce que Keep ne les exporte pas sous une forme exploitable : rappels, dessins, audio, collaborateurs.

### 4. Sur le PC
Ouvre la même adresse dans Chrome ou Edge, clique sur l'icône "Installer" de la barre d'adresse, puis connecte kDrive comme sur le téléphone. **Ne branche pas en plus le dossier `D:\...`** : l'appli kDrive de bureau s'en charge déjà.

## Bon à savoir

- **Modifier un .md à la main** dans `D:\SkyDrive\Perso\PersoNotes\notes` fonctionne : la modif remonte à la synchro suivante. Un `.md` ajouté à la main devient une note. Ne touche pas à la ligne `id:` en tête de fichier.
- **Conflits** : si une même note a été modifiée sur les deux appareils entre deux synchros, la version la plus récente gagne et l'autre est conservée en copie "(conflit)". Rien n'est perdu.
- **Garde-fou** : si plus de la moitié des notes disparaissent d'un coup du dossier kDrive, l'appli demande confirmation avant de supprimer quoi que ce soit.
- **Corbeille** : vidée automatiquement après 30 jours.
- **Sauvegarde ponctuelle** : ⚙️ > Exporter (.json) produit un fichier unique avec tout le contenu.
- Pas de rappels/notifications, pas de partage, texte brut (les liens sont cliquables).

## Alternatives de synchro (déjà dans l'appli)
- **GitHub privé** : un dépôt privé + un jeton "fine-grained" limité à ce dépôt (Contents : Read and write).
- **Dossier local** (PC, Chrome/Edge) : pour un dossier qui n'est pas déjà synchronisé par kDrive.

## Mettre à jour l'appli
Remplace les fichiers dans le dépôt. Chaque appareil récupère la nouvelle version au lancement suivant (relance l'appli deux fois si besoin).

## Raccourcis (PC)
`c` nouvelle note, `l` nouvelle liste, `/` rechercher, `Échap` fermer, `Ctrl+S` synchroniser, `Ctrl+V` colle une image dans la note ouverte. Dans une liste : `Entrée` ajoute un élément, `Retour arrière` sur un élément vide le supprime, la poignée ⠿ réordonne.
