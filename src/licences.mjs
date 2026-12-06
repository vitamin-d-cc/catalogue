import { readFileSync } from 'node:fs';

const OSI = new Set(
  JSON.parse(readFileSync(new URL('../regles/spdx-osi.json', import.meta.url), 'utf8')),
);
const OEUVRES = new Set(['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-3.0', 'CC-BY-SA-3.0']);

const ok = (message) => ({ statut: 'ok', message });
const refuse = (message) => ({ statut: 'refuse', message });

function jugerTerme(terme, nature) {
  const clause = /^CC-BY-(NC|ND)(?:-|$)/.exec(terme)?.[1];
  if (clause) {
    return refuse(`${terme} : la clause ${clause} est refusée (usage commercial et dérivés doivent rester libres)`);
  }
  if (nature === 'logiciel') {
    if (OSI.has(terme)) return ok(`${terme} : licence approuvée par l’OSI`);
    if (OEUVRES.has(terme)) {
      return refuse(`${terme} : une licence d’œuvre pour du code ; il faut une licence approuvée par l’OSI`);
    }
    return refuse(`${terme} : licence non approuvée par l’OSI`);
  }
  if (OEUVRES.has(terme)) return ok(`${terme} : licence d’œuvre acceptée`);
  return refuse(`${terme} : licence d’œuvre non acceptée (CC0-1.0, CC-BY-4.0, CC-BY-SA-4.0, CC-BY-3.0 ou CC-BY-SA-3.0 attendues)`);
}

/**
 * Juge une licence SPDX (identifiant ou expression) selon la nature de ce qu'elle couvre.
 * Une expression est acceptée si chacun de ses termes l'est.
 */
export function jugerLicence(spdx, nature) {
  if (nature !== 'logiciel' && nature !== 'oeuvre') {
    throw new Error(`Nature de licence inconnue : ${nature}`);
  }
  const texte = typeof spdx === 'string' ? spdx.trim() : '';
  if (texte === '') return refuse('licence absente');
  if (texte === 'NOASSERTION') return refuse('NOASSERTION : aucune licence déclarée');

  const termes = texte
    .replace(/[()]/g, ' ')
    .split(/\s+(?:AND|OR)\s+|\s+/)
    .filter((t, i, tous) => t && t !== 'AND' && t !== 'OR' && t !== 'WITH' && tous[i - 1] !== 'WITH');
  if (termes.length === 0) return refuse('licence absente');

  const jugements = termes.map((t) => jugerTerme(t, nature));
  const refus = jugements.filter((j) => j.statut === 'refuse');
  if (refus.length > 0) return refuse(refus.map((j) => j.message).join(' ; '));
  return ok(jugements.map((j) => j.message).join(' ; '));
}
