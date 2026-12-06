import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { chargerDepot } from '../src/charger.mjs';
import { validerDepot } from '../src/valider.mjs';

const racine = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const lire = (relatif) => readFile(path.join(racine, relatif), 'utf8');
const json = async (relatif) => JSON.parse(await lire(relatif));
const sans = (objet, cles) => Object.fromEntries(Object.entries(objet).filter(([k]) => !cles.includes(k)));

describe('schémas : anti-dérive', () => {
  it('une solution de l’index a exactement les propriétés d’une fiche (hors médias et vérification), énumérations comprises', async () => {
    const fiche = (await json('schema/solution.schema.json')).properties;
    const index = (await json('schema/index.schema.json')).properties.solutions.items.properties;
    expect(sans(index, ['medias', 'verification'])).toEqual(sans(fiche, ['captures', 'icone']));
  });
  it('la plateforme ci (intégration continue) existe', async () => {
    const fiche = (await json('schema/solution.schema.json')).properties;
    expect(fiche.plateformes.items.enum).toContain('ci');
  });
});

describe('le dépôt lui-même', () => {
  it('est valide : aucun refus', async () => {
    const depot = await chargerDepot(racine);
    const refus = [...depot.constats, ...(await validerDepot(depot, racine))].filter((c) => c.statut === 'refuse');
    expect(refus).toEqual([]);
  });
  it('stoat-github-notify tourne en intégration continue seulement', async () => {
    expect(parse(await lire('solutions/stoat-github-notify.yml')).plateformes).toEqual(['ci']);
  });
  it('IUX est rangé dans les expérimentations', async () => {
    expect(parse(await lire('solutions/iux.yml')).categorie).toBe('experimentations');
  });
  it('package.json exige Node 24.2 au moins', async () => {
    expect((await json('package.json')).engines.node).toBe('>=24.2');
  });
  it('CODEOWNERS couvre vitest.config.mjs et les licences', async () => {
    const lignes = (await lire('.github/CODEOWNERS')).split('\n');
    for (const chemin of ['/vitest.config.mjs', '/LICENSE', '/LICENSE-donnees']) {
      expect(lignes).toContain(`${chemin} @kdelfour`);
    }
  });
});

describe('verifier.yml', () => {
  it('la conclusion échoue aussi si le rapport est absent ou vide', async () => {
    const flux = parse(await lire('.github/workflows/verifier.yml'));
    const conclure = flux.jobs.verifier.steps.find((s) => s.name === 'Conclure');
    expect(conclure.run).toMatch(/\[ ! -s "?\.\.\/rapport\/rapport\.md"? \]/);
    expect(conclure['working-directory']).toBe('base');
    expect(conclure.run).toMatch(/exit 1/);
  });
});
