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

/** Taille maximale d'un fichier de licence lu (la GPL-3.0 fait environ 35 Ko). */
const TAILLE_TEXTE_MAX = 64 * 1024;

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
  const nettoyer = (chemin) => chemin.replace(/^\/+|\/+$/g, '').replace(/\.git$/, '');
  const hote = adresse.hostname.toLowerCase().replace(/^www\./, '');
  const deuxSegments = () => nettoyer(adresse.pathname.split('/').filter(Boolean).slice(0, 2).join('/'));
  if (hote === 'github.com') return { type: 'github', depot: deuxSegments() };
  if (hote === 'codeberg.org') return { type: 'codeberg', depot: deuxSegments() };
  if (hote === 'gitlab.com') return { type: 'gitlab', depot: nettoyer(adresse.pathname.split('/-/')[0]) };
  return { type: 'autre', depot: nettoyer(adresse.pathname) };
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
    } catch (e) {
      if (e?.name === 'TimeoutError' || e?.name === 'AbortError') {
        return echec(`${forge} : délai dépassé (${delaiMs} ms)`);
      }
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

  /** Noms des fichiers à la racine du dépôt (GitHub : API contents), pour reconnaître des fichiers de licence. */
  async function fichiersRacine() {
    if (type !== 'github') return echec(`fichiers du dépôt non lisibles sur ${forge}`);
    const r = await lireDepot(`${api}/contents/`);
    if (!r.ok) return r;
    if (!Array.isArray(r.corps)) return echec('GitHub : réponse inattendue pour les fichiers du dépôt');
    return ok(r.corps.filter((e) => e?.type === 'file' && typeof e.name === 'string').map((e) => e.name));
  }

  /**
   * Texte d'un fichier à la racine (GitHub : API contents, base64), borné à TAILLE_TEXTE_MAX octets.
   * L'API ne sert le contenu en JSON que jusqu'à 1 Mo : la réponse lue reste bornée.
   */
  async function fichierTexte(nom) {
    if (type !== 'github') return echec(`fichiers du dépôt non lisibles sur ${forge}`);
    const r = await lireDepot(`${api}/contents/${encodeURIComponent(nom)}`);
    if (!r.ok) return r;
    const c = r.corps;
    if (c?.type !== 'file' || c.encoding !== 'base64' || typeof c.content !== 'string') {
      return echec('GitHub : réponse inattendue pour un fichier du dépôt');
    }
    if (!(c.size <= TAILLE_TEXTE_MAX)) return echec(`GitHub : fichier trop gros (${c.size} octets)`);
    const texte = Buffer.from(c.content, 'base64').toString('utf8');
    return texte.length > TAILLE_TEXTE_MAX ? echec('GitHub : fichier trop gros') : ok(texte);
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
    const contributeurs = await lire(`${api}/contributors?per_page=100`);
    if (!contributeurs.ok) return contributeurs;
    if (contributeurs.statut === 204) return ok(false); // dépôt vide
    if (contributeurs.statut !== 200) return echec(`GitHub : HTTP ${contributeurs.statut}`);
    if (!Array.isArray(contributeurs.corps)) {
      return echec('GitHub : réponse inattendue pour les contributeurs');
    }
    return ok(contributeurs.corps.some((c) => c?.login?.toLowerCase() === minuscule));
  }

  /** GitLab (espace de noms personnel) et Codeberg : seul le propriétaire est vérifiable. */
  async function estProprietaire(login) {
    const r = await lireDepot(api);
    if (!r.ok) return r;
    const minuscule = login.toLowerCase();
    const proprio =
      type === 'gitlab'
        ? r.corps?.namespace?.kind === 'user' && r.corps.namespace.path?.toLowerCase() === minuscule
        : r.corps?.owner?.login?.toLowerCase() === minuscule;
    return proprio ? ok(true) : echec(`${login} n'est pas le propriétaire sur ${forge} : mainteneurs non lisibles`);
  }

  return {
    type,
    depot,
    licence: type === 'autre' ? indisponible('licence') : licence,
    proprietaire: type === 'autre' ? indisponible('propriétaire') : proprietaire,
    fichiersRacine: type === 'autre' ? indisponible('fichiers du dépôt') : fichiersRacine,
    fichierTexte: type === 'autre' ? indisponible('fichiers du dépôt') : fichierTexte,
    estMainteneur:
      { github: estMainteneurGithub, gitlab: estProprietaire, codeberg: estProprietaire }[type] ??
      indisponible('liste des mainteneurs'),
  };
}
