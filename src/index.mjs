import { CATEGORIES } from './categories.mjs';

const MESSAGE_NON_VERIFIEE = 'Licence non vérifiée lors de la construction de l’index.';

function verificationDe(constats) {
  const c = (constats ?? []).find((x) => x.regle === 'licence');
  return c
    ? { licence: c.statut, message: c.message }
    : { licence: 'a_juger', message: MESSAGE_NON_VERIFIEE };
}

function entreeSolution(fiche, constats) {
  const { captures = [], icone, ...champs } = fiche;
  const chemin = (nom) => `medias/${fiche.id}/${nom}`;
  return {
    ...champs,
    medias: { ...(icone ? { icone: chemin(icone) } : {}), captures: captures.map(chemin) },
    verification: verificationDe(constats),
  };
}

const parNom = (a, b) => a.nom.localeCompare(b.nom, 'fr') || a.id.localeCompare(b.id);
const parDateDecroissanteEtId = (a, b) =>
  b.ajoutee_le.localeCompare(a.ajoutee_le) || a.id.localeCompare(b.id);

/**
 * Construit l'index au format 1. `verifications` associe l'identifiant d'une
 * solution à ses constats ; `genereLe` est fourni par l'appelant (jamais l'horloge ici).
 */
export function construireIndex(depot, verifications, genereLe) {
  const solutions = [...depot.solutions.values()]
    .sort(parDateDecroissanteEtId)
    .map((fiche) => entreeSolution(fiche, verifications.get(fiche.id)));
  const contributeurs = [...depot.contributeurs.values()].sort(parNom).map((c) => ({
    ...c,
    solutions: solutions.filter((s) => s.auteurs.includes(c.id)).map((s) => s.id),
  }));
  return { schema: 1, genere_le: genereLe, categories: CATEGORIES, contributeurs, solutions };
}
