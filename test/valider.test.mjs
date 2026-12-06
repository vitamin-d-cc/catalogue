import { afterEach, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chargerDepot } from '../src/charger.mjs';
import { validerDepot } from '../src/valider.mjs';
import { copieDepot, ecrire, fixture, nettoyer } from './aide.mjs';

afterEach(nettoyer);

async function valider(racine) {
  const depot = await chargerDepot(racine);
  return validerDepot(depot, racine);
}

async function avecSolution(modifier) {
  const racine = await copieDepot();
  const texte = await readFile(path.join(racine, 'solutions/exemple.yml'), 'utf8');
  await ecrire(racine, 'solutions/exemple.yml', modifier(texte));
  return racine;
}

const octets = (n) => Buffer.alloc(n, 1);

describe('validerDepot', () => {
  it('un dépôt valide ne donne aucun refus', async () => {
    expect(await valider(fixture('valide'))).toEqual([]);
  });

  it('auteur inexistant', async () => {
    const racine = await avecSolution((t) => t.replace('  - alice', '  - bob'));
    const constats = await valider(racine);
    expect(constats).toContainEqual(expect.objectContaining({ regle: 'auteurs', statut: 'refuse' }));
    expect(constats[0].message).toContain('bob');
  });

  it('capture absente du disque', async () => {
    const racine = await avecSolution((t) => t.replace('capture-1.png', 'absente.png'));
    expect(await valider(racine)).toContainEqual(
      expect.objectContaining({ regle: 'medias', statut: 'refuse', fichier: 'solutions/exemple.yml' }),
    );
  });

  it('capture en ../ refusée, chemin cité', async () => {
    const racine = await avecSolution((t) => t.replace('capture-1.png', '../autre/x.png'));
    const c = (await valider(racine)).find((x) => x.regle === 'medias');
    expect(c.statut).toBe('refuse');
    expect(c.message).toContain('../autre/x.png');
  });

  it('capture absolue refusée, chemin cité', async () => {
    const racine = await avecSolution((t) => t.replace('capture-1.png', '/etc/passwd.png'));
    const c = (await valider(racine)).find((x) => x.regle === 'medias');
    expect(c.statut).toBe('refuse');
    expect(c.message).toContain('/etc/passwd.png');
  });

  it('capture .svg refusée', async () => {
    const racine = await avecSolution((t) => t.replace('capture-1.png', 'dessin.svg'));
    await ecrire(racine, 'medias/exemple/dessin.svg', '<svg/>');
    const c = (await valider(racine)).find((x) => x.regle === 'medias');
    expect(c.statut).toBe('refuse');
    expect(c.message).toContain('dessin.svg');
  });

  it('capture de 600 Ko refusée', async () => {
    const racine = await copieDepot();
    await ecrire(racine, 'medias/exemple/capture-1.png', octets(600 * 1024));
    const c = (await valider(racine)).find((x) => x.regle === 'medias');
    expect(c).toMatchObject({ statut: 'refuse' });
    expect(c.message).toContain('capture-1.png');
  });

  it('icône de 150 Ko refusée', async () => {
    const racine = await copieDepot();
    await ecrire(racine, 'medias/exemple/icone.png', octets(150 * 1024));
    const c = (await valider(racine)).find((x) => x.regle === 'medias');
    expect(c).toMatchObject({ statut: 'refuse' });
    expect(c.message).toContain('icone.png');
  });

  it('capture de 400 Ko et icône de 90 Ko acceptées', async () => {
    const racine = await copieDepot();
    await ecrire(racine, 'medias/exemple/capture-1.png', octets(400 * 1024));
    await ecrire(racine, 'medias/exemple/icone.png', octets(90 * 1024));
    expect(await valider(racine)).toEqual([]);
  });
});
