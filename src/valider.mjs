import { lstat } from 'node:fs/promises';
import path from 'node:path';
import { constat } from './constat.mjs';

const EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp'];
const TAILLE_MAX_CAPTURE = 500 * 1024;
const TAILLE_MAX_ICONE = 100 * 1024;

async function verifierMedia(racine, solution, nom, taille, type) {
  const fichier = `solutions/${solution.id}.yml`;
  const refus = (message) => constat(fichier, 'medias', 'refuse', message);

  if (path.isAbsolute(nom) || nom.startsWith('/') || nom.startsWith('\\')) {
    return refus(`${type} « ${nom} » : le chemin absolu est interdit.`);
  }
  const base = path.resolve(racine, 'medias', solution.id);
  const chemin = path.resolve(base, nom);
  if (!chemin.startsWith(base + path.sep)) {
    return refus(`${type} « ${nom} » : le chemin sort du dossier medias/${solution.id}/.`);
  }
  if (!EXTENSIONS.includes(path.extname(nom).toLowerCase())) {
    return refus(`${type} « ${nom} » : extension refusée (admis : png, jpg, jpeg, webp).`);
  }
  let stat;
  try {
    stat = await lstat(chemin);
  } catch {
    return refus(`${type} « ${nom} » : fichier absent de medias/${solution.id}/.`);
  }
  if (!stat.isFile()) {
    return refus(`${type} « ${nom} » : ce n'est pas un fichier ordinaire.`);
  }
  if (stat.size > taille) {
    return refus(`${type} « ${nom} » : ${Math.ceil(stat.size / 1024)} Ko, au-delà de la limite de ${taille / 1024} Ko.`);
  }
  return null;
}

/** Validation structurelle croisée (auteurs, médias). Ne renvoie que des refus. */
export async function validerDepot(depot, racine) {
  const constats = [];
  for (const solution of depot.solutions.values()) {
    const fichier = `solutions/${solution.id}.yml`;
    for (const auteur of solution.auteurs) {
      if (!depot.contributeurs.has(auteur)) {
        constats.push(constat(fichier, 'auteurs', 'refuse', `L'auteur « ${auteur} » n'a pas de fiche dans contributeurs/.`));
      }
    }
    const medias = [
      ...(solution.captures ?? []).map((nom) => [nom, TAILLE_MAX_CAPTURE, 'Capture']),
      ...(solution.icone ? [[solution.icone, TAILLE_MAX_ICONE, 'Icône']] : []),
    ];
    for (const [nom, taille, type] of medias) {
      const probleme = await verifierMedia(racine, solution, nom, taille, type);
      if (probleme) constats.push(probleme);
    }
  }
  return constats;
}
