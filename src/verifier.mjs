import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { constat } from './constat.mjs';
import { jugerLicence } from './licences.mjs';

const KEVIN = { forge: 'github', login: 'kdelfour' };
const DELAI_LIEN_MS = 8000;
const REDIRECTIONS_MAX = 3;

const fichierDe = (fiche) => `solutions/${fiche.id}.yml`;
const memeLogin = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

function estKevin(auteurPr) {
  return auteurPr.forge === KEVIN.forge && memeLogin(auteurPr.login, KEVIN.login);
}

/** La PR est ouverte par l'un des auteurs listés (identifiés par forge + identifiant). */
function estAuteur(ids, contributeurs, auteurPr) {
  return ids.some((id) => {
    const c = contributeurs.get(id);
    return c && c.forge === auteurPr.forge && memeLogin(c.identifiant, auteurPr.login);
  });
}

/** Forme SPDX actuelle : « GPL-3.0 » devient « GPL-3.0-only », « GPL-3.0+ » devient « GPL-3.0-or-later ». */
function moderniser(id) {
  if (id.endsWith('+')) return `${id.slice(0, -1)}-or-later`;
  return /^(?:A|L)?GPL-\d\.\d$/.test(id) ? `${id}-only` : id;
}

/** Famille d'une licence : sans suffixe -only ni -or-later. */
const famille = (id) => moderniser(id).replace(/-(?:only|or-later)$/, '');

/** Termes d'une expression SPDX (sans les opérateurs ni les exceptions). */
const termes = (expression) =>
  expression.split(/\s+(?:AND|OR)\s+|[()]/).map((t) => t.trim().split(/\s+WITH\s+/)[0]).filter(Boolean);

async function verifierLicence(fiche, { forge }) {
  const fichier = fichierDe(fiche);
  const jugement = jugerLicence(fiche.licence, fiche.nature);
  if (jugement.statut === 'refuse') return constat(fichier, 'licence', 'refuse', jugement.message);
  if (!fiche.code) {
    return constat(fichier, 'licence', 'a_juger', 'Aucun dépôt de code : à vérifier sur la page de l’œuvre.');
  }
  const lue = await forge(fiche.code).licence();
  if (!lue.ok) {
    return constat(fichier, 'licence', 'a_juger', `Licence du dépôt non vérifiable : ${lue.raison}.`);
  }
  if (lue.valeur === null) {
    return constat(fichier, 'licence', 'a_juger', `Le dépôt ne déclare aucune licence reconnaissable (déclarée ${fiche.licence}).`);
  }
  const lueModerne = moderniser(lue.valeur);
  if (termes(fiche.licence).some((t) => famille(t) === famille(lueModerne))) {
    return constat(fichier, 'licence', 'ok', `Licence confirmée par le dépôt. ${jugement.message}`);
  }
  if (jugerLicence(lueModerne, fiche.nature).statut === 'refuse') {
    return constat(fichier, 'licence', 'refuse', `Le dépôt est sous ${lue.valeur}, qui n’est pas libre au sens du catalogue.`);
  }
  return constat(fichier, 'licence', 'a_juger', `Licence déclarée ${fiche.licence}, le dépôt dit ${lue.valeur}.`);
}

async function verifierIdentiteNouvelle(fiche, { contributeurs, auteurPr, forge }) {
  const fichier = fichierDe(fiche);
  const aJuger = (message) => constat(fichier, 'identite', 'a_juger', message);
  if (!estAuteur(fiche.auteurs, contributeurs, auteurPr)) {
    return aJuger('La PR n’est pas ouverte par un auteur de la fiche.');
  }
  if (!fiche.code) return aJuger('Aucun dépôt de code : mainteneur non vérifiable.');
  const client = forge(fiche.code);
  if (client.type !== undefined && client.type !== auteurPr.forge) {
    return aJuger(`Le dépôt est sur ${client.type}, l’auteur de la PR est identifié sur ${auteurPr.forge} : mainteneur non vérifiable.`);
  }
  const maint = await client.estMainteneur(auteurPr.login);
  if (!maint.ok) return aJuger(`Mainteneur non vérifiable : ${maint.raison}.`);
  if (!maint.valeur) return aJuger(`${auteurPr.login} n’est pas mainteneur du dépôt de code.`);
  return constat(fichier, 'identite', 'ok', `${auteurPr.login} est auteur de la fiche et mainteneur du dépôt.`);
}

function verifierIdentiteModifiee(fiche, avant, { contributeursAvant, auteurPr }) {
  const fichier = fichierDe(fiche);
  if (estKevin(auteurPr) || estAuteur(avant.auteurs, contributeursAvant ?? new Map(), auteurPr)) {
    return constat(fichier, 'identite', 'ok', `${auteurPr.login} peut modifier cette fiche.`);
  }
  return constat(fichier, 'identite', 'a_juger', 'La PR n’est pas ouverte par un auteur de la fiche telle qu’elle était avant modification.');
}

class LienRefuse extends Error {}

/** Réseaux non publics : boucle, privé, lien-local, CGNAT, non spécifié, multicast, réservé. */
function ipv4NonPublique([a, b]) {
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function groupesIpv6(adresse) {
  let texte = adresse.split('%')[0].toLowerCase();
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(texte);
  if (v4) {
    const [, a, b, c, d] = v4.map(Number);
    texte = texte.replace(/\d+\.\d+\.\d+\.\d+$/, `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`);
  }
  const [tete, queue] = texte.split('::');
  const debut = tete ? tete.split(':') : [];
  const fin = queue === undefined ? [] : queue ? queue.split(':') : [];
  const trous = queue === undefined ? 0 : 8 - debut.length - fin.length;
  return [...debut, ...Array(trous).fill('0'), ...fin].map((g) => parseInt(g, 16));
}

function adresseNonPublique(adresse) {
  const famille = isIP(adresse);
  if (famille === 4) return ipv4NonPublique(adresse.split('.').map(Number));
  if (famille !== 6) return true;
  const g = groupesIpv6(adresse);
  const v4 = [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255];
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) {
    // :: , ::1, IPv4 mappée (::ffff:a.b.c.d) ou compatible (::a.b.c.d)
    return g[5] === 0xffff ? ipv4NonPublique(v4) : g[6] === 0 && g[7] <= 1 ? true : ipv4NonPublique(v4);
  }
  return (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xff00) === 0xff00;
}

async function verifierPublic(url, resoudre) {
  if (url.protocol !== 'https:') throw new LienRefuse('seul https est accepté');
  const hote = url.hostname.replace(/^\[|\]$/g, '');
  let adresses;
  if (isIP(hote)) adresses = [{ address: hote }];
  else {
    try {
      adresses = await resoudre(hote);
    } catch {
      throw new LienRefuse('adresse introuvable');
    }
  }
  if (adresses.length === 0 || adresses.some((a) => adresseNonPublique(a.address))) {
    throw new LienRefuse('adresse non publique');
  }
}

/** Requête sans suivre de redirection automatique ; HEAD puis GET si HEAD est refusé. */
async function requete(url, chercher) {
  const demander = async (method) => {
    const reponse = await chercher(url.href, { method, redirect: 'manual', signal: AbortSignal.timeout(DELAI_LIEN_MS) });
    await reponse.body?.cancel?.().catch(() => {});
    return reponse;
  };
  const reponse = await demander('HEAD');
  return reponse.status === 501 || (reponse.status >= 400 && reponse.status < 500) ? demander('GET') : reponse;
}

/** Statut final d'un lien, redirections revérifiées une à une. */
async function atteindre(adresse, chercher, resoudre) {
  let url;
  try {
    url = new URL(adresse);
  } catch {
    throw new LienRefuse('adresse invalide');
  }
  for (let saut = 0; saut <= REDIRECTIONS_MAX; saut++) {
    await verifierPublic(url, resoudre);
    const reponse = await requete(url, chercher);
    const cible = reponse.status >= 300 && reponse.status < 400 ? reponse.headers?.get?.('location') : null;
    if (!cible) return reponse.status;
    try {
      url = new URL(cible, url);
    } catch {
      throw new LienRefuse('redirection invalide');
    }
  }
  throw new LienRefuse(`plus de ${REDIRECTIONS_MAX} redirections`);
}

async function verifierLien(fichier, nom, url, { fetch: chercher, resoudre = (h) => lookup(h, { all: true }) }) {
  const aJuger = (raison) => constat(fichier, 'liens', 'a_juger', `Lien « ${nom} » (${url}) : ${raison}.`);
  try {
    const statut = await atteindre(url, chercher, resoudre);
    if (statut >= 200 && statut < 300) return constat(fichier, 'liens', 'ok', `Lien « ${nom} » (${url}) : joignable.`);
    return aJuger(`HTTP ${statut}`);
  } catch (e) {
    if (e instanceof LienRefuse) return aJuger(e.message);
    return aJuger(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `délai dépassé (${DELAI_LIEN_MS} ms)` : 'ne répond pas');
  }
}

async function verifierLiens(fiche, contexte) {
  const fichier = fichierDe(fiche);
  const parUrl = new Map();
  for (const [nom, url] of Object.entries({ ...(fiche.code ? { code: fiche.code } : {}), ...(fiche.liens ?? {}) })) {
    if (!parUrl.has(url)) parUrl.set(url, nom);
  }
  return Promise.all([...parUrl].map(([url, nom]) => verifierLien(fichier, nom, url, contexte)));
}

/**
 * Vérifie une fiche : licence, identité de l'auteur de la PR, liens.
 * Ne lève pas pour une forge ou un lien injoignable : le constat est « à juger ».
 */
export async function verifierSolution(fiche, contexte) {
  const constats = [await verifierLicence(fiche, contexte)];
  if (contexte.auteurPr) {
    constats.push(
      contexte.avant
        ? verifierIdentiteModifiee(fiche, contexte.avant, contexte)
        : await verifierIdentiteNouvelle(fiche, contexte),
    );
  }
  if (contexte.verifierLiens) constats.push(...(await verifierLiens(fiche, contexte)));
  return constats;
}

/** Retrait d'une fiche : réservé aux auteurs d'avant et à Kevin. */
export function verifierRetrait(ficheAvant, { contributeursAvant, auteurPr }) {
  const fichier = fichierDe(ficheAvant);
  if (!auteurPr) return [];
  if (estKevin(auteurPr) || estAuteur(ficheAvant.auteurs, contributeursAvant ?? new Map(), auteurPr)) {
    return [constat(fichier, 'identite', 'ok', `${auteurPr.login} peut retirer cette fiche.`)];
  }
  return [constat(fichier, 'identite', 'a_juger', 'La PR n’est pas ouverte par un auteur de la fiche : retrait à juger.')];
}

/**
 * Fiche contributeur : seul son titulaire (selon la base, jamais selon la PR) ou Kevin la modifie ou la supprime.
 * avant : version de la branche de base (ou undefined) ; apres : version de la PR (ou undefined).
 */
export function verifierContributeur(avant, apres, { auteurPr }) {
  if (!auteurPr) return [];
  const fichier = `contributeurs/${(avant ?? apres).id}.yml`;
  if (!avant) return [constat(fichier, 'identite', 'ok', 'Nouvelle fiche contributeur.')];
  if (estKevin(auteurPr) || (avant.forge === auteurPr.forge && memeLogin(avant.identifiant, auteurPr.login))) {
    return [constat(fichier, 'identite', 'ok', `${auteurPr.login} peut modifier cette fiche contributeur.`)];
  }
  return [constat(fichier, 'identite', 'a_juger', `Seul ${avant.identifiant} peut modifier sa fiche contributeur.`)];
}
