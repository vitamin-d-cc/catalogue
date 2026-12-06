import { afterEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { chargerDepot } from '../src/charger.mjs';
import { CATEGORIES } from '../src/categories.mjs';
import { construireIndex } from '../src/index.mjs';
import { constat } from '../src/constat.mjs';
import { copieDepot, ecrire, fixture, nettoyer } from './aide.mjs';

afterEach(nettoyer);

const racineProjet = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const executer = promisify(execFile);
const schema = JSON.parse(await readFile(path.join(racineProjet, 'schema/index.schema.json'), 'utf8'));
const ajv = new Ajv({ allErrors: true });
addFormats(ajv);
const valider = ajv.compile(schema);

const GENERE = '2026-12-06T10:00:00.000Z';
const licence = (statut, message = 'Message.') => [constat('solutions/exemple.yml', 'licence', statut, message)];

async function indexValide(verifs = new Map([['exemple', licence('ok')]])) {
  const depot = await chargerDepot(fixture('valide'));
  return construireIndex(depot, verifs, GENERE);
}

describe('construireIndex', () => {
  it('produit un index conforme au schéma', async () => {
    const index = await indexValide();
    expect(valider(index), JSON.stringify(valider.errors)).toBe(true);
  });

  it('schema vaut 1, categories égale CATEGORIES, genere_le est la valeur fournie', async () => {
    const index = await indexValide();
    expect(index.schema).toBe(1);
    expect(index.categories).toEqual(CATEGORIES);
    expect(index.genere_le).toBe(GENERE);
  });

  it('calcule les solutions de chaque contributeur', async () => {
    const index = await indexValide();
    expect(index.contributeurs).toEqual([
      expect.objectContaining({ id: 'alice', solutions: ['exemple'] }),
    ]);
  });

  it('range captures et icône sous medias, chemins relatifs à la racine', async () => {
    const [s] = (await indexValide()).solutions;
    expect(s.medias).toEqual({ icone: 'medias/exemple/icone.png', captures: ['medias/exemple/capture-1.png'] });
    expect(s).not.toHaveProperty('captures');
    expect(s).not.toHaveProperty('icone');
    expect(s.nom).toBe('Exemple');
  });

  it('medias.captures est vide et icone absente sans médias', async () => {
    const depot = await chargerDepot(fixture('valide'));
    const fiche = { ...depot.solutions.get('exemple') };
    delete fiche.captures;
    delete fiche.icone;
    depot.solutions.set('exemple', fiche);
    const index = construireIndex(depot, new Map([['exemple', licence('ok')]]), GENERE);
    expect(index.solutions[0].medias).toEqual({ captures: [] });
    expect(valider(index), JSON.stringify(valider.errors)).toBe(true);
  });

  it('verification.licence reflète le constat passé', async () => {
    for (const statut of ['ok', 'a_juger', 'refuse']) {
      const index = await indexValide(new Map([['exemple', licence(statut, `Message ${statut}.`)]]));
      expect(index.solutions[0].verification).toEqual({ licence: statut, message: `Message ${statut}.` });
    }
  });

  it('licence non vérifiée : à juger', async () => {
    const index = await indexValide(new Map());
    expect(index.solutions[0].verification.licence).toBe('a_juger');
  });

  it('trie les solutions par date décroissante puis id, les contributeurs par nom', async () => {
    const depot = await chargerDepot(fixture('valide'));
    const base = depot.solutions.get('exemple');
    for (const [id, date] of [['b-ancienne', '2026-01-01'], ['c-recente', '2026-12-31'], ['a-recente', '2026-12-31']]) {
      depot.solutions.set(id, { ...base, id, ajoutee_le: date });
    }
    depot.contributeurs.set('zoe', { id: 'zoe', nom: 'Zoé', forge: 'github', identifiant: 'zoe' });
    depot.contributeurs.set('abel', { id: 'abel', nom: 'Abel', forge: 'github', identifiant: 'abel' });
    const index = construireIndex(depot, new Map(), GENERE);
    expect(index.solutions.map((s) => s.id)).toEqual(['a-recente', 'c-recente', 'exemple', 'b-ancienne']);
    expect(index.contributeurs.map((c) => c.id)).toEqual(['abel', 'alice', 'zoe']);
  });
});

describe('bin/index.mjs', () => {
  const lancer = (racine, sortie) =>
    executer(process.execPath, [path.join(racineProjet, 'bin/index.mjs'), racine, sortie]).then(
      (r) => ({ code: 0, ...r }),
      (e) => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }),
    );

  it('sur un dépôt invalide, sort en 1 sans écrire', async () => {
    const racine = await copieDepot();
    await ecrire(racine, 'solutions/exemple.yml', 'id: exemple\n');
    const sortie = path.join(racine, 'sortie.json');
    const r = await lancer(racine, sortie);
    expect(r.code).toBe(1);
    await expect(access(sortie)).rejects.toThrow();
  });

  it('sur un dépôt valide, écrit un index conforme', async () => {
    const racine = await copieDepot();
    // Fiche sans dépôt de code : aucune requête réseau.
    const texte = (await readFile(path.join(racine, 'solutions/exemple.yml'), 'utf8')).replace(/^code: .*\n/m, '');
    await ecrire(racine, 'solutions/exemple.yml', texte.replace('nature: logiciel', 'nature: oeuvre').replace(/plateformes:\n(  - .*\n)+/, 'formats:\n  - pdf\n').replace('licence: MIT', 'licence: CC0-1.0'));
    const sortie = path.join(racine, 'sortie.json');
    const r = await lancer(racine, sortie);
    expect(r.code, r.stderr).toBe(0);
    const index = JSON.parse(await readFile(sortie, 'utf8'));
    expect(valider(index), JSON.stringify(valider.errors)).toBe(true);
    expect(index.solutions[0].verification.licence).toBe('a_juger');
  });
});
