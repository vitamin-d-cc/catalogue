#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fetch } from 'undici';
import { chargerDepot } from '../src/charger.mjs';
import { validerDepot } from '../src/valider.mjs';
import { clientForge } from '../src/forges.mjs';
import { verifierSolution, fermerReseau } from '../src/verifier.mjs';
import { construireIndex } from '../src/index.mjs';

const [racine, sortie] = process.argv.slice(2);
if (!racine || !sortie) {
  console.error('Usage : node bin/index.mjs <racine> <sortie.json>');
  process.exit(2);
}

async function main() {
  const depot = await chargerDepot(racine);
  const refus = [...depot.constats, ...(await validerDepot(depot, racine))].filter((c) => c.statut === 'refuse');
  if (refus.length > 0) {
    for (const c of refus) console.error(`${c.fichier} [${c.regle}] : ${c.message}`);
    console.error('Le dépôt est invalide : l’index n’est pas construit.');
    return 1;
  }

  // Sans auteur de PR ni liens : seule la règle « licence » est produite.
  const contexte = {
    contributeurs: depot.contributeurs,
    verifierLiens: false,
    fetch,
    forge: (url) => clientForge(url, { fetch, jetons: { github: process.env.GITHUB_TOKEN } }),
  };
  const verifications = new Map(
    await Promise.all(
      [...depot.solutions.values()].map(async (fiche) => [fiche.id, await verifierSolution(fiche, contexte)]),
    ),
  );

  const index = construireIndex(depot, verifications, new Date().toISOString());
  await mkdir(path.dirname(path.resolve(sortie)), { recursive: true });
  await writeFile(sortie, `${JSON.stringify(index, null, 2)}\n`);
  return 0;
}

try {
  process.exitCode = await main();
} finally {
  await fermerReseau();
}
