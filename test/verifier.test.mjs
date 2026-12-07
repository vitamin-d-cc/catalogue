import { describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { Agent, fetch as fetchUndici } from 'undici';
import { afterEach } from 'vitest';
import { creerLookupPublic, fermerReseau, verifierContributeur, verifierRetrait, verifierSolution } from '../src/verifier.mjs';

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
  ['kdelfour', { id: 'kdelfour', forge: 'github', identifiant: 'kdelfour' }],
]);

function contexte({ forge = {}, ...reste } = {}) {
  const client = { type: 'github', licence: async () => ok('MIT'), estMainteneur: async () => ok(true), fichiersRacine: async () => ok([]), ...forge };
  const fabrique = vi.fn(() => client);
  return { contributeurs, contributeursAvant: contributeurs, forge: fabrique, verifierLiens: false, fetch: vi.fn(), resoudre: publique, dispatcher: dispatcheur, ...reste };
}

const dispatcheur = { factice: true };
const publique = async () => [{ address: '93.184.216.34', family: 4 }];
const regle = (constats, nom) => constats.filter((c) => c.regle === nom);

describe('licence', () => {
  it('ok quand le dépôt confirme', async () => {
    const [c] = await verifierSolution(fiche(), contexte());
    expect(c).toMatchObject({ fichier: 'solutions/exemple.yml', regle: 'licence', statut: 'ok' });
  });
  it('a_juger quand la forge ne sait pas lire', async () => {
    const [c] = await verifierSolution(fiche(), contexte({ forge: { licence: async () => echec('GitHub : quota') } }));
    expect(c.statut).toBe('a_juger');
  });
  it('a_juger quand le dépôt ne déclare aucune licence', async () => {
    const [c] = await verifierSolution(fiche(), contexte({ forge: { licence: async () => ok(null) } }));
    expect(c.statut).toBe('a_juger');
  });
  it.each([
    ['GPL-3.0-or-later', 'GPL-3.0'],
    ['GPL-3.0-or-later', 'GPL-3.0-only'],
    ['GPL-3.0-only', 'GPL-3.0-or-later'],
    ['AGPL-3.0-only', 'AGPL-3.0'],
    ['LGPL-2.1-or-later', 'LGPL-2.1'],
    ['GPL-3.0-or-later', 'GPL-3.0+'],
    ['MIT OR Apache-2.0', 'MIT'],
    ['MIT OR Apache-2.0', 'Apache-2.0'],
  ])('déclarée %s, lue %s : ok', async (declaree, lue) => {
    const [c] = await verifierSolution(fiche({ licence: declaree }), contexte({ forge: { licence: async () => ok(lue) } }));
    expect(c.statut).toBe('ok');
  });
  it('déclarée MIT, lue GPL-3.0-only : a_juger', async () => {
    const [c] = await verifierSolution(fiche(), contexte({ forge: { licence: async () => ok('GPL-3.0-only') } }));
    expect(c.statut).toBe('a_juger');
    expect(c.message).toContain('déclarée MIT, le dépôt dit GPL-3.0-only');
  });
  it('licence lue refusée par le catalogue : refuse', async () => {
    const [c] = await verifierSolution(fiche(), contexte({ forge: { licence: async () => ok('CC-BY-NC-4.0') } }));
    expect(c.statut).toBe('refuse');
    expect(c.message).toContain('est sous CC-BY-NC-4.0, qui n’est pas libre au sens du catalogue');
  });
  const oeuvre = (extra = {}) => fiche({ nature: 'oeuvre', licence: 'CC-BY-4.0', plateformes: undefined, formats: ['pdf'], ...extra });
  it('œuvre déclarée CC-BY-4.0, dépôt sous MIT : a_juger', async () => {
    const [c] = await verifierSolution(oeuvre(), contexte({ forge: { licence: async () => ok('MIT') } }));
    expect(c.statut).toBe('a_juger');
    expect(c.message).toContain('est sous MIT, une licence de code : vérifier la licence de l’œuvre elle-même');
  });
  it.each(['CC-BY-NC-4.0', 'CC-BY-ND-4.0', 'LicenseRef-proprietaire'])('œuvre, dépôt sous %s : refuse', async (lue) => {
    const [c] = await verifierSolution(oeuvre(), contexte({ forge: { licence: async () => ok(lue) } }));
    expect(c.statut).toBe('refuse');
  });
  it('le message ok ne se répète pas', async () => {
    const [c] = await verifierSolution(fiche(), contexte());
    expect(c.message.match(/MIT/g)).toHaveLength(1);
  });
  it('refuse une licence refusée sans appeler la forge', async () => {
    const ctx = contexte();
    const [c] = await verifierSolution(fiche({ licence: 'Proprietary' }), ctx);
    expect(c.statut).toBe('refuse');
    expect(ctx.forge).not.toHaveBeenCalled();
  });
  describe('licence lue NOASSERTION : repli sur les fichiers à la racine, contenu lu', () => {
    const TEXTES = {
      'LICENSE-MIT': 'MIT License\n\nPermission is hereby granted, free of charge, to any person',
      'LICENSE-APACHE': 'Apache License\nVersion 2.0, January 2004',
      COPYING: 'GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007',
      UNLICENSE: 'This is free and unencumbered software released into the public domain.',
    };
    const lire = (textes = TEXTES) => vi.fn(async (nom) => (nom in textes ? ok(textes[nom]) : echec('GitHub : HTTP 404')));
    const double = (fichiers, fichierTexte = lire()) =>
      contexte({ forge: { licence: async () => ok(null), fichiersRacine: async () => fichiers, fichierTexte } });

    it('MIT OR Apache-2.0, LICENSE-MIT et LICENSE-APACHE au bon contenu : ok, fichiers nommés', async () => {
      const fichierTexte = lire();
      const [c] = await verifierSolution(fiche({ licence: 'MIT OR Apache-2.0' }), double(ok(['README.md', 'LICENSE-MIT', 'LICENSE-APACHE']), fichierTexte));
      expect(c.statut).toBe('ok');
      expect(c.message).toContain('LICENSE-MIT');
      expect(c.message).toContain('LICENSE-APACHE');
      expect(fichierTexte.mock.calls.map((a) => a[0]).sort()).toEqual(['LICENSE-APACHE', 'LICENSE-MIT']);
    });
    it('un fichier au bon nom mais sans la phrase de sa licence : a_juger, fichiers cités', async () => {
      const textes = { ...TEXTES, 'LICENSE-APACHE': 'Tous droits réservés.' };
      const [c] = await verifierSolution(fiche({ licence: 'MIT OR Apache-2.0' }), double(ok(['LICENSE-MIT', 'LICENSE-APACHE']), lire(textes)));
      expect(c.statut).toBe('a_juger');
      expect(c.message).toContain('LICENSE-MIT, LICENSE-APACHE');
      expect(c.message).toContain('LICENSE-APACHE ne contient pas le texte de Apache-2.0');
    });
    it('un terme sans signature connue : a_juger, fichier cité', async () => {
      const [c] = await verifierSolution(fiche({ licence: 'Unlicense' }), double(ok(['UNLICENSE'])));
      expect(c.statut).toBe('a_juger');
      expect(c.message).toContain('UNLICENSE');
      expect(c.message).toContain('aucune phrase connue pour Unlicense');
    });
    it('contenu illisible : a_juger, raison donnée', async () => {
      const [c] = await verifierSolution(fiche(), double(ok(['LICENSE-MIT']), lire({})));
      expect(c.statut).toBe('a_juger');
      expect(c.message).toContain('GitHub : HTTP 404');
    });
    it('un terme sans fichier : a_juger comme avant, sans lire de contenu', async () => {
      const fichierTexte = lire();
      const [c] = await verifierSolution(fiche({ licence: 'MIT OR Apache-2.0' }), double(ok(['LICENSE-MIT', 'LICENSE']), fichierTexte));
      expect(c.statut).toBe('a_juger');
      expect(c.message).toContain('ne déclare aucune licence reconnaissable');
      expect(fichierTexte).not.toHaveBeenCalled();
    });
    it('GPL-3.0-or-later et COPYING au bon contenu : ok', async () => {
      const [c] = await verifierSolution(fiche({ licence: 'GPL-3.0-or-later' }), double(ok(['COPYING'])));
      expect(c.statut).toBe('ok');
    });
    it('seulement un LICENSE ambigu : a_juger', async () => {
      const [c] = await verifierSolution(fiche(), double(ok(['LICENSE'])));
      expect(c.statut).toBe('a_juger');
    });
    it('racine illisible : a_juger, raison donnée', async () => {
      const [c] = await verifierSolution(fiche({ licence: 'MIT OR Apache-2.0' }), double(echec('GitHub : HTTP 403')));
      expect(c.statut).toBe('a_juger');
      expect(c.message).toContain('GitHub : HTTP 403');
    });
    it('pas de repli quand la forge lit une licence', async () => {
      const fichiersRacine = vi.fn(async () => ok([]));
      await verifierSolution(fiche(), contexte({ forge: { fichiersRacine } }));
      expect(fichiersRacine).not.toHaveBeenCalled();
    });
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

describe('appli de get sans code public', () => {
  const appli = (extra = {}) => {
    const { code, ...reste } = fiche({ auteurs: ['kdelfour'], licence: 'GPL-3.0-or-later', get: 'exemple', plateformes: ['android'], ...extra });
    return reste;
  };
  const pr = (login, extra = {}) => contexte({ auteurPr: { forge: 'github', login }, ...extra });

  it('licence : a_juger, sans appeler la forge, et le message nomme get', async () => {
    const ctx = contexte();
    const [c] = await verifierSolution(appli(), ctx);
    expect(c).toMatchObject({ regle: 'licence', statut: 'a_juger' });
    expect(c.message).toMatch(/Code non public/);
    expect(c.message).toMatch(/projet exemple/);
    expect(c.message).not.toMatch(/get\.vitamin-d\.cc/);
    expect(ctx.forge).not.toHaveBeenCalled();
  });
  it('licence refusée : refuse quand même', async () => {
    const [c] = await verifierSolution(appli({ licence: 'CC-BY-NC-4.0' }), contexte());
    expect(c.statut).toBe('refuse');
  });
  it('kdelfour ouvre la PR : identité ok, aucun refus get', async () => {
    const constats = await verifierSolution(appli(), pr('kdelfour'));
    expect(regle(constats, 'identite')[0].statut).toBe('ok');
    expect(regle(constats, 'identite')[0].message).toMatch(/distribue l’appli pour Vitamin D/);
    expect(regle(constats, 'get')).toEqual([]);
  });
  it('un tiers ajoute get : refuse', async () => {
    const constats = await verifierSolution(fiche({ get: 'shardfall' }), pr('Alice'));
    expect(regle(constats, 'get')[0]).toMatchObject({ statut: 'refuse', fichier: 'solutions/exemple.yml' });
  });
  it('un tiers sans code avec get : identité a_juger, get refusé', async () => {
    const constats = await verifierSolution(appli({ auteurs: ['alice'] }), pr('Alice'));
    expect(regle(constats, 'identite')[0].statut).toBe('a_juger');
    expect(regle(constats, 'get')[0].statut).toBe('refuse');
  });
  it('un tiers change get : refuse', async () => {
    const avant = fiche({ get: 'exemple' });
    const constats = await verifierSolution(fiche({ get: 'autre' }), pr('Alice', { avant }));
    expect(regle(constats, 'get')[0].statut).toBe('refuse');
  });
  it('un auteur retire code d’une fiche qui garde get : refuse', async () => {
    const avant = fiche({ get: 'exemple' });
    const { code, ...sansCode } = avant;
    const constats = await verifierSolution(sansCode, pr('Alice', { avant }));
    expect(regle(constats, 'get').map((c) => c.statut)).toEqual(['refuse']);
    expect(regle(constats, 'get')[0].message).toMatch(/dépôt de code ne se retire pas/);
  });
  it('kdelfour retire code d’une fiche de get : pas de refus', async () => {
    const avant = fiche({ auteurs: ['kdelfour'], get: 'exemple' });
    const { code, ...sansCode } = avant;
    expect(regle(await verifierSolution(sansCode, pr('kdelfour', { avant })), 'get')).toEqual([]);
  });
  it('un auteur modifie sa fiche sans toucher à get : pas de refus get', async () => {
    const avant = fiche({ get: 'exemple' });
    const constats = await verifierSolution(fiche({ get: 'exemple', phrase: 'q' }), pr('Alice', { avant }));
    expect(regle(constats, 'get')).toEqual([]);
  });
  it('sans auteurPr (construction de l’index) : aucun constat get', async () => {
    expect(regle(await verifierSolution(fiche({ get: 'x' }), contexte()), 'get')).toEqual([]);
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
  it('un co-auteur listé autre que l’auteur de la PR : a_juger, co-auteur nommé', async () => {
    const [c] = await identite(fiche({ auteurs: ['alice', 'bob'] }), contexte(pr('alice')));
    expect(c.statut).toBe('a_juger');
    expect(c.message).toContain('co-auteur non confirmé : bob');
  });
  it('plusieurs co-auteurs non confirmés : tous nommés', async () => {
    const [c] = await identite(fiche({ auteurs: ['bob', 'alice', 'kdelfour'] }), contexte(pr('alice')));
    expect(c.statut).toBe('a_juger');
    expect(c.message).toContain('co-auteur non confirmé : bob, kdelfour');
  });
  it('kdelfour ouvre la PR : ses co-auteurs ne sont pas à confirmer', async () => {
    const [c] = await identite(fiche({ auteurs: ['kdelfour', 'bob'] }), contexte(pr('kdelfour')));
    expect(c.statut).toBe('ok');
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
  it('un auteur qui se retire lui-même de la fiche : ok', async () => {
    const [c] = regle(await verifierSolution(fiche({ auteurs: ['bob'] }), { ...contexte({ auteurPr: { forge: 'github', login: 'alice' } }), avant: fiche({ auteurs: ['alice', 'bob'] }) }), 'identite');
    expect(c.statut).toBe('ok');
  });

  describe('auteurs changés', () => {
    const par = (login) => ({ auteurPr: { forge: 'github', login } });
    const changer = async (avantAuteurs, apresAuteurs, login) =>
      regle(await verifierSolution(fiche({ auteurs: apresAuteurs }), { ...contexte(par(login)), avant: fiche({ auteurs: avantAuteurs }) }), 'identite')[0];

    it('auteur ajouté : co-auteur non confirmé, a_juger', async () => {
      const c = await changer(['alice'], ['alice', 'bob'], 'alice');
      expect(c.statut).toBe('a_juger');
      expect(c.message).toContain('co-auteur non confirmé : bob');
    });
    it('auteur retiré par un autre : a_juger', async () => {
      const c = await changer(['alice', 'bob'], ['alice'], 'alice');
      expect(c.statut).toBe('a_juger');
      expect(c.message).toContain('auteur retiré : bob');
    });
    it('ajout et retrait : les deux nommés', async () => {
      const c = await changer(['alice', 'bob'], ['alice', 'kdelfour'], 'alice');
      expect(c.message).toContain('co-auteur non confirmé : kdelfour');
      expect(c.message).toContain('auteur retiré : bob');
    });
    it('kdelfour ajoute ou retire des auteurs : ok', async () => {
      expect((await changer(['alice'], ['alice', 'bob'], 'kdelfour')).statut).toBe('ok');
      expect((await changer(['alice', 'bob'], ['bob'], 'kdelfour')).statut).toBe('ok');
    });
    it('auteurs inchangés, ordre changé : ok', async () => {
      expect((await changer(['alice', 'bob'], ['bob', 'alice'], 'alice')).statut).toBe('ok');
    });
  });

  describe('code changé', () => {
    const nouveau = 'https://github.com/alice/autre';
    const alice = { auteurPr: { forge: 'github', login: 'alice' } };
    it('mainteneur du nouveau dépôt : ok, vérifié sur le nouveau dépôt', async () => {
      const estMainteneur = vi.fn(async () => ok(true));
      const ctx = contexte({ ...alice, forge: { estMainteneur } });
      const [c] = await identite(fiche({ code: nouveau }), ctx);
      expect(c.statut).toBe('ok');
      expect(ctx.forge).toHaveBeenCalledWith(nouveau);
      expect(estMainteneur).toHaveBeenCalledWith('alice');
    });
    it('non mainteneur du nouveau dépôt : a_juger', async () => {
      const [c] = await identite(fiche({ code: nouveau }), contexte({ ...alice, forge: { estMainteneur: async () => ok(false) } }));
      expect(c.statut).toBe('a_juger');
      expect(c.message).toContain('nouveau dépôt');
    });
    it('nouveau dépôt illisible : a_juger', async () => {
      const [c] = await identite(fiche({ code: nouveau }), contexte({ ...alice, forge: { estMainteneur: async () => echec('HTTP 403') } }));
      expect(c.statut).toBe('a_juger');
    });
    it('nouveau dépôt sur une autre forge : a_juger', async () => {
      const [c] = await identite(fiche({ code: 'https://codeberg.org/alice/exemple' }), contexte({ ...alice, forge: { type: 'codeberg' } }));
      expect(c.statut).toBe('a_juger');
    });
    it('kdelfour aussi est revérifié sur le nouveau dépôt', async () => {
      const estMainteneur = vi.fn(async () => ok(false));
      const [c] = await identite(fiche({ code: nouveau }), contexte({ auteurPr: { forge: 'github', login: 'kdelfour' }, forge: { estMainteneur } }));
      expect(c.statut).toBe('a_juger');
      expect(estMainteneur).toHaveBeenCalledWith('kdelfour');
    });
    it('un tiers reste a_juger sans appel à la forge', async () => {
      const estMainteneur = vi.fn(async () => ok(true));
      const [c] = await identite(fiche({ code: nouveau }), contexte({ auteurPr: { forge: 'github', login: 'mallory' }, forge: { estMainteneur } }));
      expect(c.statut).toBe('a_juger');
      expect(estMainteneur).not.toHaveBeenCalled();
    });
  });
});

describe('sans auteurPr', () => {
  it('aucun constat identite', async () => {
    const constats = await verifierSolution(fiche(), contexte());
    expect(regle(constats, 'identite')).toEqual([]);
    expect(regle(await verifierSolution(fiche(), contexte({ avant: fiche() })), 'identite')).toEqual([]);
  });
});

describe('identité résolue sur la base', () => {
  const attaque = new Map([
    ['alice', { id: 'alice', forge: 'github', identifiant: 'mallory' }],
  ]);
  const base = new Map([['alice', { id: 'alice', forge: 'github', identifiant: 'alice' }]]);
  it('fiche modifiée : contributeur réécrit par la PR, a_juger', async () => {
    const ctx = contexte({ contributeurs: attaque, contributeursAvant: base, auteurPr: { forge: 'github', login: 'mallory' }, avant: fiche() });
    const [c] = regle(await verifierSolution(fiche(), ctx), 'identite');
    expect(c.statut).toBe('a_juger');
  });
  it('fiche modifiée : l’auteur légitime reste ok', async () => {
    const ctx = contexte({ contributeurs: attaque, contributeursAvant: base, auteurPr: { forge: 'github', login: 'alice' }, avant: fiche() });
    expect(regle(await verifierSolution(fiche(), ctx), 'identite')[0].statut).toBe('ok');
  });
  it('retrait : contributeur réécrit par la PR, a_juger', () => {
    const ctx = contexte({ contributeurs: attaque, contributeursAvant: base, auteurPr: { forge: 'github', login: 'mallory' } });
    expect(verifierRetrait(fiche(), ctx)[0].statut).toBe('a_juger');
  });
});

describe('verifierContributeur', () => {
  const alice = { id: 'alice', forge: 'github', identifiant: 'alice' };
  const mallory = { id: 'alice', forge: 'github', identifiant: 'mallory' };
  const ctx = (login) => contexte({ auteurPr: { forge: 'github', login } });
  it('nouveau fichier ouvert par son titulaire, sans casse : ok', () => {
    const [c] = verifierContributeur(undefined, alice, ctx('ALICE'));
    expect(c).toMatchObject({ fichier: 'contributeurs/alice.yml', regle: 'identite', statut: 'ok' });
  });
  it('nouveau fichier ouvert par kdelfour : ok', () => expect(verifierContributeur(undefined, alice, ctx('kdelfour'))[0].statut).toBe('ok'));
  it('nouveau fichier ouvert par un autre compte : a_juger', () => {
    const [c] = verifierContributeur(undefined, alice, ctx('n-importe-qui'));
    expect(c).toMatchObject({ fichier: 'contributeurs/alice.yml', regle: 'identite', statut: 'a_juger' });
  });
  it.each(['gitlab', 'codeberg', 'autre'])('nouveau fichier forge: %s, même identifiant : a_juger', (forge) => {
    expect(verifierContributeur(undefined, { ...alice, forge }, ctx('alice'))[0].statut).toBe('a_juger');
  });
  it('modifié par lui-même : ok', () => expect(verifierContributeur(alice, { ...alice, nom: 'x' }, ctx('Alice'))[0].statut).toBe('ok'));
  it('modifié par kdelfour : ok', () => expect(verifierContributeur(alice, mallory, ctx('kdelfour'))[0].statut).toBe('ok'));
  it('supprimé par lui-même : ok', () => expect(verifierContributeur(alice, undefined, ctx('alice'))[0].statut).toBe('ok'));
  it('attaque : changer l’identifiant pour le sien, a_juger', () => {
    const [c] = verifierContributeur(alice, mallory, ctx('mallory'));
    expect(c.statut).toBe('a_juger');
    expect(c.message).toContain('Seul alice peut modifier sa fiche contributeur');
  });
  it('supprimé par un tiers : a_juger', () => expect(verifierContributeur(alice, undefined, ctx('mallory'))[0].statut).toBe('a_juger'));
  it('sans auteurPr : aucun constat', () => expect(verifierContributeur(alice, mallory, contexte())).toEqual([]));
  it('ni avant ni après : aucun constat', () => expect(verifierContributeur(undefined, undefined, ctx('alice'))).toEqual([]));
});

describe('verifierRetrait', () => {
  it('sans auteurPr : aucun constat', () => expect(verifierRetrait(fiche(), contexte())).toEqual([]));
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
  it.each([405, 501, 403, 400])('HEAD répond %i : repli sur GET', async (code) => {
    const chercher = vi.fn(async (url, o) => new Response(null, { status: o.method === 'HEAD' ? code : 200 }));
    const liens = regle(await lancer(chercher), 'liens');
    expect(liens.every((c) => c.statut === 'ok')).toBe(true);
    const methodes = chercher.mock.calls.map((a) => a[1].method);
    expect(methodes.filter((m) => m === 'GET')).toHaveLength(2);
  });
  it('délai dépassé : a_juger', async () => {
    const chercher = vi.fn(async () => { throw new DOMException('timeout', 'TimeoutError'); });
    const liens = regle(await lancer(chercher), 'liens');
    expect(liens.every((c) => c.statut === 'a_juger' && c.message.includes('délai dépassé'))).toBe(true);
  });
  it('URLs dédoublonnées', async () => {
    const chercher = vi.fn(async () => new Response(null, { status: 200 }));
    const g = fiche({ liens: { page: fiche().code } });
    const liens = regle(await verifierSolution(g, contexte({ verifierLiens: true, fetch: chercher })), 'liens');
    expect(liens).toHaveLength(1);
    expect(chercher).toHaveBeenCalledTimes(1);
  });
  it('le corps des réponses est libéré', async () => {
    const annuler = vi.fn(async () => {});
    const chercher = vi.fn(async () => ({ status: 200, headers: new Headers(), body: { cancel: annuler } }));
    await lancer(chercher);
    expect(annuler).toHaveBeenCalled();
  });
});

describe('liens : protection contre les requêtes vers le réseau interne', () => {
  const f = fiche({ code: undefined, nature: 'oeuvre', licence: 'CC0-1.0', plateformes: undefined, formats: ['pdf'], liens: { site: 'https://exemple.example.org/' } });
  const lancer = (chercher, resoudre = publique, g = f) =>
    verifierSolution(g, contexte({ verifierLiens: true, fetch: chercher, resoudre }));
  const reponse = (status, location) => new Response(null, { status, headers: location ? { location } : {} });

  it('http refusé sans requête', async () => {
    const chercher = vi.fn();
    const [c] = regle(await lancer(chercher, publique, { ...f, liens: { site: 'http://exemple.example.org/' } }), 'liens');
    expect(c.statut).toBe('a_juger');
    expect(chercher).not.toHaveBeenCalled();
  });
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '224.0.0.1', '255.255.255.255', '240.0.0.1', '198.18.0.1', '192.0.2.1',
    '64:ff9b::7f00:1', '64:ff9b::808:808', '64:ff9b:1::1', '2002:7f00:1::', '2002:808:808::', '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '::7f00:1', '::a00:1', '::ffff:c0a8:1', '::ffff:192.168.0.1', '::ffff:0:127.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1',
  ])('adresse %s : a_juger sans requête', async (address) => {
    const chercher = vi.fn();
    const [c] = regle(await lancer(chercher, async () => [{ address, family: address.includes(':') ? 6 : 4 }]), 'liens');
    expect(c.statut).toBe('a_juger');
    expect(c.message).toContain('adresse non publique');
    expect(chercher).not.toHaveBeenCalled();
  });
  it.each(['8.8.8.8', '2606:4700:4700::1111', '::ffff:8.8.8.8'])('adresse publique %s : requête faite', async (address) => {
    const chercher = vi.fn(async () => reponse(200));
    const [c] = regle(await lancer(chercher, async () => [{ address, family: address.includes(':') ? 6 : 4 }]), 'liens');
    expect(c.statut).toBe('ok');
  });
  it('une seule adresse non publique parmi plusieurs suffit', async () => {
    const chercher = vi.fn();
    const [c] = regle(await lancer(chercher, async () => [{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.1', family: 4 }]), 'liens');
    expect(c.statut).toBe('a_juger');
    expect(chercher).not.toHaveBeenCalled();
  });
  it('résolution en échec : a_juger', async () => {
    const chercher = vi.fn();
    const [c] = regle(await lancer(chercher, async () => { throw new Error('ENOTFOUND'); }), 'liens');
    expect(c.statut).toBe('a_juger');
    expect(chercher).not.toHaveBeenCalled();
  });
  it('adresse IP littérale privée : a_juger', async () => {
    const chercher = vi.fn();
    const [c] = regle(await lancer(chercher, publique, { ...f, liens: { site: 'https://127.0.0.1/' } }), 'liens');
    expect(c.statut).toBe('a_juger');
    expect(chercher).not.toHaveBeenCalled();
  });
  it('le dispatcher épinglé est transmis à fetch', async () => {
    const chercher = vi.fn(async () => reponse(200));
    await lancer(chercher);
    expect(chercher.mock.calls[0][1].dispatcher).toBe(dispatcheur);
  });
  it('délai global aussi pour la résolution DNS', async () => {
    const chercher = vi.fn();
    const resoudre = () => new Promise(() => {});
    const [c] = regle(await verifierSolution(f, contexte({ verifierLiens: true, fetch: chercher, resoudre, delaiTotalMs: 30 })), 'liens');
    expect(c.statut).toBe('a_juger');
    expect(c.message).toContain('délai dépassé');
    expect(chercher).not.toHaveBeenCalled();
  });
  it('délai global par lien, redirections comprises', async () => {
    let n = 0;
    const chercher = vi.fn(async (url, o) => {
      await new Promise((r) => setTimeout(r, 25));
      o.signal.throwIfAborted();
      return reponse(302, `https://exemple.example.org/${++n}`);
    });
    const [c] = regle(await verifierSolution(f, contexte({ verifierLiens: true, fetch: chercher, delaiTotalMs: 40 })), 'liens');
    expect(c.statut).toBe('a_juger');
    expect(c.message).toContain('délai dépassé');
    expect(chercher.mock.calls.length).toBeLessThan(4);
  });
  it('redirections non suivies automatiquement', async () => {
    const chercher = vi.fn(async () => reponse(200));
    await lancer(chercher);
    expect(chercher.mock.calls[0][1].redirect).toBe('manual');
  });
  it('redirection vers une cible publique : suivie', async () => {
    const chercher = vi.fn(async (url) => (url === 'https://exemple.example.org/' ? reponse(301, 'https://autre.example.org/x') : reponse(200)));
    const [c] = regle(await lancer(chercher), 'liens');
    expect(c.statut).toBe('ok');
    expect(chercher.mock.calls.map((a) => a[0])).toContain('https://autre.example.org/x');
  });
  it('redirection vers une adresse privée : a_juger, cible non requêtée', async () => {
    const chercher = vi.fn(async () => reponse(302, 'https://interne.example.org/'));
    const resoudre = async (h) => [{ address: h === 'interne.example.org' ? '10.0.0.5' : '93.184.216.34', family: 4 }];
    const [c] = regle(await lancer(chercher, resoudre), 'liens');
    expect(c.statut).toBe('a_juger');
    expect(chercher).toHaveBeenCalledTimes(1);
  });
  it('redirection vers http : a_juger', async () => {
    const chercher = vi.fn(async () => reponse(302, 'http://exemple.example.org/'));
    expect(regle(await lancer(chercher), 'liens')[0].statut).toBe('a_juger');
    expect(chercher).toHaveBeenCalledTimes(1);
  });
  it('au plus 3 redirections', async () => {
    let n = 0;
    const chercher = vi.fn(async () => reponse(302, `https://exemple.example.org/${++n}`));
    const [c] = regle(await lancer(chercher), 'liens');
    expect(c.statut).toBe('a_juger');
    expect(chercher).toHaveBeenCalledTimes(4);
  });
});

describe('résolution épinglée (connect.lookup)', () => {
  const lister = (adresses) => async () => adresses;
  const appeler = (lookup, options = {}) => new Promise((resolve) => lookup('hote.example.org', options, (...a) => resolve(a)));

  it('ne garde que les adresses publiques', async () => {
    const lookup = creerLookupPublic(lister([{ address: '10.0.0.1', family: 4 }, { address: '8.8.8.8', family: 4 }]));
    const [err, liste] = await appeler(lookup, { all: true });
    expect(err).toBeNull();
    expect(liste).toEqual([{ address: '8.8.8.8', family: 4 }]);
  });
  it('forme sans all : une adresse et sa famille', async () => {
    const lookup = creerLookupPublic(lister([{ address: '8.8.8.8', family: 4 }]));
    expect(await appeler(lookup)).toEqual([null, '8.8.8.8', 4]);
  });
  it('échoue si aucune adresse n’est publique', async () => {
    const lookup = creerLookupPublic(lister([{ address: '127.0.0.1', family: 4 }, { address: '::ffff:10.0.0.1', family: 6 }]));
    const [err] = await appeler(lookup, { all: true });
    expect(err.message).toContain('adresse non publique');
  });
  it('échoue si la résolution échoue', async () => {
    const lookup = creerLookupPublic(async () => { throw new Error('ENOTFOUND'); });
    const [err] = await appeler(lookup, { all: true });
    expect(err).toBeInstanceOf(Error);
  });
  it('fetch injecté sans dispatcher : rien de plus ne lui est passé', async () => {
    const chercher = vi.fn(async () => new Response(null, { status: 200 }));
    const { dispatcher, ...sansDispatcher } = contexte({ verifierLiens: true, fetch: chercher });
    await verifierSolution(sansLiens({ site: 'https://exemple.example.org/' }), sansDispatcher);
    expect(chercher.mock.calls[0][1].dispatcher).toBeUndefined();
  });
});

const sansLiens = (liens) => fiche({ code: undefined, nature: 'oeuvre', licence: 'CC0-1.0', plateformes: undefined, formats: ['pdf'], liens });

describe('intégration : vrai serveur local, fetch et Agent d’undici', () => {
  let serveur;
  let connexions;
  const demarrer = async () => {
    connexions = 0;
    serveur = createServer((req, res) => res.end('ok'));
    serveur.on('connection', () => { connexions += 1; });
    await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
    return serveur.address().port;
  };
  afterEach(async () => {
    await new Promise((r) => (serveur ? serveur.close(r) : r()));
    serveur = undefined;
    await fermerReseau();
    vi.restoreAllMocks();
  });
  // La pré-vérification est trompée (adresse publique factice) : seul le lookup filtrant de l’Agent protège.
  const verifier = (port) => {
    const { fetch: _f, dispatcher: _d, ...ctx } = contexte({ verifierLiens: true });
    return verifierSolution(sansLiens({ site: `https://localhost:${port}/` }), ctx);
  };

  it('le lookup filtrant de l’Agent refuse 127.0.0.1 : a_juger, aucune connexion', async () => {
    const port = await demarrer();
    const [c] = regle(await verifier(port), 'liens');
    expect(c.statut).toBe('a_juger');
    expect(c.message).toContain('adresse non publique');
    expect(connexions).toBe(0);
  });

  it('le fetch d’undici passé dans le contexte reçoit aussi l’Agent filtrant', async () => {
    const port = await demarrer();
    const { dispatcher: _d, ...ctx } = contexte({ verifierLiens: true, fetch: fetchUndici });
    const [c] = regle(await verifierSolution(sansLiens({ site: `https://localhost:${port}/` }), ctx), 'liens');
    expect(c.message).toContain('adresse non publique');
    expect(connexions).toBe(0);
  });

  it('fermerReseau ferme l’Agent par défaut, et un nouveau est recréé ensuite', async () => {
    const fermer = vi.spyOn(Agent.prototype, 'close');
    const port = await demarrer();
    await verifier(port);
    await fermerReseau();
    expect(fermer).toHaveBeenCalled();
    const appels = fermer.mock.calls.length;
    await fermerReseau();
    expect(fermer).toHaveBeenCalledTimes(appels);
    const [c] = regle(await verifier(port), 'liens');
    expect(c.message).toContain('adresse non publique');
  });
});

describe('résolution épinglée (connect.lookup)', () => {
  const lister = (adresses) => async () => adresses;
  const appeler = (lookup, options = {}) => new Promise((resolve) => lookup('hote.example.org', options, (...a) => resolve(a)));

  it('ne garde que les adresses publiques', async () => {
    const lookup = creerLookupPublic(lister([{ address: '10.0.0.1', family: 4 }, { address: '8.8.8.8', family: 4 }]));
    const [err, liste] = await appeler(lookup, { all: true });
    expect(err).toBeNull();
    expect(liste).toEqual([{ address: '8.8.8.8', family: 4 }]);
  });
  it('forme sans all : une adresse et sa famille', async () => {
    const lookup = creerLookupPublic(lister([{ address: '8.8.8.8', family: 4 }]));
    expect(await appeler(lookup)).toEqual([null, '8.8.8.8', 4]);
  });
  it('échoue si aucune adresse n’est publique', async () => {
    const lookup = creerLookupPublic(lister([{ address: '127.0.0.1', family: 4 }, { address: '::ffff:10.0.0.1', family: 6 }]));
    const [err] = await appeler(lookup, { all: true });
    expect(err.message).toContain('adresse non publique');
  });
  it('échoue si la résolution échoue', async () => {
    const lookup = creerLookupPublic(async () => { throw new Error('ENOTFOUND'); });
    const [err] = await appeler(lookup, { all: true });
    expect(err).toBeInstanceOf(Error);
  });
});
