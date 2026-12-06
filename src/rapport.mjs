/** Marqueur en tête du commentaire : il permet de le retrouver pour le mettre à jour. */
export const MARQUEUR = '<!-- vitamin-d-catalogue -->';

const NOMS_REGLES = {
  perimetre: 'périmètre',
  identite: 'identité',
  licence: 'licence',
  liens: 'liens',
  medias: 'médias',
  auteurs: 'auteurs',
  schema: 'schéma',
  yaml: 'YAML',
  id: 'identifiant',
  fichier: 'fichier',
};

const uneLigne = (s) => String(s).replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim();

/** Texte venu d'une PR : ni HTML, ni Markdown actif, ni mention. */
function texte(s) {
  return uneLigne(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]~|]/g, (c) => `\\${c}`)
    .replace(/@/g, '@\u200b');
}

/** Bout de code Markdown, quel que soit le nombre d'accents graves du contenu. */
function code(s) {
  const contenu = uneLigne(s);
  const plusLongue = Math.max(0, ...(contenu.match(/`+/g) ?? []).map((x) => x.length));
  const clotures = '`'.repeat(plusLongue + 1);
  return plusLongue > 0 ? `${clotures} ${contenu} ${clotures}` : `${clotures}${contenu}${clotures}`;
}

const nomRegle = (regle) => NOMS_REGLES[regle] ?? regle;
const parFichier = (a, b) => a.fichier.localeCompare(b.fichier);
const pluriel = (n, singulier, pluriel_) => `${n} ${n > 1 ? pluriel_ : singulier}`;
const ligne = (c) => `- ${code(c.fichier)} (${nomRegle(c.regle)}) : ${texte(c.message)}`;

function verdict(refus, aJuger, ok) {
  if (refus.length > 0) {
    return `**${pluriel(refus.length, 'refus', 'refus')}** : la proposition ne peut pas être fusionnée en l’état. Corriger les points ci-dessous, puis pousser un nouveau commit.`;
  }
  if (aJuger.length > 0) {
    return `**Aucun refus.** ${pluriel(aJuger.length, 'point reste', 'points restent')} à juger par Kevin, qui relira la proposition.`;
  }
  if (ok.length > 0) return '**Tout est conforme.** Kevin relira la proposition avant de la fusionner.';
  return 'Aucune vérification n’a produit de constat.';
}

function resumeOk(ok) {
  const parRegle = new Map();
  for (const c of ok) parRegle.set(nomRegle(c.regle), (parRegle.get(nomRegle(c.regle)) ?? 0) + 1);
  const detail = [...parRegle].map(([regle, n]) => `${regle} : ${n}`).join(', ');
  return `${pluriel(ok.length, 'vérification conforme', 'vérifications conformes')} (${detail}).`;
}

/**
 * Rapport Markdown d'une PR : refus d'abord, puis « à juger », puis un résumé des `ok`.
 * Les messages peuvent contenir du texte venu de la PR : ils sont neutralisés.
 */
export function rendreRapport(constats) {
  const de = (statut) => constats.filter((c) => c.statut === statut).sort(parFichier);
  const [refus, aJuger, ok] = [de('refuse'), de('a_juger'), de('ok')];
  const parties = ['## Vérification de la proposition', verdict(refus, aJuger, ok)];
  if (refus.length > 0) parties.push('### Refus', refus.map(ligne).join('\n'));
  if (aJuger.length > 0) parties.push('### À juger', aJuger.map(ligne).join('\n'));
  if (ok.length > 0) parties.push('### Conforme', resumeOk(ok));
  return `${MARQUEUR}\n${parties.join('\n\n')}\n`;
}
