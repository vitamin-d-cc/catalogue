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

/** Forme SPDX actuelle : « GPL-3.0 » devient « GPL-3.0-only », « GPL-3.0+ » devient « GPL-3.0-or-later ». */
export function moderniser(id) {
  if (id.endsWith('+')) return `${id.slice(0, -1)}-or-later`;
  return /^(?:A|L)?GPL-\d\.\d$/.test(id) ? `${id}-only` : id;
}

/** Famille d'une licence : sans suffixe -only ni -or-later. */
export const famille = (id) => moderniser(id).replace(/-(?:only|or-later)$/, '');

/**
 * Fichiers de licence reconnaissables à la racine d'un dépôt, pour le repli quand la forge lit
 * NOASSERTION (typiquement une double licence « MIT OR Apache-2.0 »).
 *
 * Un nom est lu sans casse, après retrait d'une extension de texte (.md, .markdown, .txt, .rst, .adoc).
 * Il couvre une licence quand il s'écrit LICENSE, LICENCE ou COPYING suivi de « - », « . » ou « _ »
 * et d'un suffixe (LICENSE-MIT, LICENSE.MIT, COPYING.LESSER), ou suffixe puis -LICENSE (MIT-LICENSE),
 * et que ce suffixe est l'identifiant SPDX de la licence, celui de sa famille (sans -only ni -or-later),
 * ou l'un des motifs connus ci-dessous :
 *
 * | Famille       | Motifs connus                                   |
 * |---------------|-------------------------------------------------|
 * | MIT           | mit                                             |
 * | Apache-2.0    | apache, apache2, apache-2, apache2.0, asl, asl2 |
 * | BSD-2-Clause  | bsd-2, bsd2                                     |
 * | BSD-3-Clause  | bsd-3, bsd3                                     |
 * | MPL-2.0       | mpl, mpl2, mpl-2                                |
 * | GPL-2.0       | gpl2, gpl-2, gplv2                              |
 * | GPL-3.0       | gpl, gpl3, gpl-3, gplv3                         |
 * | LGPL-2.1      | lgpl2.1, lgplv2.1                               |
 * | LGPL-3.0      | lgpl, lgpl3, lgpl-3, lgplv3, lesser             |
 * | AGPL-3.0      | agpl, agpl3, agpl-3, agplv3                     |
 * | ISC, Zlib     | isc, zlib                                       |
 * | CC0-1.0       | cc0                                             |
 *
 * Noms seuls : COPYING couvre GPL-2.0 et GPL-3.0 (usage GNU) ; UNLICENSE couvre Unlicense.
 * Un LICENSE sans suffixe ne couvre rien : il ne dit pas laquelle des licences il contient.
 */
const MOTIFS_FICHIER = {
  MIT: ['mit'],
  'Apache-2.0': ['apache', 'apache2', 'apache-2', 'apache2.0', 'asl', 'asl2'],
  'BSD-2-Clause': ['bsd-2', 'bsd2'],
  'BSD-3-Clause': ['bsd-3', 'bsd3'],
  'MPL-2.0': ['mpl', 'mpl2', 'mpl-2'],
  'GPL-2.0': ['gpl2', 'gpl-2', 'gplv2'],
  'GPL-3.0': ['gpl', 'gpl3', 'gpl-3', 'gplv3'],
  'LGPL-2.1': ['lgpl2.1', 'lgplv2.1'],
  'LGPL-3.0': ['lgpl', 'lgpl3', 'lgpl-3', 'lgplv3', 'lesser'],
  'AGPL-3.0': ['agpl', 'agpl3', 'agpl-3', 'agplv3'],
  ISC: ['isc'],
  Zlib: ['zlib'],
  'CC0-1.0': ['cc0'],
};
const NOMS_SEULS = { copying: ['GPL-2.0', 'GPL-3.0'], unlicense: ['Unlicense'] };

/** Premier nom de fichier qui couvre le terme SPDX (sans exception WITH), ou undefined. */
export function fichierDeLicence(terme, noms) {
  const fam = famille(terme);
  const motifs = new Set([terme.toLowerCase(), fam.toLowerCase(), ...(MOTIFS_FICHIER[fam] ?? [])]);
  return noms.find((nom) => {
    const base = String(nom).toLowerCase().replace(/\.(?:md|markdown|txt|rst|adoc)$/, '');
    if (base in NOMS_SEULS) return NOMS_SEULS[base].includes(fam);
    const suffixe =
      /^(?:license|licence|copying)[-._](.+)$/.exec(base)?.[1] ?? /^(.+)[-._](?:license|licence)$/.exec(base)?.[1];
    return suffixe !== undefined && motifs.has(suffixe);
  });
}

/**
 * Phrases caractéristiques du texte de chaque licence (par famille) : un fichier au bon nom ne confirme
 * une licence que s'il les contient toutes, espaces et retours à la ligne ramenés à une espace, casse comprise.
 *
 * | Famille      | Phrases exigées                                                                       |
 * |--------------|---------------------------------------------------------------------------------------|
 * | MIT          | « Permission is hereby granted, free of charge »                                      |
 * | Apache-2.0   | « Apache License » et « Version 2.0 »                                                 |
 * | BSD-2-Clause | « Redistribution and use in source and binary forms »,                                |
 * |              | « Redistributions in binary form must reproduce »                                     |
 * | BSD-3-Clause | les deux précédentes et « Neither the name of »                                       |
 * | ISC          | « Permission to use, copy, modify, and » et                                           |
 * |              | « for any purpose with or without fee is hereby granted »                             |
 * | MPL-2.0      | « Mozilla Public License Version 2.0 »                                                |
 * | GPL-2.0      | « GNU GENERAL PUBLIC LICENSE » et « Version 2, June 1991 »                            |
 * | GPL-3.0      | « GNU GENERAL PUBLIC LICENSE » et « Version 3, 29 June 2007 »                         |
 * | LGPL-2.1     | « GNU LESSER GENERAL PUBLIC LICENSE » et « Version 2.1, February 1999 »               |
 * | LGPL-3.0     | « GNU LESSER GENERAL PUBLIC LICENSE » et « Version 3, 29 June 2007 »                  |
 * | AGPL-3.0     | « GNU AFFERO GENERAL PUBLIC LICENSE » et « Version 3, 19 November 2007 »              |
 *
 * Toute autre licence n'a pas de signature connue : le repli reste « à juger ».
 */
const SIGNATURES = {
  MIT: ['Permission is hereby granted, free of charge'],
  'Apache-2.0': ['Apache License', 'Version 2.0'],
  'BSD-2-Clause': ['Redistribution and use in source and binary forms', 'Redistributions in binary form must reproduce'],
  'BSD-3-Clause': [
    'Redistribution and use in source and binary forms',
    'Redistributions in binary form must reproduce',
    'Neither the name of',
  ],
  ISC: ['Permission to use, copy, modify, and', 'for any purpose with or without fee is hereby granted'],
  'MPL-2.0': ['Mozilla Public License Version 2.0'],
  'GPL-2.0': ['GNU GENERAL PUBLIC LICENSE', 'Version 2, June 1991'],
  'GPL-3.0': ['GNU GENERAL PUBLIC LICENSE', 'Version 3, 29 June 2007'],
  'LGPL-2.1': ['GNU LESSER GENERAL PUBLIC LICENSE', 'Version 2.1, February 1999'],
  'LGPL-3.0': ['GNU LESSER GENERAL PUBLIC LICENSE', 'Version 3, 29 June 2007'],
  'AGPL-3.0': ['GNU AFFERO GENERAL PUBLIC LICENSE', 'Version 3, 19 November 2007'],
};

/** Vrai si le texte contient les phrases de la licence, faux sinon ; null si la licence n'a pas de signature connue. */
export function contientLaLicence(terme, texte) {
  const phrases = SIGNATURES[famille(terme)];
  if (!phrases) return null;
  const aplati = String(texte).replace(/\s+/g, ' ');
  return phrases.every((p) => aplati.includes(p));
}
