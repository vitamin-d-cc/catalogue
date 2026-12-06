import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { verifierPr } from '../bin/verifier-pr.mjs';
import { fermerReseau } from '../src/verifier.mjs';
import { copieDepot, ecrire, nettoyer } from './aide.mjs';

// Résolveur bouchonné : la première résolution (pré-vérification) répond une adresse publique,
// les suivantes (connexion par l'Agent) répondent 127.0.0.1. C'est le DNS rebinding :
// seul le connect.lookup filtrant de l'Agent peut l'arrêter.
const dns = vi.hoisted(() => ({ appels: 0 }));
vi.mock('node:dns/promises', async (importOriginal) => {
  const vrai = await importOriginal();
  const lookup = vi.fn(async (hote, options) => {
    if (hote !== 'rebind.example.org') return vrai.lookup(hote, options);
    dns.appels += 1;
    return [{ address: dns.appels === 1 ? '93.184.216.34' : '127.0.0.1', family: 4 }];
  });
  return { ...vrai, lookup, default: { ...vrai.default, lookup } };
});

let serveur;
afterEach(async () => {
  await new Promise((r) => (serveur ? serveur.close(r) : r()));
  serveur = undefined;
  await fermerReseau();
  await nettoyer();
});

describe('verifierPr sans outils injectés : le chemin réel', () => {
  it('les liens passent par l’Agent à lookup filtrant (DNS rebinding vers 127.0.0.1 : aucune connexion)', async () => {
    let connexions = 0;
    serveur = createServer((req, res) => res.end('ok'));
    serveur.on('connection', () => { connexions += 1; });
    await new Promise((r) => serveur.listen(0, '127.0.0.1', r));
    const port = serveur.address().port;

    const base = await copieDepot('valide');
    const pr = await copieDepot('valide');
    // Une œuvre sans dépôt de code : aucune requête aux forges, seul le lien est vérifié.
    await ecrire(pr, 'solutions/livre.yml', [
      'id: livre', 'nom: Livre', 'phrase: Un livre.', 'description: Un livre libre.', 'categorie: livres',
      'nature: oeuvre', 'auteurs:', '  - alice', 'licence: CC0-1.0', 'formats:', '  - pdf',
      'liens:', `  site: https://rebind.example.org:${port}/`, 'ajoutee_le: 2026-12-06', '',
    ].join('\n'));

    const constats = await verifierPr({ base, pr, fichiers: ['solutions/livre.yml'], auteurPr: { forge: 'github', login: 'alice' } });
    const liens = constats.filter((c) => c.regle === 'liens');
    expect(liens).toHaveLength(1);
    expect(liens[0].statut).toBe('a_juger');
    expect(liens[0].message).toContain('adresse non publique');
    expect(dns.appels).toBeGreaterThanOrEqual(2);
    expect(connexions).toBe(0);
  });
});
