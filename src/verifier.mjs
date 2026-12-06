import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent, fetch as fetchUndici } from 'undici';
import { constat } from './constat.mjs';
import { jugerLicence } from './licences.mjs';

const KEVIN = { forge: 'github', login: 'kdelfour' };
const DELAI_LIEN_MS = 8000;
const DELAI_TOTAL_LIEN_MS = 20000;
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
  const refusee = (nature) => jugerLicence(lueModerne, nature).statut === 'refuse';
  // Une œuvre dont le dépôt est sous une licence de code acceptable : à juger ; refusée sous les deux natures : refuse.
  if (refusee(fiche.nature) && (fiche.nature === 'logiciel' || refusee('logiciel'))) {
    return constat(fichier, 'licence', 'refuse', `Le dépôt est sous ${lue.valeur}, qui n’est pas libre au sens du catalogue.`);
  }
  if (refusee(fiche.nature)) {
    return constat(fichier, 'licence', 'a_juger', `Le dépôt est sous ${lue.valeur}, une licence de code : vérifier la licence de l’œuvre elle-même.`);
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

/** Plages que ipaddr.js ne classe pas toujours hors unicast : refusées explicitement. */
const PLAGES_REFUSEES = ['::/96', '64:ff9b::/96', '64:ff9b:1::/48', '2002::/16', '2001::/32'].map((c) => ipaddr.parseCIDR(c));

/** Une adresse n'est publique que si elle est unicast, une fois l'IPv4 mappée dépliée. */
function adressePublique(adresse) {
  if (!ipaddr.isValid(adresse)) return false;
  const a = ipaddr.process(adresse);
  if (a.kind() === 'ipv6' && PLAGES_REFUSEES.some(([plage, bits]) => a.match(plage, bits))) return false;
  return a.range() === 'unicast';
}

/**
 * Fonction `lookup` pour undici (connect.lookup) : la connexion n'utilise que des adresses
 * publiques, celles-là mêmes qui ont été filtrées, ce qui exclut le DNS rebinding.
 */
export function creerLookupPublic(resoudre = (hote) => lookup(hote, { all: true })) {
  return (hote, options, rappel) => {
    if (typeof options === 'function') [options, rappel] = [{}, options];
    resoudre(hote).then(
      (liste) => {
        const publiques = liste.filter((a) => adressePublique(a.address));
        if (publiques.length === 0) return rappel(Object.assign(new Error(`${hote} : adresse non publique`), { code: 'ADRESSE_NON_PUBLIQUE' }));
        return options.all ? rappel(null, publiques) : rappel(null, publiques[0].address, publiques[0].family);
      },
      (e) => rappel(e),
    );
  };
}

let agentParDefaut;
const dispatcheurParDefaut = () => (agentParDefaut ??= new Agent({ connect: { lookup: creerLookupPublic() } }));

/** Ferme l'Agent par défaut ; à appeler avant de quitter un programme qui a vérifié des liens. */
export async function fermerReseau() {
  const agent = agentParDefaut;
  agentParDefaut = undefined;
  await agent?.close();
}

/** Attend une promesse sans dépasser le délai global du lien. */
function avantEcheance(promesse, signal) {
  signal.throwIfAborted();
  return Promise.race([
    promesse,
    new Promise((_, rejeter) => signal.addEventListener('abort', () => rejeter(signal.reason), { once: true })),
  ]);
}

async function verifierPublic(url, resoudre, signalTotal) {
  if (url.protocol !== 'https:') throw new LienRefuse('seul https est accepté');
  const hote = url.hostname.replace(/^\[|\]$/g, '');
  let adresses;
  if (isIP(hote)) adresses = [{ address: hote }];
  else {
    try {
      adresses = await avantEcheance(resoudre(hote), signalTotal);
    } catch (e) {
      if (signalTotal.aborted) throw e;
      throw new LienRefuse('adresse introuvable');
    }
  }
  if (adresses.length === 0 || adresses.some((a) => !adressePublique(a.address))) {
    throw new LienRefuse('adresse non publique');
  }
}

/** Requête sans suivre de redirection automatique ; HEAD puis GET si HEAD est refusé. */
async function requete(url, chercher, dispatcher, signalTotal) {
  const demander = async (method) => {
    const signal = AbortSignal.any([signalTotal, AbortSignal.timeout(DELAI_LIEN_MS)]);
    const reponse = await chercher(url.href, { method, redirect: 'manual', signal, dispatcher });
    await reponse.body?.cancel?.().catch(() => {});
    return reponse;
  };
  const reponse = await demander('HEAD');
  return reponse.status === 501 || (reponse.status >= 400 && reponse.status < 500) ? demander('GET') : reponse;
}

/** Statut final d'un lien, redirections revérifiées une à une. */
async function atteindre(adresse, { chercher, resoudre, dispatcher, signalTotal }) {
  let url;
  try {
    url = new URL(adresse);
  } catch {
    throw new LienRefuse('adresse invalide');
  }
  for (let saut = 0; saut <= REDIRECTIONS_MAX; saut++) {
    signalTotal.throwIfAborted();
    await verifierPublic(url, resoudre, signalTotal);
    const reponse = await requete(url, chercher, dispatcher, signalTotal);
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

async function verifierLien(fichier, nom, url, contexte) {
  const { resoudre = (h) => lookup(h, { all: true }), delaiTotalMs = DELAI_TOTAL_LIEN_MS } = contexte;
  // fetch et Agent doivent venir du même undici : le fetch d'undici reçoit toujours l'Agent filtrant
  // (même passé dans le contexte) ; un autre fetch injecté ne reçoit un dispatcher que si le contexte en fournit un.
  const chercher = contexte.fetch ?? fetchUndici;
  const dispatcher = contexte.dispatcher ?? (chercher === fetchUndici ? dispatcheurParDefaut() : undefined);
  const aJuger = (raison) => constat(fichier, 'liens', 'a_juger', `Lien « ${nom} » (${url}) : ${raison}.`);
  try {
    const statut = await atteindre(url, { chercher, resoudre, dispatcher, signalTotal: AbortSignal.timeout(delaiTotalMs) });
    if (statut >= 200 && statut < 300) return constat(fichier, 'liens', 'ok', `Lien « ${nom} » (${url}) : joignable.`);
    return aJuger(`HTTP ${statut}`);
  } catch (e) {
    if (e instanceof LienRefuse) return aJuger(e.message);
    if (e?.cause?.code === 'ADRESSE_NON_PUBLIQUE') return aJuger('adresse non publique');
    return aJuger(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? `délai dépassé` : 'ne répond pas');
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
  if (!auteurPr || !(avant ?? apres)) return [];
  const fichier = `contributeurs/${(avant ?? apres).id}.yml`;
  if (!avant) return [constat(fichier, 'identite', 'ok', 'Nouvelle fiche contributeur.')];
  if (estKevin(auteurPr) || (avant.forge === auteurPr.forge && memeLogin(avant.identifiant, auteurPr.login))) {
    return [constat(fichier, 'identite', 'ok', `${auteurPr.login} peut modifier cette fiche contributeur.`)];
  }
  return [constat(fichier, 'identite', 'a_juger', `Seul ${avant.identifiant} peut modifier sa fiche contributeur.`)];
}
