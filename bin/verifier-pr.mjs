#!/usr/bin/env node
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fetch } from 'undici';
import { chargerDepot } from '../src/charger.mjs';
import { constat } from '../src/constat.mjs';
import { clientForge } from '../src/forges.mjs';
import { rendreRapport } from '../src/rapport.mjs';
import { validerDepot } from '../src/valider.mjs';
import { estKevin, fermerReseau, verifierContributeur, verifierRetrait, verifierSolution } from '../src/verifier.mjs';

const PERIMETRE = ['solutions/', 'contributeurs/', 'medias/'];
const USAGE =
  'Usage : node bin/verifier-pr.mjs --base <racine de la base> --pr <racine de la PR> --fichiers <liste.txt> --auteur <login> --sortie <rapport.md>';

const refusPerimetre = (fichier, message) => constat(fichier, 'perimetre', 'refuse', message);
const REFUS_OUTILLAGE = 'L’outillage du dépôt ne se modifie pas par une proposition : ouvrir une issue.';

/**
 * Texte non fiable (noms de fichiers, messages) écrit dans le journal du workflow : %, \r et \n
 * sont échappés comme le fait GitHub, de sorte qu'aucune ligne n'en commence une commande « :: ».
 */
export function neutraliser(texte) {
  return String(texte).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/** Chemin relatif tel que git l'écrit : ni absolu, ni segment vide, « . » ou « .. », ni caractère de contrôle. */
function nomValide(fichier) {
  return !/[\u0000-\u001f\u007f]/.test(fichier) && fichier.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
}

async function existe(racine, relatif) {
  try {
    await lstat(path.join(racine, relatif));
    return true;
  } catch {
    return false;
  }
}

/** Vrai si le chemin, ou l'un des dossiers qui y mènent, est un lien symbolique dans l'arborescence de la PR. */
async function passeParUnLien(racine, relatif) {
  const segments = relatif.split('/');
  for (let i = 1; i <= segments.length; i++) {
    let stat;
    try {
      stat = await lstat(path.join(racine, ...segments.slice(0, i)));
    } catch {
      return false;
    }
    if (stat.isSymbolicLink()) return true;
  }
  return false;
}

/**
 * Outils réels : forges avec le jeton du workflow (lecture seule), liens vérifiés.
 * Pas de `fetch` pour les liens : src/verifier.mjs prend alors le fetch d'undici avec son
 * Agent à connect.lookup filtrant (adresses épinglées).
 */
function outilsReseau() {
  return {
    verifierLiens: true,
    forge: (url) => clientForge(url, { fetch, jetons: { github: process.env.GITHUB_TOKEN } }),
  };
}

/**
 * Périmètre et liens symboliques ; `sur` vaut faux si l'arborescence de la PR ne doit pas être lue.
 * Une PR de Kevin peut modifier l'outillage (l'auteur d'une PR est authentifié par GitHub).
 */
async function controlerFichiers(pr, fichiers, auteurPr) {
  const constats = [];
  let sur = true;
  for (const fichier of fichiers) {
    if (!nomValide(fichier)) {
      constats.push(refusPerimetre(fichier, 'Nom de fichier invalide.'));
      continue;
    }
    if (!PERIMETRE.some((p) => fichier.startsWith(p))) {
      constats.push(
        auteurPr && estKevin(auteurPr)
          ? constat(fichier, 'perimetre', 'ok', 'Outillage modifié par Kevin.')
          : refusPerimetre(fichier, REFUS_OUTILLAGE),
      );
    }
    if (await passeParUnLien(pr, fichier)) {
      sur = false;
      constats.push(refusPerimetre(fichier, 'Un lien symbolique est interdit dans une proposition.'));
    }
  }
  return { constats, sur };
}

/** Répartit les fichiers touchés : fiches solutions à vérifier, fiches contributeurs, médias orphelins. */
async function repartir(pr, fichiers) {
  const solutions = new Set();
  const contributeurs = new Set();
  const constats = [];
  for (const fichier of fichiers.filter(nomValide)) {
    let m;
    if ((m = /^solutions\/([^/]+)\.yml$/.exec(fichier))) solutions.add(m[1]);
    else if ((m = /^contributeurs\/([^/]+)\.yml$/.exec(fichier))) contributeurs.add(m[1]);
    else if ((m = /^medias\/([^/]+)\/./.exec(fichier))) {
      if (!(await existe(pr, `solutions/${m[1]}.yml`)) && (await existe(pr, fichier))) {
        constats.push(constat(fichier, 'medias', 'refuse', `Média sans fiche : solutions/${m[1]}.yml est absent.`));
      } else solutions.add(m[1]);
    } else if (fichier.startsWith('medias/') && (await existe(pr, fichier))) {
      constats.push(constat(fichier, 'medias', 'refuse', 'Un média se range dans medias/<id de la fiche>/.'));
    }
  }
  return { solutions, contributeurs, constats };
}

/**
 * Vérifie une PR. Les fiches d'avant et les contributeurs d'avant viennent de la base ;
 * la validation structurelle porte sur tout le dépôt de la PR.
 */
export async function verifierPr({ base, pr, fichiers, auteurPr, outils = outilsReseau() }) {
  const controle = await controlerFichiers(pr, fichiers, auteurPr);
  if (!controle.sur) return controle.constats;

  const [depotBase, depotPr] = await Promise.all([chargerDepot(base), chargerDepot(pr)]);
  const touches = await repartir(pr, fichiers);
  const constats = [...controle.constats, ...touches.constats, ...depotPr.constats, ...(await validerDepot(depotPr, pr))];
  const contexte = { ...outils, contributeurs: depotPr.contributeurs, contributeursAvant: depotBase.contributeurs, auteurPr };

  const parSolution = await Promise.all(
    [...touches.solutions].sort().map(async (id) => {
      const avant = depotBase.solutions.get(id);
      const apres = depotPr.solutions.get(id);
      if (apres) return verifierSolution(apres, { ...contexte, avant });
      // Fichier présent mais invalide : déjà refusé au chargement, ce n'est pas un retrait.
      if (avant && !(await existe(pr, `solutions/${id}.yml`))) return verifierRetrait(avant, contexte);
      return [];
    }),
  );
  constats.push(...parSolution.flat());

  for (const id of [...touches.contributeurs].sort()) {
    const apres = depotPr.contributeurs.get(id);
    if (!apres && (await existe(pr, `contributeurs/${id}.yml`))) continue;
    constats.push(...verifierContributeur(depotBase.contributeurs.get(id), apres, contexte));
  }
  return constats;
}

/** Liste de `git diff --name-only`, séparée par des octets nuls (-z) ou des retours à la ligne. */
export function lireListe(texte) {
  return texte.split(texte.includes('\0') ? '\0' : '\n').filter(Boolean);
}

function lireArguments(argv) {
  const noms = ['base', 'pr', 'fichiers', 'auteur', 'sortie'];
  try {
    const { values } = parseArgs({ args: argv, options: Object.fromEntries(noms.map((n) => [n, { type: 'string' }])) });
    return noms.every((n) => values[n]) ? values : null;
  } catch {
    return null;
  }
}

async function main(argv) {
  const args = lireArguments(argv);
  if (!args) {
    console.error(USAGE);
    return 2;
  }
  const fichiers = lireListe(await readFile(args.fichiers, 'utf8'));
  const constats = await verifierPr({ base: args.base, pr: args.pr, fichiers, auteurPr: { forge: 'github', login: args.auteur } });
  await mkdir(path.dirname(path.resolve(args.sortie)), { recursive: true });
  await writeFile(args.sortie, rendreRapport(constats));
  const refus = constats.filter((c) => c.statut === 'refuse');
  for (const c of refus) console.error(`Refus : ${neutraliser(c.fichier)} [${c.regle}] : ${neutraliser(c.message)}`);
  return refus.length > 0 ? 1 : 0;
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } finally {
    await fermerReseau();
  }
}
