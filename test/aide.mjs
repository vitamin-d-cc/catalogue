import { cp, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const temporaires = [];

export function fixture(nom) {
  return path.join(fixtures, nom);
}

/** Copie un dépôt de fixtures dans un dossier temporaire modifiable. */
export async function copieDepot(nom = 'valide') {
  const racine = await mkdtemp(path.join(tmpdir(), 'catalogue-'));
  temporaires.push(racine);
  await cp(fixture(nom), racine, { recursive: true });
  return racine;
}

export async function ecrire(racine, relatif, contenu) {
  const chemin = path.join(racine, relatif);
  await mkdir(path.dirname(chemin), { recursive: true });
  await writeFile(chemin, contenu);
}

export async function nettoyer() {
  await Promise.all(temporaires.splice(0).map((d) => rm(d, { recursive: true, force: true })));
}
