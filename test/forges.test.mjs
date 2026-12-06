import { describe, expect, it, vi } from 'vitest';
import { clientForge } from '../src/forges.mjs';

/** fetch factice : routes = { 'https://…': statut | corps | fonction } */
function faux(routes) {
  const appels = [];
  const f = vi.fn(async (url, opts) => {
    appels.push({ url, opts });
    const r = routes[url];
    if (r === undefined) return new Response('{}', { status: 404 });
    if (typeof r === 'function') return r();
    if (typeof r === 'number') return new Response(null, { status: r });
    return new Response(JSON.stringify(r), { status: 200 });
  });
  f.appels = appels;
  return f;
}

const GH = 'https://api.github.com/repos/arcade-d/shardfall';

describe('reconnaissance de l’adresse', () => {
  it.each([
    ['https://github.com/arcade-d/shardfall', 'github', 'arcade-d/shardfall'],
    ['https://github.com/arcade-d/shardfall.git', 'github', 'arcade-d/shardfall'],
    ['https://github.com/arcade-d/shardfall/', 'github', 'arcade-d/shardfall'],
    ['https://gitlab.com/a/b/c', 'gitlab', 'a/b/c'],
    ['https://codeberg.org/a/b', 'codeberg', 'a/b'],
    ['https://git.exemple.fr/a/b', 'autre', 'a/b'],
    ['https://github.com/a/b/tree/main', 'github', 'a/b'],
    ['https://codeberg.org/a/b/src/branch/main', 'codeberg', 'a/b'],
    ['https://gitlab.com/g/s/p/-/tree/main', 'gitlab', 'g/s/p'],
    ['https://gitlab.com/g/s/p.git', 'gitlab', 'g/s/p'],
  ])('%s', (url, type, depot) => {
    const f = clientForge(url, { fetch: faux({}) });
    expect(f.type).toBe(type);
    expect(f.depot).toBe(depot);
  });
});

describe('GitHub', () => {
  const url = 'https://github.com/arcade-d/shardfall';

  it('lit la licence SPDX', async () => {
    const f = faux({ [GH]: { license: { spdx_id: 'MIT' } } });
    expect(await clientForge(url, { fetch: f }).licence()).toEqual({ ok: true, valeur: 'MIT' });
  });

  it.each([[{ license: { spdx_id: 'NOASSERTION' } }], [{ license: null }], [{}]])(
    'NOASSERTION ou absent donne null (%j)',
    async (corps) => {
      const f = faux({ [GH]: corps });
      expect(await clientForge(url, { fetch: f }).licence()).toEqual({ ok: true, valeur: null });
    },
  );

  it('lit le propriétaire', async () => {
    const f = faux({ [GH]: { owner: { login: 'arcade-d' } } });
    expect(await clientForge(url, { fetch: f }).proprietaire()).toEqual({ ok: true, valeur: 'arcade-d' });
  });

  it('envoie le jeton en Authorization, jamais dans l’adresse', async () => {
    const f = faux({ [GH]: { license: { spdx_id: 'MIT' } } });
    await clientForge(url, { fetch: f, jetons: { github: 'sekret' } }).licence();
    expect(f.appels[0].opts.headers.Authorization).toBe('Bearer sekret');
    expect(f.appels[0].url).not.toContain('sekret');
  });

  it('sans jeton, pas d’Authorization', async () => {
    const f = faux({ [GH]: {} });
    await clientForge(url, { fetch: f }).licence();
    expect(f.appels[0].opts.headers.Authorization).toBeUndefined();
  });

  describe('estMainteneur', () => {
    const membre = 'https://api.github.com/orgs/arcade-d/public_members/Alice';
    const contrib = `${GH}/contributors?per_page=100`;

    it('vrai pour le propriétaire, sans casse', async () => {
      const f = faux({});
      const r = await clientForge(url, { fetch: f }).estMainteneur('ARCADE-D');
      expect(r).toEqual({ ok: true, valeur: true });
      expect(f).not.toHaveBeenCalled();
    });

    it('vrai pour un membre public de l’organisation', async () => {
      const f = faux({ [membre]: 204 });
      expect(await clientForge(url, { fetch: f }).estMainteneur('Alice')).toEqual({ ok: true, valeur: true });
    });

    it('vrai pour un contributeur, sans casse', async () => {
      const f = faux({ [membre]: 404, [contrib]: [{ login: 'alice' }] });
      expect(await clientForge(url, { fetch: f }).estMainteneur('Alice')).toEqual({ ok: true, valeur: true });
    });

    it('faux pour un inconnu', async () => {
      const f = faux({ [membre]: 404, [contrib]: [{ login: 'bob' }] });
      expect(await clientForge(url, { fetch: f }).estMainteneur('Alice')).toEqual({ ok: true, valeur: false });
    });

    it('dépôt vide (204 sur contributors) : faux', async () => {
      const f = faux({ [membre]: 404, [contrib]: 204 });
      expect(await clientForge(url, { fetch: f }).estMainteneur('Alice')).toEqual({ ok: true, valeur: false });
    });

    it.each([403, 429])('HTTP %i sur public_members : ok false', async (code) => {
      const f = faux({ [membre]: code });
      const r = await clientForge(url, { fetch: f }).estMainteneur('Alice');
      expect(r.ok).toBe(false);
      expect(r.raison).toContain(String(code));
    });

    it('échec de lecture : ok false', async () => {
      const f = faux({ [membre]: 404, [contrib]: 403 });
      const r = await clientForge(url, { fetch: f }).estMainteneur('Alice');
      expect(r.ok).toBe(false);
      expect(r.raison).toContain('403');
    });
  });
});

describe('fichiersRacine (repli quand la licence est NOASSERTION)', () => {
  const url = 'https://github.com/arcade-d/shardfall';
  const contenus = `${GH}/contents/`;

  it('GitHub : noms des fichiers à la racine, dossiers exclus', async () => {
    const f = faux({ [contenus]: [{ name: 'LICENSE-MIT', type: 'file' }, { name: 'LICENSE-APACHE', type: 'file' }, { name: 'src', type: 'dir' }] });
    expect(await clientForge(url, { fetch: f }).fichiersRacine()).toEqual({ ok: true, valeur: ['LICENSE-MIT', 'LICENSE-APACHE'] });
    expect(f.appels[0].url).toBe(contenus);
  });
  it('envoie le jeton', async () => {
    const f = faux({ [contenus]: [] });
    await clientForge(url, { fetch: f, jetons: { github: 'sekret' } }).fichiersRacine();
    expect(f.appels[0].opts.headers.Authorization).toBe('Bearer sekret');
  });
  it('réponse qui n’est pas une liste : ok false', async () => {
    const r = await clientForge(url, { fetch: faux({ [contenus]: { message: 'x' } }) }).fichiersRacine();
    expect(r.ok).toBe(false);
    expect(r.raison).toContain('GitHub');
  });
  it.each([403, 404, 500])('HTTP %i : ok false', async (code) => {
    const r = await clientForge(url, { fetch: faux({ [contenus]: code }) }).fichiersRacine();
    expect(r).toEqual({ ok: false, raison: `GitHub : HTTP ${code}` });
  });
  it('erreur réseau : pas d’exception', async () => {
    const f = vi.fn(async () => { throw new TypeError('fetch failed'); });
    expect(await clientForge(url, { fetch: f }).fichiersRacine()).toEqual({ ok: false, raison: 'GitHub : injoignable' });
  });
  it.each(['https://gitlab.com/a/b', 'https://codeberg.org/a/b', 'https://git.exemple.fr/a/b'])('%s : non lisible, sans appel réseau', async (u) => {
    const f = faux({});
    expect((await clientForge(u, { fetch: f }).fichiersRacine()).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('fichierTexte (contenu d’un fichier de licence)', () => {
  const url = 'https://github.com/arcade-d/shardfall';
  const adresse = (nom) => `${GH}/contents/${encodeURIComponent(nom)}`;
  const base64 = (t) => Buffer.from(t, 'utf8').toString('base64').replace(/(.{60})/g, '$1\n');

  it('GitHub : contenu décodé (base64 coupé en lignes)', async () => {
    const texte = 'MIT License\n\nPermission is hereby granted, free of charge, à tous.\n';
    const f = faux({ [adresse('LICENSE-MIT')]: { type: 'file', encoding: 'base64', size: texte.length, content: base64(texte) } });
    expect(await clientForge(url, { fetch: f }).fichierTexte('LICENSE-MIT')).toEqual({ ok: true, valeur: texte });
  });
  it('nom encodé dans l’adresse', async () => {
    const f = faux({});
    await clientForge(url, { fetch: f }).fichierTexte('LICENSE MIT?x');
    expect(f.appels[0].url).toBe(`${GH}/contents/LICENSE%20MIT%3Fx`);
  });
  it('fichier trop gros : ok false, sans décoder', async () => {
    const f = faux({ [adresse('COPYING')]: { type: 'file', encoding: 'base64', size: 200_000, content: '' } });
    const r = await clientForge(url, { fetch: f }).fichierTexte('COPYING');
    expect(r.ok).toBe(false);
    expect(r.raison).toContain('trop gros');
  });
  it.each([[{ type: 'dir' }], [{ type: 'file', encoding: 'none', size: 10 }], [[]]])('réponse inattendue (%j) : ok false', async (corps) => {
    const r = await clientForge(url, { fetch: faux({ [adresse('LICENSE')]: corps }) }).fichierTexte('LICENSE');
    expect(r.ok).toBe(false);
  });
  it('404 : ok false', async () => {
    expect(await clientForge(url, { fetch: faux({}) }).fichierTexte('LICENSE')).toEqual({ ok: false, raison: 'GitHub : HTTP 404' });
  });
  it('erreur réseau : pas d’exception', async () => {
    const f = vi.fn(async () => { throw new TypeError('fetch failed'); });
    expect(await clientForge(url, { fetch: f }).fichierTexte('LICENSE')).toEqual({ ok: false, raison: 'GitHub : injoignable' });
  });
  it.each(['https://gitlab.com/a/b', 'https://codeberg.org/a/b', 'https://git.exemple.fr/a/b'])('%s : non lisible, sans appel réseau', async (u) => {
    const f = faux({});
    expect((await clientForge(u, { fetch: f }).fichierTexte('LICENSE')).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('GitLab', () => {
  const api = 'https://gitlab.com/api/v4/projects/a%2Fb%2Fc?license=true';
  const url = 'https://gitlab.com/a/b/c';

  it('traduit la clé en SPDX', async () => {
    const f = faux({ [api]: { license: { key: 'apache-2.0' } } });
    expect(await clientForge(url, { fetch: f }).licence()).toEqual({ ok: true, valeur: 'Apache-2.0' });
  });

  it('clé inconnue : ok false', async () => {
    const f = faux({ [api]: { license: { key: 'wtfpl' } } });
    expect((await clientForge(url, { fetch: f }).licence()).ok).toBe(false);
  });

  const brut = 'https://gitlab.com/api/v4/projects/a%2Fb%2Fc';

  it('estMainteneur : vrai pour le propriétaire d’un espace personnel, sans casse', async () => {
    const f = faux({ [brut]: { namespace: { kind: 'user', path: 'Alice' } } });
    expect(await clientForge(url, { fetch: f }).estMainteneur('alice')).toEqual({ ok: true, valeur: true });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('estMainteneur : à juger pour un groupe ou un autre login', async () => {
    const groupe = faux({ [brut]: { namespace: { kind: 'group', path: 'alice' } } });
    expect((await clientForge(url, { fetch: groupe }).estMainteneur('alice')).ok).toBe(false);
    const autre = faux({ [brut]: { namespace: { kind: 'user', path: 'bob' } } });
    expect((await clientForge(url, { fetch: autre }).estMainteneur('alice')).ok).toBe(false);
  });

  it.each([403, 429])('HTTP %i : ok false nommant GitLab', async (code) => {
    const r = await clientForge(url, { fetch: faux({ [api]: code, [brut]: code }) }).licence();
    expect(r.ok).toBe(false);
    expect(r.raison).toContain('GitLab');
    expect(r.raison).toContain(String(code));
    const m = await clientForge(url, { fetch: faux({ [brut]: code }) }).estMainteneur('x');
    expect(m.raison).toContain(String(code));
  });

  it('lit le propriétaire (espace de noms)', async () => {
    const f = faux({ 'https://gitlab.com/api/v4/projects/a%2Fb%2Fc': { namespace: { full_path: 'a/b' } } });
    expect(await clientForge(url, { fetch: f }).proprietaire()).toEqual({ ok: true, valeur: 'a/b' });
  });
});

describe('Codeberg', () => {
  const url = 'https://codeberg.org/a/b';

  it('licence non lisible', async () => {
    expect(await clientForge(url, { fetch: faux({}) }).licence()).toEqual({
      ok: false,
      raison: 'licence non lisible sur Codeberg',
    });
  });

  const repo = 'https://codeberg.org/api/v1/repos/a/b';

  it('estMainteneur : vrai pour le propriétaire, sans casse ; sinon à juger', async () => {
    const f = faux({ [repo]: { owner: { login: 'Alice' } } });
    const c = clientForge(url, { fetch: f });
    expect(await c.estMainteneur('alice')).toEqual({ ok: true, valeur: true });
    expect((await c.estMainteneur('bob')).ok).toBe(false);
  });

  it.each([403, 429])('HTTP %i : ok false nommant Codeberg', async (code) => {
    const r = await clientForge(url, { fetch: faux({ [repo]: code }) }).proprietaire();
    expect(r.ok).toBe(false);
    expect(r.raison).toContain('Codeberg');
    expect(r.raison).toContain(String(code));
  });

  it('lit le propriétaire', async () => {
    const f = faux({ 'https://codeberg.org/api/v1/repos/a/b': { owner: { login: 'a' } } });
    expect(await clientForge(url, { fetch: f }).proprietaire()).toEqual({ ok: true, valeur: 'a' });
  });
});

describe('forge autre', () => {
  it('toutes les lectures échouent sans appel réseau', async () => {
    const f = faux({});
    const c = clientForge('https://git.exemple.fr/a/b', { fetch: f });
    expect((await c.licence()).ok).toBe(false);
    expect((await c.proprietaire()).ok).toBe(false);
    expect((await c.estMainteneur('x')).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('pannes', () => {
  const url = 'https://github.com/arcade-d/shardfall';

  it.each([403, 429, 500])('HTTP %i nomme la forge et le code', async (code) => {
    const r = await clientForge(url, { fetch: faux({ [GH]: code }) }).licence();
    expect(r.ok).toBe(false);
    expect(r.raison).toContain('GitHub');
    expect(r.raison).toContain(String(code));
  });

  it('404 sur le dépôt : ok false', async () => {
    const r = await clientForge(url, { fetch: faux({}) }).licence();
    expect(r).toEqual({ ok: false, raison: 'GitHub : HTTP 404' });
  });

  it('JSON invalide', async () => {
    const f = faux({ [GH]: () => new Response('<html>', { status: 200 }) });
    const r = await clientForge(url, { fetch: f }).licence();
    expect(r.ok).toBe(false);
    expect(r.raison).toContain('GitHub');
    expect(r.raison).toContain('200');
  });

  it('délai dépassé', async () => {
    const f = vi.fn((u, { signal }) =>
      new Promise((_, rejet) => signal.addEventListener('abort', () => rejet(signal.reason))),
    );
    const r = await clientForge(url, { fetch: f, delaiMs: 20 }).licence();
    expect(r.ok).toBe(false);
    expect(r.raison).toContain('délai dépassé');
    expect(r.raison).toContain('GitHub');
  });

  it('délai dépassé pendant la lecture du corps', async () => {
    const f = vi.fn(async (u, { signal }) => {
      const corps = new ReadableStream({
        start(ctrl) {
          signal.addEventListener('abort', () => ctrl.error(signal.reason));
        },
      });
      return new Response(corps, { status: 200 });
    });
    const r = await clientForge(url, { fetch: f, delaiMs: 20 }).licence();
    expect(r.ok).toBe(false);
    expect(r.raison).toContain('délai dépassé');
  });

  it('erreur réseau : pas d’exception', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const r = await clientForge(url, { fetch: f }).proprietaire();
    expect(r).toEqual({ ok: false, raison: 'GitHub : injoignable' });
  });
});
