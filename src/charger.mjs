import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';
import { constat } from './constat.mjs';

const dossierSchemas = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'schema');

async function compiler(nom) {
  const schema = JSON.parse(await readFile(path.join(dossierSchemas, nom), 'utf8'));
  const ajv = new Ajv({ allErrors: true });
  addFormats(ajv);
  return ajv.compile(schema);
}

const validateurs = {
  solutions: await compiler('solution.schema.json'),
  contributeurs: await compiler('contributeur.schema.json'),
};

/** Analyse du YAML en mode strict : clés uniques, ni alias ni fusion. */
function analyser(texte) {
  return parse(texte.replace(/^\uFEFF/, ''), {
    uniqueKeys: true,
    merge: false,
    maxAliasCount: 0,
    logLevel: 'error',
  });
}

function decrireErreursSchema(erreurs) {
  return erreurs
    .map((e) => {
      const champ = e.instancePath || 'fiche';
      const extra = e.keyword === 'additionalProperties' ? ` : ${e.params.additionalProperty}` : '';
      return `${champ} ${e.message}${extra}`;
    })
    .join(' ; ');
}

async function nomsYaml(dossier, genre, constats) {
  let entrees;
  try {
    entrees = await readdir(dossier, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    constats.push(constat(genre, 'fichier', 'refuse', `Dossier illisible : ${e.message}`));
    return [];
  }
  const noms = [];
  for (const entree of entrees.filter((x) => !x.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entree.isFile() && entree.name.endsWith('.yml')) noms.push(entree.name);
    else constats.push(constat(`${genre}/${entree.name}`, 'fichier', 'refuse', 'Seuls les fichiers .yml sont admis dans ce dossier.'));
  }
  return noms;
}

async function chargerGenre(racine, genre, constats) {
  const fiches = new Map();
  const noms = await nomsYaml(path.join(racine, genre), genre, constats);
  for (const nom of noms) {
    const fichier = `${genre}/${nom}`;
    let donnees;
    try {
      donnees = analyser(await readFile(path.join(racine, fichier), 'utf8'));
    } catch (e) {
      const detail = String(e.message ?? e).split('\n')[0];
      constats.push(constat(fichier, 'yaml', 'refuse', `YAML invalide : ${detail}`));
      continue;
    }
    const validateur = validateurs[genre];
    if (!validateur(donnees)) {
      constats.push(constat(fichier, 'schema', 'refuse', `Format non conforme au schéma : ${decrireErreursSchema(validateur.errors)}`));
      continue;
    }
    const attendu = nom.slice(0, -'.yml'.length);
    if (donnees.id !== attendu) {
      constats.push(constat(fichier, 'id', 'refuse', `L'identifiant « ${donnees.id} » doit être égal au nom du fichier « ${attendu} ».`));
      continue;
    }
    fiches.set(donnees.id, donnees);
  }
  return fiches;
}

/**
 * Charge les fiches du dépôt. N'échoue jamais : un fichier illisible ou
 * invalide devient un constat `refuse` et n'entre pas dans les index.
 */
export async function chargerDepot(racine) {
  const constats = [];
  const solutions = await chargerGenre(racine, 'solutions', constats);
  const contributeurs = await chargerGenre(racine, 'contributeurs', constats);
  return { solutions, contributeurs, constats };
}
