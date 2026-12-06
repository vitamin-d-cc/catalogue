const SPDX_GITLAB = {
  mit: 'MIT',
  'apache-2.0': 'Apache-2.0',
  'gpl-3.0': 'GPL-3.0-only',
  'agpl-3.0': 'AGPL-3.0-only',
  'lgpl-3.0': 'LGPL-3.0-only',
  'mpl-2.0': 'MPL-2.0',
  'bsd-3-clause': 'BSD-3-Clause',
  'bsd-2-clause': 'BSD-2-Clause',
  unlicense: 'Unlicense',
};

const NOMS = { github: 'GitHub', gitlab: 'GitLab', codeberg: 'Codeberg' };

const ok = (valeur) => ({ ok: true, valeur });
const echec = (raison) => ({ ok: false, raison });

/** Reconnaît la forge et le chemin du dépôt (« propriétaire/nom ») depuis une adresse. */
function analyser(url) {
  let adresse;
  try {
    adresse = new URL(url);
  } catch {
    return { type: 'autre', depot: String(url) };
  }
  const depot = adresse.pathname
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '');
  const hote = adresse.hostname.toLowerCase().replace(/^www\./, '');
  if (hote === 'github.com') return { type: 'github', depot };
  if (hote === 'gitlab.com') return { type: 'gitlab', depot };
  if (hote === 'codeberg.org') return { type: 'codeberg', depot };
  return { type: 'autre', depot };
}

/**
 * Client de lecture d'une forge. Ne lève jamais : toute erreur devient
 * { ok: false, raison }, que l'appelant traduit en « à juger ».
 */
export function clientForge(url, { fetch: chercher, jetons = {}, delaiMs = 8000 } = {}) {
  const { type, depot } = analyser(url);
  const forge = NOMS[type];

  /** GET sur la forge ; renvoie { ok, statut, corps } ou { ok: false, raison }. */
  async function lire(adresse, { json = true } = {}) {
    const entetes = { Accept: 'application/json', 'User-Agent': 'catalogue-vitamin-d' };
    if (type === 'github' && jetons.github) entetes.Authorization = `Bearer ${jetons.github}`;
    if (type === 'gitlab' && jetons.gitlab) entetes['PRIVATE-TOKEN'] = jetons.gitlab;
    let reponse;
    try {
      reponse = await chercher(adresse, { headers: entetes, signal: AbortSignal.timeout(delaiMs) });
    } catch (e) {
      const delai = e?.name === 'TimeoutError' || e?.name === 'AbortError';
      return echec(delai ? `${forge} : délai dépassé (${delaiMs} ms)` : `${forge} : injoignable`);
    }
    if (reponse.status === 204) return { ok: true, statut: 204 };
    if (reponse.status === 404) return { ok: true, statut: 404 };
    if (reponse.status < 200 || reponse.status >= 300) {
      return echec(`${forge} : HTTP ${reponse.status}`);
    }
    if (!json) return { ok: true, statut: reponse.status };
    try {
      return { ok: true, statut: reponse.status, corps: await reponse.json() };
    } catch {
      return echec(`${forge} : réponse JSON invalide (HTTP ${reponse.status})`);
    }
  }

  /** Lit un dépôt ; un 404 est une erreur ici. */
  async function lireDepot(adresse) {
    const r = await lire(adresse);
    if (r.ok && r.statut !== 200) return echec(`${forge} : HTTP ${r.statut}`);
    return r;
  }

  const api = {
    github: `https://api.github.com/repos/${depot}`,
    gitlab: `https://gitlab.com/api/v4/projects/${encodeURIComponent(depot)}`,
    codeberg: `https://codeberg.org/api/v1/repos/${depot}`,
  }[type];

  const indisponible = (quoi) => async () =>
    echec(type === 'autre' ? `forge non reconnue : ${quoi} non lisible` : `${quoi} non lisible sur ${forge}`);

  async function licence() {
    if (type === 'github') {
      const r = await lireDepot(api);
      if (!r.ok) return r;
      const id = r.corps?.license?.spdx_id;
      return ok(!id || id === 'NOASSERTION' ? null : id);
    }
    if (type === 'gitlab') {
      const r = await lireDepot(`${api}?license=true`);
      if (!r.ok) return r;
      const cle = r.corps?.license?.key;
      if (!cle) return ok(null);
      const spdx = SPDX_GITLAB[cle];
      return spdx ? ok(spdx) : echec(`GitLab : licence « ${cle} » inconnue`);
    }
    return echec('licence non lisible sur Codeberg');
  }

  async function proprietaire() {
    const r = await lireDepot(api);
    if (!r.ok) return r;
    const login =
      type === 'gitlab' ? r.corps?.namespace?.full_path : r.corps?.owner?.login;
    return login ? ok(login) : echec(`${forge} : propriétaire absent de la réponse`);
  }

  async function estMainteneurGithub(login) {
    const minuscule = login.toLowerCase();
    const org = depot.split('/')[0];
    if (org.toLowerCase() === minuscule) return ok(true);
    const membre = await lire(`https://api.github.com/orgs/${org}/public_members/${encodeURIComponent(login)}`, { json: false });
    if (!membre.ok) return membre;
    if (membre.statut === 204) return ok(true);
    const contributeurs = await lireDepot(`${api}/contributors?per_page=100`);
    if (!contributeurs.ok) return contributeurs;
    if (!Array.isArray(contributeurs.corps)) {
      return echec('GitHub : réponse inattendue pour les contributeurs');
    }
    return ok(contributeurs.corps.some((c) => c?.login?.toLowerCase() === minuscule));
  }

  return {
    type,
    depot,
    licence: type === 'autre' ? indisponible('licence') : licence,
    proprietaire: type === 'autre' ? indisponible('propriétaire') : proprietaire,
    estMainteneur:
      type === 'github' ? estMainteneurGithub : indisponible('liste des mainteneurs'),
  };
}
