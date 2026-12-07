# Contribuer au catalogue

## Vitamin D en bref

Vitamin D est un espace de partage, par des indépendants, de solutions gratuites et open source : applis, outils, jeux, livres, ressources pour apprendre, expérimentations. Ni association, ni startup, ni argent : le catalogue ne référence que ce qui est déjà libre, et chacun reste maître de son projet. L'échelle est humaine, la sélection relue à la main, en français, et tous les formats y ont leur place.

Kevin Delfour en est le premier contributeur ; n'importe qui peut proposer une solution développée de son côté.

## Les règles du catalogue

- **Code** (applis, outils, jeux, expérimentations) : licence approuvée par l'OSI, lue sur le dépôt (identifiant SPDX), vérifiée automatiquement.
- **Œuvres** (livres, contenus pédagogiques non logiciels, graphismes) : CC0, CC BY ou CC BY-SA. Les clauses NC (pas d'usage commercial) et ND (pas de modification) sont refusées.
- **Gratuit** : utilisable en entier sans payer. Un lien « soutenir l'auteur » (dons) est permis ; aucune fonction derrière un paiement.
- **Code source public** et accessible, sur n'importe quelle forge (GitHub, GitLab, Codeberg, forge personnelle). Pour une œuvre (livre, contenu pédagogique), le dépôt de code est facultatif : la licence est déclarée et vérifiée par Kevin sur la page de l'œuvre.
- **Exception : les applis Android que Vitamin D distribue elle-même.** Leur code peut rester privé. Leur fiche nomme l'appli dans `get` au lieu de donner `code`, et leur licence est déclarée sans dépôt public pour la confirmer : elle reste « à juger », et le site l'affiche « code non public ». Seul Kevin ajoute ou change le champ `get`, ou retire `code` d'une fiche.
- **Seul l'auteur ou un mainteneur propose et modifie la fiche d'une solution.** Un tiers ne propose pas le projet d'un autre.
- Kevin décide en dernier ressort, et motive un refus.

Licences acceptées, précisément :

- pour du code (`nature: logiciel`) : toute licence de la [liste de l'OSI](https://opensource.org/licenses), écrite en identifiant ou en expression SPDX (`MIT`, `GPL-3.0-or-later`, `MIT OR Apache-2.0`…) ;
- pour une œuvre (`nature: oeuvre`) : `CC0-1.0`, `CC-BY-4.0`, `CC-BY-SA-4.0`, `CC-BY-3.0` ou `CC-BY-SA-3.0`.

## Deux façons de proposer

1. **Une pull request sur ce dépôt.** Forker le dépôt, ajouter sa fiche contributeur (la première fois), la fiche de la solution et ses médias, puis ouvrir la PR **depuis le compte qui est propriétaire ou mainteneur du dépôt de code** de la solution : c'est ce compte que la CI compare au dépôt.
2. **Sans compte GitHub :** écrire depuis [vitamin-d.cc/ecrire](https://vitamin-d.cc/ecrire/), en donnant l'adresse du dépôt de la solution ou de la page de l'œuvre. La proposition suit les mêmes règles et la même relecture ; la PR est ouverte au nom de Vitamin D, en citant le proposant.

Une PR ne touche que `solutions/`, `contributeurs/` et `medias/`. Le reste (scripts, schémas, CI) est l'outillage du catalogue : l'outillage du dépôt ne se modifie pas par une proposition, ouvrir une issue pour en discuter. La CI refuse toute autre modification avec ce message ; seules les PR de Kevin en sont exemptées.

## La forme d'une fiche

### Fiche contributeur : `contributeurs/<id>.yml`

```yaml
id: camille
nom: Camille Exemple
presentation: Développe des petits outils libres pour le terminal.
forge: github
identifiant: camille
liens:
  site: https://camille.example.org
  forge: https://github.com/camille
```

- `id` : minuscules, chiffres et tirets, égal au nom du fichier.
- `forge` (`github`, `gitlab`, `codeberg` ou `autre`) et `identifiant` : le compte sur la forge. C'est lui qui prouve l'identité. Une PR vient toujours d'un compte GitHub : un contributeur dont la fiche dit `forge: gitlab` ou `codeberg` sera donc vérifié à la main (« à juger »).
- `presentation` (140 caractères au plus) et `liens` sont facultatifs. Les liens sont en `https`.
- **Aucune adresse e-mail** : le dépôt est public et son historique est permanent.

### Fiche solution : `solutions/<id>.yml`

```yaml
id: carnet
nom: Carnet
phrase: Un carnet de notes chiffré, hors ligne, sans compte.
description: |
  Carnet garde des notes **en Markdown** sur l'appareil, chiffrées.

  - Recherche plein texte.
  - Export en fichiers ordinaires.
categorie: applis
nature: logiciel
auteurs:
  - camille
licence: GPL-3.0-or-later
code: https://github.com/camille/carnet
liens:
  telechargement: https://github.com/camille/carnet/releases/latest
  site: https://carnet.example.org
  fdroid: https://f-droid.org/packages/org.example.carnet/
  dons: https://liberapay.com/camille
plateformes:
  - android
  - linux
captures:
  - accueil.webp
  - note.webp
icone: icone.png
bon_a_savoir:
  - sans-compte
  - sans-pub
  - hors-ligne
version: "1.2.0"
ajoutee_le: 2026-12-06
```

| Champ | Obligatoire | Contenu |
|---|---|---|
| `id` | oui | minuscules, chiffres et tirets (2 à 40 caractères), égal au nom du fichier |
| `nom` | oui | 40 caractères au plus |
| `phrase` | oui | une ligne, 120 caractères au plus |
| `description` | oui | Markdown court, 2 000 caractères au plus |
| `categorie` | oui | `applis`, `outils`, `jeux`, `livres`, `pedagogie` ou `experimentations` |
| `nature` | oui | `logiciel` ou `oeuvre` |
| `auteurs` | oui | ids de fiches contributeurs existantes |
| `licence` | oui | identifiant ou expression SPDX |
| `code` | pour un logiciel, sauf une appli de get | adresse `https` du dépôt de code |
| `plateformes` | pour un logiciel | parmi `android`, `ios`, `linux`, `macos`, `windows`, `web`, `terminal`, `ci` (intégration continue : une action GitHub, par exemple) |
| `formats` | pour une œuvre | parmi `pdf`, `epub`, `html`, `video`, `audio`, `papier` |
| `liens` | non | `telechargement`, `site`, `page`, `fdroid`, `play`, `dons`, tous en `https` |
| `captures` | non | 5 images au plus, dans `medias/<id>/` |
| `icone` | non | une image dans `medias/<id>/` |
| `bon_a_savoir` | non | parmi `sans-compte`, `sans-pub`, `hors-ligne`, `sans-traceur`, `accessible` |
| `version` | non | la version actuelle, entre guillemets |
| `get` | non | l'identifiant d'une appli que Vitamin D distribue ; réservé à Kevin, il remplace `code` quand le dépôt est privé |
| `ajoutee_le` | oui | date d'ajout, `AAAA-MM-JJ` |

Une œuvre remplace `plateformes` par `formats` ; son `code` est facultatif.

**Médias.** Formats `png`, `jpg`, `jpeg` ou `webp` ; 500 Ko au plus par capture, 100 Ko au plus pour l'icône ; rangés dans `medias/<id de la fiche>/`, jamais en lien symbolique.

## Ce que vérifie la CI

À chaque PR, le workflow « Vérifier une proposition » relit la proposition avec les scripts de la branche principale (jamais ceux de la PR), puis publie son rapport en commentaire de la PR. Il vérifie :

- **le périmètre** : seuls `solutions/`, `contributeurs/` et `medias/` sont modifiés, sans lien symbolique (« l'outillage du dépôt ne se modifie pas par une proposition : ouvrir une issue ») ;
- **la forme** : YAML lisible, conforme au schéma, `id` égal au nom du fichier, auteurs qui ont leur fiche, médias présents et sous les plafonds ;
- **la licence** : jugée selon les règles ci-dessus, puis lue sur le dépôt de code (GitHub, GitLab et Codeberg ; ailleurs, elle est « à juger »). Quand GitHub ne sait pas nommer la licence du dépôt (une double licence `MIT OR Apache-2.0`, par exemple), chaque licence de l'expression doit avoir son fichier à la racine du dépôt (`LICENSE-MIT`, `LICENSE-APACHE`, `COPYING`…), et ce fichier doit contenir le texte de la licence ; sinon elle est « à juger » ;
- **l'identité** : l'auteur de la PR figure parmi les `auteurs` de la fiche et maintient le dépôt de code (il en est propriétaire, membre public de l'organisation propriétaire, ou il y a au moins un commit). Les autres auteurs listés n'ont rien confirmé : la fiche est « à juger » (co-auteur non confirmé). Une fiche existante ne se modifie ou ne se retire que par l'un de ses auteurs, ou par Kevin ; un auteur qu'elle ajoute est un co-auteur non confirmé, un auteur qu'elle retire (autre que l'auteur de la PR) est « à juger » ; si son adresse `code` change, l'auteur de la PR doit maintenir le nouveau dépôt. Une nouvelle fiche contributeur s'ouvre depuis le compte qu'elle déclare ; elle ne se modifie ensuite que par son titulaire ou par Kevin ;
- **le champ `get`** : seul Kevin l'ajoute ou le change, ou retire `code` d'une fiche ; d'un autre compte, c'est refusé ;
- **les liens** : en `https`, vers une adresse publique, et joignables.

Chaque constat a l'un de trois statuts :

- **conforme** : rien à faire ;
- **refusé** : une règle n'est pas respectée (par exemple une licence NC, un champ manquant, une capture trop lourde). La CI est rouge et la PR ne peut pas être fusionnée : corriger, puis pousser un nouveau commit, le rapport se met à jour ;
- **à juger** : la vérification automatique n'a pas pu conclure (forge sans API, œuvre sans dépôt, appli de get au code privé, lien qui ne répond pas, forge injoignable). La CI reste verte ; Kevin vérifie à la main pendant la relecture. Sur la licence, « à juger » signifie une vérification humaine, pas un refus.

La licence est relue à chaque construction du catalogue, chaque nuit : le badge « licence vérifiée » du site dit l'état au dernier relevé.

## Qui relit, et quand

Kevin relit chaque proposition à la main avant de la publier, sur son temps libre : aucun délai n'est garanti. Les workflows d'une première PR d'un nouveau contributeur attendent son approbation avant de tourner.

Une PR est fusionnée en squash, une fois la CI verte, la relecture faite et la branche à jour avec `main`. Un refus est motivé dans la PR.

## Licence des fiches

En proposant une fiche, son auteur accepte sa publication sous [CC0-1.0](LICENSE-donnees) (domaine public), comme tout le contenu de `solutions/`, `contributeurs/` et `medias/` : le site, le store et quiconque peuvent les republier. Cela ne change rien à la licence de la solution elle-même. Le code de ce dépôt est sous licence [MIT](LICENSE).
