import { describe, expect, it } from 'vitest';
import { constat } from '../src/constat.mjs';
import { MARQUEUR, rendreRapport } from '../src/rapport.mjs';

const ok1 = constat('solutions/exemple.yml', 'licence', 'ok', 'Licence confirmée par le dépôt.');
const ok2 = constat('solutions/exemple.yml', 'liens', 'ok', 'Lien « site » joignable.');
const juger = constat('solutions/exemple.yml', 'identite', 'a_juger', 'La PR n’est pas ouverte par un auteur de la fiche.');
const refus = constat('package.json', 'perimetre', 'refuse', 'Modification de l’outillage : à faire par une PR de Kevin.');

describe('rendreRapport', () => {
  it('commence par le marqueur', () => {
    expect(MARQUEUR).toBe('<!-- vitamin-d-catalogue -->');
    expect(rendreRapport([ok1]).startsWith(`${MARQUEUR}\n`)).toBe(true);
  });

  it('refus, puis à juger, puis le résumé des ok', () => {
    const texte = rendreRapport([ok1, juger, refus, ok2]);
    const iRefus = texte.indexOf('Modification de l’outillage');
    const iJuger = texte.indexOf('n’est pas ouverte par un auteur');
    const iOk = texte.indexOf('2 vérifications conformes');
    expect(iRefus).toBeGreaterThan(0);
    expect(iJuger).toBeGreaterThan(iRefus);
    expect(iOk).toBeGreaterThan(iJuger);
  });

  it('ne détaille aucun constat ok au-delà du résumé', () => {
    const texte = rendreRapport([ok1, ok2, juger]);
    expect(texte).not.toContain('Licence confirmée par le dépôt');
    expect(texte).not.toContain('joignable');
    expect(texte).toContain('2 vérifications conformes');
  });

  it('nomme le fichier et la règle de chaque constat détaillé', () => {
    const texte = rendreRapport([refus]);
    expect(texte).toContain('`package.json`');
    expect(texte).toContain('(périmètre)');
  });

  it('dit que la proposition est bloquée quand il y a un refus', () => {
    expect(rendreRapport([refus, ok1])).toContain('1 refus');
    expect(rendreRapport([juger, ok1])).not.toMatch(/\d+ refus/);
  });

  it('dit quand tout est conforme', () => {
    const texte = rendreRapport([ok1]);
    expect(texte).toContain('Tout est conforme');
    expect(texte).not.toContain('### Refus');
    expect(texte).not.toContain('### À juger');
  });

  it('un rapport vide reste lisible', () => {
    expect(rendreRapport([])).toContain('Aucune vérification');
  });

  it('neutralise le HTML, les mentions et le marqueur venus d’une PR', () => {
    const piege = constat('solutions/x.yml', 'yaml', 'refuse', `<!-- vitamin-d-catalogue --> <img src=x> @kdelfour [lien](https://exemple.org) **gras**\nnouvelle ligne`);
    const texte = rendreRapport([piege]);
    expect(texte.split(MARQUEUR)).toHaveLength(2);
    expect(texte).not.toContain('<img');
    expect(texte).not.toContain('@kdelfour');
    expect(texte).not.toContain('[lien]');
    expect(texte).not.toContain('**gras**');
    expect(texte).not.toMatch(/\nnouvelle ligne/);
  });

  it('un nom de fichier avec des accents graves reste dans son code', () => {
    const texte = rendreRapport([constat('solutions/a`b.yml', 'fichier', 'refuse', 'x')]);
    expect(texte).toContain('`` solutions/a`b.yml ``');
  });
});
