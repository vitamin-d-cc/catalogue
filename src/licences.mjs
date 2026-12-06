import { readFileSync } from 'node:fs';
import analyser from 'spdx-expression-parse';

const OSI = new Set(
  JSON.parse(readFileSync(new URL('../regles/spdx-osi.json', import.meta.url), 'utf8')),
);
const OEUVRES = new Set(['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-3.0', 'CC-BY-SA-3.0']);

const ok = (message) => ({ statut: 'ok', message });
const refuse = (message) => ({ statut: 'refuse', message });

function jugerTerme(terme, nature) {
  const clause = /^CC-BY-(NC|ND)(?:-|$)/.exec(terme)?.[1];
  if (clause) {
    return refuse(`${terme} : clause ${clause} refusée (usage commercial et dérivés doivent rester libres)`);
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

/** Exceptions SPDX qui n'ajoutent que des permissions ; toute autre est refusée. */
const EXCEPTIONS_PERMISSIVES = new Set([
  'Classpath-exception-2.0',
  'LLVM-exception',
  'GCC-exception-2.0',
  'GCC-exception-3.1',
  'Autoconf-exception-2.0',
  'Autoconf-exception-3.0',
  'Bison-exception-2.2',
  'Font-exception-2.0',
  'OpenJDK-assembly-exception-1.0',
  'Qt-LGPL-exception-1.1',
  'Universal-FOSS-exception-1.0',
  'WxWindows-exception-3.1',
  'eCos-exception-2.0',
  'Linux-syscall-note',
  'GPL-3.0-linking-exception',
  'LGPL-3.0-linking-exception',
  'Swift-exception',
]);

function jugerArbre(noeud, nature) {
  if (noeud.conjunction) {
    return [jugerArbre(noeud.left, nature), jugerArbre(noeud.right, nature)].flat();
  }
  const jugement = jugerTerme(noeud.license, nature);
  if (noeud.exception && !EXCEPTIONS_PERMISSIVES.has(noeud.exception)) {
    return [jugement, refuse(`${noeud.exception} : exception SPDX non acceptée (elle peut retirer des droits)`)];
  }
  return [jugement];
}

/**
 * Juge une licence SPDX (identifiant ou expression) selon la nature de ce qu'elle couvre.
 * Une expression est acceptée si chacun de ses termes l'est ; une expression mal formée est refusée.
 */
export function jugerLicence(spdx, nature) {
  if (nature !== 'logiciel' && nature !== 'oeuvre') {
    throw new Error(`Nature de licence inconnue : ${nature}`);
  }
  const texte = typeof spdx === 'string' ? spdx.trim() : '';
  if (texte === '') return refuse('licence absente');
  if (texte === 'NOASSERTION') return refuse('NOASSERTION : aucune licence déclarée');

  let arbre;
  try {
    // L'analyseur tolère les opérateurs en minuscules ; la norme SPDX les veut en majuscules.
    if (/(^|[\s()])(and|or|with)($|[\s()])/.test(texte)) {
      throw new Error('opérateur en minuscules');
    }
    arbre = analyser(texte);
  } catch {
    return refuse(`${texte} : expression SPDX invalide`);
  }

  const jugements = jugerArbre(arbre, nature);
  const refus = jugements.filter((j) => j.statut === 'refuse');
  if (refus.length > 0) return refuse(refus.map((j) => j.message).join(' ; '));
  return ok(jugements.map((j) => j.message).join(' ; '));
}
