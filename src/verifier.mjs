import { constat } from './constat.mjs';
import { jugerLicence } from './licences.mjs';

const KEVIN = { forge: 'github', login: 'kdelfour' };
const DELAI_LIEN_MS = 8000;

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
  if (lue.valeur !== fiche.licence) {
    return constat(fichier, 'licence', 'refuse', `Licence déclarée ${fiche.licence}, le dépôt dit ${lue.valeur}.`);
  }
  return constat(fichier, 'licence', 'ok', `${fiche.licence} : confirmée par le dépôt. ${jugement.message}`);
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

function verifierIdentiteModifiee(fiche, avant, { contributeurs, auteurPr }) {
  const fichier = fichierDe(fiche);
  if (estKevin(auteurPr) || estAuteur(avant.auteurs, contributeurs, auteurPr)) {
    return constat(fichier, 'identite', 'ok', `${auteurPr.login} peut modifier cette fiche.`);
  }
  return constat(fichier, 'identite', 'a_juger', 'La PR n’est pas ouverte par un auteur de la fiche telle qu’elle était avant modification.');
}

async function verifierLien(fichier, nom, url, chercher) {
  const aJuger = (raison) => constat(fichier, 'liens', 'a_juger', `Lien « ${nom} » (${url}) : ${raison}.`);
  const demander = (method) => chercher(url, { method, redirect: 'follow', signal: AbortSignal.timeout(DELAI_LIEN_MS) });
  try {
    let reponse = await demander('HEAD');
    if (reponse.status === 405 || reponse.status === 501) reponse = await demander('GET');
    if (reponse.status >= 200 && reponse.status < 400) {
      return constat(fichier, 'liens', 'ok', `Lien « ${nom} » (${url}) : joignable.`);
    }
    return aJuger(`HTTP ${reponse.status}`);
  } catch {
    return aJuger('ne répond pas');
  }
}

async function verifierLiens(fiche, { fetch: chercher }) {
  const fichier = fichierDe(fiche);
  const liens = Object.entries({ ...(fiche.code ? { code: fiche.code } : {}), ...(fiche.liens ?? {}) });
  return Promise.all(liens.map(([nom, url]) => verifierLien(fichier, nom, url, chercher)));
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
export function verifierRetrait(ficheAvant, { contributeurs, auteurPr }) {
  const fichier = fichierDe(ficheAvant);
  if (!auteurPr) return [];
  if (estKevin(auteurPr) || estAuteur(ficheAvant.auteurs, contributeurs, auteurPr)) {
    return [constat(fichier, 'identite', 'ok', `${auteurPr.login} peut retirer cette fiche.`)];
  }
  return [constat(fichier, 'identite', 'a_juger', 'La PR n’est pas ouverte par un auteur de la fiche : retrait à juger.')];
}
