export const STATUTS = ['ok', 'a_juger', 'refuse'];

/** Crée un constat : { fichier, regle, statut, message }. */
export function constat(fichier, regle, statut, message) {
  if (!STATUTS.includes(statut)) {
    throw new Error(`Statut de constat inconnu : ${statut}`);
  }
  return { fichier, regle, statut, message };
}
