import { afterEach, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chargerDepot } from '../src/charger.mjs';
import { CATEGORIES } from '../src/categories.mjs';
import { constat } from '../src/constat.mjs';
import { copieDepot, ecrire, fixture, nettoyer } from './aide.mjs';

afterEach(nettoyer);

const refus = (depot) => depot.constats.filter((c) => c.statut === 'refuse');

async function solutionValide(racine, remplacements = (t) => t) {
  const texte = await readFile(path.join(racine, 'solutions/exemple.yml'), 'utf8');
  return remplacements(texte);
}

describe('chargerDepot', () => {
  it('charge un dépôt valide', async () => {
    const depot = await chargerDepot(fixture('valide'));
    expect(refus(depot)).toEqual([]);
    expect(depot.solutions.size).toBe(1);
    expect(depot.contributeurs.size).toBe(1);
    expect(depot.solutions.get('exemple').nom).toBe('Exemple');
  });

  it('un dépôt sans dossiers donne un dépôt vide', async () => {
    const racine = await copieDepot('valide');
    const depot = await chargerDepot(path.join(racine, 'inexistant'));
    expect(depot.solutions.size).toBe(0);
    expect(depot.constats).toEqual([]);
  });

  it('un logiciel sans code mais avec get est valide', async () => {
    const racine = await copieDepot('valide');
    await ecrire(racine, 'solutions/exemple.yml', await solutionValide(racine, (t) => t.replace(/^code: .*$/m, 'get: exemple')));
    expect(refus(await chargerDepot(racine))).toEqual([]);
  });

  it('un logiciel sans code ni get est refusé', async () => {
    const racine = await copieDepot('valide');
    await ecrire(racine, 'solutions/exemple.yml', await solutionValide(racine, (t) => t.replace(/^code: .*\n/m, '')));
    expect(refus(await chargerDepot(racine)).map((c) => c.fichier)).toContain('solutions/exemple.yml');
  });

  it('un YAML malformé devient un constat', async () => {
    const depot = await chargerDepot(fixture('defaut'));
    const c = depot.constats.find((x) => x.regle === 'yaml');
    expect(c).toMatchObject({ statut: 'refuse', fichier: 'solutions/casse.yml' });
    expect(c.message).toMatch(/YAML/);
  });

  it('clés dupliquées refusées', async () => {
    const racine = await copieDepot();
    await ecrire(racine, 'solutions/exemple.yml', await solutionValide(racine, (t) => t + 'nom: Autre\n'));
    const depot = await chargerDepot(racine);
    expect(depot.constats).toContainEqual(expect.objectContaining({ regle: 'yaml', statut: 'refuse' }));
    expect(depot.solutions.size).toBe(0);
  });

  it('ancres et alias refusés', async () => {
    const racine = await copieDepot();
    await ecrire(
      racine,
      'solutions/exemple.yml',
      await solutionValide(racine, (t) => t.replace('nom: Exemple', 'nom: &n Exemple') + 'version: *n\n'),
    );
    const depot = await chargerDepot(racine);
    expect(depot.constats).toContainEqual(expect.objectContaining({ regle: 'yaml', statut: 'refuse' }));
  });

  it('BOM et CRLF acceptés', async () => {
    const racine = await copieDepot();
    const texte = await solutionValide(racine, (t) => '\uFEFF' + t.replace(/\n/g, '\r\n'));
    await ecrire(racine, 'solutions/exemple.yml', texte);
    const depot = await chargerDepot(racine);
    expect(refus(depot)).toEqual([]);
    expect(depot.solutions.size).toBe(1);
  });

  it('nom de fichier ≠ id', async () => {
    const depot = await chargerDepot(fixture('defaut'));
    expect(depot.constats).toContainEqual(
      expect.objectContaining({ regle: 'id', statut: 'refuse', fichier: 'solutions/autre-nom.yml' }),
    );
    expect(depot.solutions.has('pas-le-meme')).toBe(false);
  });

  it('catégorie inconnue', async () => {
    const racine = await copieDepot();
    await ecrire(racine, 'solutions/exemple.yml', await solutionValide(racine, (t) => t.replace('categorie: applis', 'categorie: gadgets')));
    const depot = await chargerDepot(racine);
    expect(depot.constats).toContainEqual(expect.objectContaining({ regle: 'schema', statut: 'refuse' }));
  });

  it('logiciel sans code refusé', async () => {
    const racine = await copieDepot();
    await ecrire(racine, 'solutions/exemple.yml', await solutionValide(racine, (t) => t.replace(/^code: .*\n/m, '')));
    const depot = await chargerDepot(racine);
    expect(depot.constats).toContainEqual(expect.objectContaining({ regle: 'schema', statut: 'refuse' }));
  });

  it('œuvre sans code : aucun constat', async () => {
    const racine = await copieDepot();
    await ecrire(
      racine,
      'solutions/exemple.yml',
      await solutionValide(racine, (t) =>
        t
          .replace(/^code: .*\n/m, '')
          .replace('nature: logiciel', 'nature: oeuvre')
          .replace(/plateformes:\n(  - .*\n)+/, 'formats:\n  - pdf\n'),
      ),
    );
    const depot = await chargerDepot(racine);
    expect(depot.constats).toEqual([]);
    expect(depot.solutions.size).toBe(1);
  });

  it('champ e-mail dans un contributeur refusé', async () => {
    const racine = await copieDepot();
    await ecrire(
      racine,
      'contributeurs/alice.yml',
      'id: alice\nnom: Alice\nforge: github\nidentifiant: alice\nemail: alice@example.org\n',
    );
    const depot = await chargerDepot(racine);
    const c = depot.constats.find((x) => x.fichier === 'contributeurs/alice.yml');
    expect(c).toMatchObject({ regle: 'schema', statut: 'refuse' });
    expect(depot.contributeurs.size).toBe(0);
  });
});

describe('CATEGORIES et constat', () => {
  it('CATEGORIES vaut exactement les six couples', () => {
    expect(CATEGORIES.map((c) => [c.slug, c.division])).toEqual([
      ['applis', 'exec'],
      ['outils', 'systm'],
      ['jeux', 'arcade'],
      ['livres', 'edition'],
      ['pedagogie', 'campus'],
      ['experimentations', 'incubator'],
    ]);
    expect(CATEGORIES.map((c) => c.nom)).toEqual(['Applis', 'Outils', 'Jeux', 'Livres', 'Pédagogie', 'Expérimentations']);
  });

  it('constat construit un constat et refuse un statut inconnu', () => {
    expect(constat('a.yml', 'yaml', 'ok', 'bon')).toEqual({ fichier: 'a.yml', regle: 'yaml', statut: 'ok', message: 'bon' });
    expect(() => constat('a.yml', 'yaml', 'bof', 'x')).toThrow();
  });
});
