// Régénère regles/spdx-osi.json depuis la liste officielle SPDX.
// Seul script autorisé à appeler le réseau pour cela ; les tests et la CI ne l'appellent jamais.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE = 'https://raw.githubusercontent.com/spdx/license-list-data/main/json/licenses.json';
const sortie = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'regles', 'spdx-osi.json');

const reponse = await fetch(SOURCE);
if (!reponse.ok) {
  throw new Error(`Téléchargement impossible (${reponse.status}) : ${SOURCE}`);
}
const { licenses } = await reponse.json();
const identifiants = licenses
  .filter((l) => l.isOsiApproved === true && l.isDeprecatedLicenseId === false)
  .map((l) => l.licenseId)
  .sort();

await mkdir(path.dirname(sortie), { recursive: true });
await writeFile(sortie, JSON.stringify(identifiants, null, 2) + '\n');
console.log(`${identifiants.length} licences écrites dans ${sortie}`);
