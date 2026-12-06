import { describe, expect, it, vi } from 'vitest';
import { verifierRetrait, verifierSolution } from '../src/verifier.mjs';

const ok = (valeur) => ({ ok: true, valeur });
const echec = (raison) => ({ ok: false, raison });

function fiche(extra = {}) {
  return {
    id: 'exemple', nom: 'Exemple', phrase: 'p', description: 'd', categorie: 'applis',
    nature: 'logiciel', auteurs: ['alice'], licence: 'MIT', code: 'https://github.com/alice/exemple',
    plateformes: ['linux'], ajoutee_le: '2026-12-06', ...extra,
  };
}

const contributeurs = new Map([
  ['alice', { id: 'alice', forge: 'github', identifiant: 'Alice' }],
  ['bob', { id: 'bob', forge: 'github', identifiant: 'bob' }],
]);

function contexte({ forge = {}, ...reste } = {}) {
  const client = { type: 'github', licence: async () => ok('MIT'), estMainteneur: async () => ok(true), ...forge };
  const fabrique = vi.fn(() => client);
  return { contributeurs, forge: fabrique, verifierLiens: false, fetch: vi.fn(), ...reste };
}

const regle = (constats, nom) => constats.filter((c) => c.regle === nom);

describe('licence', () => {
  it('ok quand le dépôt confirme', async () => {
    const [c] = await verifierSolution(fiche(), contexte());
    expect(c).toMatchObject({ fichier: 'solutions/exemple.yml', regle: 'licence', statut: 'ok' });
  });
  it('refuse quand le dépôt dit autre chose', async () => {
    const [c] = await verifierSolution(fiche(), contexte({ forge: { licence: async () => ok('GPL-3.0-only') } }));
    expect(c.statut).toBe('refuse');
    expect(c.message).toContain('déclarée MIT, le dépôt dit GPL-3.0-only');
  });
  it('a_juger quand la forge ne sait pas lire', async () => {
    const [c] = await verifierSolution(fiche(), contexte({ forge: { licence: async () => echec('GitHub : quota') } }));
    expect(c.statut).toBe('a_juger');
  });
  it('a_juger quand le dépôt ne déclare aucune licence', async () => {
    const [c] = await verifierSolution(fiche(), contexte({ forge: { licence: async () => ok(null) } }));
    expect(c.statut).toBe('a_juger');
  });
  it('refuse une licence refusée sans appeler la forge', async () => {
    const ctx = contexte();
    const [c] = await verifierSolution(fiche({ licence: 'Proprietary' }), ctx);
    expect(c.statut).toBe('refuse');
    expect(ctx.forge).not.toHaveBeenCalled();
  });
  it('œuvre sans code : a_juger', async () => {
    const f = fiche({ nature: 'oeuvre', licence: 'CC-BY-4.0', code: undefined, plateformes: undefined, formats: ['pdf'] });
    const ctx = contexte();
    const [c] = await verifierSolution(f, ctx);
    expect(c).toMatchObject({ statut: 'a_juger' });
    expect(c.message).toContain('à vérifier sur la page de l’œuvre');
    expect(ctx.forge).not.toHaveBeenCalled();
  });
});

describe('identité, nouvelle fiche', () => {
  const pr = (login, forge = 'github') => ({ auteurPr: { forge, login } });
  const identite = async (f, ctx) => regle(await verifierSolution(f, ctx), 'identite');

  it('auteur et mainteneur : ok', async () => {
    const [c] = await identite(fiche(), contexte(pr('alice')));
    expect(c.statut).toBe('ok');
  });
  it('auteur non mainteneur : a_juger', async () => {
    const [c] = await identite(fiche(), contexte({ ...pr('alice'), forge: { estMainteneur: async () => ok(false) } }));
    expect(c.statut).toBe('a_juger');
  });
  it('forge illisible : a_juger', async () => {
    const [c] = await identite(fiche(), contexte({ ...pr('alice'), forge: { estMainteneur: async () => echec('HTTP 403') } }));
    expect(c.statut).toBe('a_juger');
  });
  it('absent des auteurs : a_juger', async () => {
    const [c] = await identite(fiche(), contexte(pr('mallory')));
    expect(c.statut).toBe('a_juger');
    expect(c.message).toContain('n’est pas ouverte par un auteur de la fiche');
  });
  it('même login sur une autre forge : a_juger', async () => {
    const [c] = await identite(fiche(), contexte(pr('alice', 'codeberg')));
    expect(c.statut).toBe('a_juger');
  });
  it('dépôt sur une autre forge que l’auteur : a_juger', async () => {
    const [c] = await identite(fiche(), contexte({ ...pr('alice'), forge: { type: 'codeberg' } }));
    expect(c.statut).toBe('a_juger');
  });
  it('sans code : a_juger', async () => {
    const f = fiche({ nature: 'oeuvre', licence: 'CC0-1.0', code: undefined, plateformes: undefined, formats: ['pdf'] });
    const [c] = await identite(f, contexte(pr('alice')));
    expect(c.statut).toBe('a_juger');
  });
});

describe('identité, fiche modifiée', () => {
  const avant = fiche();
  const identite = async (f, ctx) => regle(await verifierSolution(f, { ...ctx, avant }), 'identite');

  it('auteur d’avant : ok, sans appel à la forge pour le mainteneur', async () => {
    const estMainteneur = vi.fn();
    const [c] = await identite(fiche(), contexte({ auteurPr: { forge: 'github', login: 'alice' }, forge: { estMainteneur } }));
    expect(c.statut).toBe('ok');
    expect(estMainteneur).not.toHaveBeenCalled();
  });
  it('kdelfour : ok', async () => {
    const [c] = await identite(fiche(), contexte({ auteurPr: { forge: 'github', login: 'kdelfour' } }));
    expect(c.statut).toBe('ok');
  });
  it('kdelfour sur une autre forge : a_juger', async () => {
    const [c] = await identite(fiche(), contexte({ auteurPr: { forge: 'codeberg', login: 'kdelfour' } }));
    expect(c.statut).toBe('a_juger');
  });
  it('un tiers : a_juger', async () => {
    const [c] = await identite(fiche(), contexte({ auteurPr: { forge: 'github', login: 'mallory' } }));
    expect(c.statut).toBe('a_juger');
  });
  it('un auteur ajouté par la PR elle-même ne compte pas', async () => {
    const [c] = await identite(fiche({ auteurs: ['alice', 'bob'] }), contexte({ auteurPr: { forge: 'github', login: 'bob' } }));
    expect(c.statut).toBe('a_juger');
  });
  it('un auteur retiré par la PR elle-même compte encore', async () => {
    const [c] = await identite(fiche({ auteurs: ['bob'] }), contexte({ auteurPr: { forge: 'github', login: 'alice' } }));
    expect(c.statut).toBe('ok');
  });
});

describe('sans auteurPr', () => {
  it('aucun constat identite', async () => {
    const constats = await verifierSolution(fiche(), contexte());
    expect(regle(constats, 'identite')).toEqual([]);
    expect(regle(await verifierSolution(fiche(), contexte({ avant: fiche() })), 'identite')).toEqual([]);
  });
});

describe('verifierRetrait', () => {
  const retrait = (login, forge = 'github') => verifierRetrait(fiche(), contexte({ auteurPr: { forge, login } }));
  it('auteur d’avant : ok', () => expect(retrait('alice')[0]).toMatchObject({ regle: 'identite', statut: 'ok', fichier: 'solutions/exemple.yml' }));
  it('kdelfour : ok', () => expect(retrait('kdelfour')[0].statut).toBe('ok'));
  it('tiers : a_juger', () => expect(retrait('mallory')[0].statut).toBe('a_juger'));
});

describe('liens', () => {
  const f = fiche({ liens: { site: 'https://exemple.example.org' } });
  const lancer = (chercher) => verifierSolution(f, contexte({ verifierLiens: true, fetch: chercher }));

  it('non vérifiés par défaut', async () => {
    const chercher = vi.fn();
    expect(regle(await verifierSolution(f, contexte({ fetch: chercher })), 'liens')).toEqual([]);
    expect(chercher).not.toHaveBeenCalled();
  });
  it('ok quand HEAD répond 200', async () => {
    const chercher = vi.fn(async () => new Response(null, { status: 200 }));
    const liens = regle(await lancer(chercher), 'liens');
    expect(liens).toHaveLength(2);
    expect(liens.every((c) => c.statut === 'ok')).toBe(true);
    expect(chercher.mock.calls[0][1].method).toBe('HEAD');
  });
  it('404 : a_juger', async () => {
    const chercher = vi.fn(async () => new Response(null, { status: 404 }));
    const liens = regle(await lancer(chercher), 'liens');
    expect(liens.every((c) => c.statut === 'a_juger')).toBe(true);
  });
  it('ne répond pas : a_juger, jamais refuse', async () => {
    const chercher = vi.fn(async () => { throw new TypeError('fetch failed'); });
    const constats = await lancer(chercher);
    expect(regle(constats, 'liens').every((c) => c.statut === 'a_juger')).toBe(true);
    expect(constats.some((c) => c.statut === 'refuse')).toBe(false);
  });
  it('HEAD refusé (405) : repli sur GET', async () => {
    const chercher = vi.fn(async (url, o) => new Response(null, { status: o.method === 'HEAD' ? 405 : 200 }));
    const liens = regle(await lancer(chercher), 'liens');
    expect(liens.every((c) => c.statut === 'ok')).toBe(true);
    const methodes = chercher.mock.calls.map((a) => a[1].method);
    expect(methodes.filter((m) => m === 'HEAD')).toHaveLength(2);
    expect(methodes.filter((m) => m === 'GET')).toHaveLength(2);
  });
});
