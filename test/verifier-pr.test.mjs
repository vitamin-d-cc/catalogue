import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { constat } from '../src/constat.mjs';
import { verifierContributeur, verifierRetrait, verifierSolution } from '../src/verifier.mjs';
import { verifierPr } from '../bin/verifier-pr.mjs';
import { copieDepot, ecrire, nettoyer } from './aide.mjs';

vi.mock('../src/verifier.mjs', async (importOriginal) => {
  const vrai = await importOriginal();
  return {
    ...vrai,
    verifierSolution: vi.fn(async (fiche) => [constat(`solutions/${fiche.id}.yml`, 'licence', 'ok', 'Licence confirmée.')]),
    verifierRetrait: vi.fn(vrai.verifierRetrait),
    verifierContributeur: vi.fn(vrai.verifierContributeur),
  };
});

beforeEach(() => vi.clearAllMocks());
afterEach(nettoyer);

const racineProjet = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const executer = promisify(execFile);
const regle = (constats, nom) => constats.filter((c) => c.regle === nom);
const refus = (constats) => constats.filter((c) => c.statut === 'refuse');

async function depots() {
  return { base: await copieDepot('valide'), pr: await copieDepot('valide') };
}

const verifier = (base, pr, fichiers, login = 'alice') =>
  verifierPr({ base, pr, fichiers, auteurPr: { forge: 'github', login } });

async function remplacer(racine, relatif, avant, apres) {
  const chemin = path.join(racine, relatif);
  await writeFile(chemin, (await readFile(chemin, 'utf8')).replace(avant, apres));
}

describe('périmètre', () => {
  it.each(['package.json', 'src/verifier.mjs', '.github/workflows/verifier.yml', 'README.md', 'solutionsx/a.yml'])(
    '%s modifié : refuse',
    async (fichier) => {
      const { base, pr } = await depots();
      const constats = await verifier(base, pr, [fichier]);
      expect(regle(constats, 'perimetre')).toEqual([
        expect.objectContaining({
          fichier,
          statut: 'refuse',
          message: 'L’outillage du dépôt ne se modifie pas par une proposition : ouvrir une issue.',
        }),
      ]);
    },
  );

  it.each(['kdelfour', 'KDelfour'])('PR de %s : outillage modifié par Kevin, ok', async (login) => {
    const { base, pr } = await depots();
    const constats = await verifier(base, pr, ['package.json', 'src/verifier.mjs'], login);
    expect(regle(constats, 'perimetre')).toEqual([
      expect.objectContaining({ fichier: 'package.json', statut: 'ok', message: 'Outillage modifié par Kevin.' }),
      expect.objectContaining({ fichier: 'src/verifier.mjs', statut: 'ok', message: 'Outillage modifié par Kevin.' }),
    ]);
    expect(refus(constats)).toEqual([]);
  });

  it('PR de kdelfour : un lien symbolique reste refusé', async () => {
    const { base, pr } = await depots();
    await symlink('/etc/passwd', path.join(pr, 'lien'));
    const constats = await verifier(base, pr, ['lien'], 'kdelfour');
    expect(refus(constats)).toEqual([expect.objectContaining({ fichier: 'lien', message: expect.stringContaining('lien symbolique') })]);
  });

  it('solutions/, contributeurs/ et medias/ sont dans le périmètre', async () => {
    const { base, pr } = await depots();
    const constats = await verifier(base, pr, ['solutions/exemple.yml', 'contributeurs/alice.yml', 'medias/exemple/icone.png']);
    expect(regle(constats, 'perimetre')).toEqual([]);
    expect(refus(constats)).toEqual([]);
  });

  it('un nom de fichier avec un caractère de contrôle : refuse', async () => {
    const { base, pr } = await depots();
    const constats = await verifier(base, pr, ['solutions/a\tb.yml']);
    expect(regle(constats, 'perimetre')[0].statut).toBe('refuse');
  });

  it('un lien symbolique ajouté dans medias/ : refuse, et l’arborescence de la PR n’est pas lue', async () => {
    const { base, pr } = await depots();
    await rm(path.join(pr, 'medias/exemple/icone.png'));
    await symlink('/etc/hostname', path.join(pr, 'medias/exemple/icone.png'));
    const constats = await verifier(base, pr, ['medias/exemple/icone.png']);
    expect(regle(constats, 'perimetre')).toEqual([
      expect.objectContaining({ fichier: 'medias/exemple/icone.png', statut: 'refuse', message: expect.stringContaining('lien symbolique') }),
    ]);
    expect(verifierSolution).not.toHaveBeenCalled();
  });

  it('un dossier remplacé par un lien symbolique : refuse', async () => {
    const { base, pr } = await depots();
    await rm(path.join(pr, 'medias/exemple'), { recursive: true });
    await symlink('/etc', path.join(pr, 'medias/exemple'));
    const constats = await verifier(base, pr, ['medias/exemple']);
    expect(regle(constats, 'perimetre')[0]).toMatchObject({ fichier: 'medias/exemple', statut: 'refuse' });
    expect(constats.filter((c) => c.regle !== 'perimetre')).toEqual([]);
  });

  it('un lien symbolique hors du périmètre est refusé deux fois : outillage et lien', async () => {
    const { base, pr } = await depots();
    await symlink('/etc/passwd', path.join(pr, 'lien'));
    const constats = await verifier(base, pr, ['lien']);
    expect(regle(constats, 'perimetre')).toHaveLength(2);
  });
});

describe('fiches solutions', () => {
  it('fiche ajoutée : verifierSolution sans avant, auteur et contributeurs de la base dans le contexte', async () => {
    const { base, pr } = await depots();
    await rm(path.join(base, 'solutions/exemple.yml'));
    await verifier(base, pr, ['solutions/exemple.yml', 'medias/exemple/icone.png', 'medias/exemple/capture-1.png'], 'Alice');
    expect(verifierSolution).toHaveBeenCalledTimes(1);
    const [fiche, contexte] = verifierSolution.mock.calls[0];
    expect(fiche.id).toBe('exemple');
    expect(contexte.avant).toBeUndefined();
    expect(contexte.auteurPr).toEqual({ forge: 'github', login: 'Alice' });
    expect(contexte.contributeurs.get('alice').identifiant).toBe('alice');
    expect(contexte.contributeursAvant.get('alice').identifiant).toBe('alice');
  });

  it('fiche modifiée : verifierSolution avec avant lu dans la base', async () => {
    const { base, pr } = await depots();
    await remplacer(pr, 'solutions/exemple.yml', 'nom: Exemple', 'nom: Exemple modifié');
    await verifier(base, pr, ['solutions/exemple.yml']);
    const [fiche, contexte] = verifierSolution.mock.calls[0];
    expect(fiche.nom).toBe('Exemple modifié');
    expect(contexte.avant.nom).toBe('Exemple');
  });

  it('les contributeurs d’avant viennent de la base, ceux d’après de la PR', async () => {
    const { base, pr } = await depots();
    await remplacer(pr, 'contributeurs/alice.yml', 'identifiant: alice', 'identifiant: mallory');
    await verifier(base, pr, ['solutions/exemple.yml', 'contributeurs/alice.yml'], 'mallory');
    const [, contexte] = verifierSolution.mock.calls[0];
    expect(contexte.contributeursAvant.get('alice').identifiant).toBe('alice');
    expect(contexte.contributeurs.get('alice').identifiant).toBe('mallory');
  });

  it('fiche supprimée : verifierRetrait avec la fiche de la base', async () => {
    const { base, pr } = await depots();
    await rm(path.join(pr, 'solutions/exemple.yml'));
    await rm(path.join(pr, 'medias/exemple'), { recursive: true });
    const constats = await verifier(base, pr, ['solutions/exemple.yml', 'medias/exemple/icone.png', 'medias/exemple/capture-1.png'], 'mallory');
    expect(verifierSolution).not.toHaveBeenCalled();
    expect(verifierRetrait).toHaveBeenCalledTimes(1);
    const [ficheAvant, contexte] = verifierRetrait.mock.calls[0];
    expect(ficheAvant.nom).toBe('Exemple');
    expect(contexte.contributeursAvant.get('alice').identifiant).toBe('alice');
    expect(regle(constats, 'identite')[0]).toMatchObject({ fichier: 'solutions/exemple.yml', statut: 'a_juger' });
  });

  it('média modifié : la vérification porte sur la fiche de son dossier, avec avant', async () => {
    const { base, pr } = await depots();
    await writeFile(path.join(pr, 'medias/exemple/capture-1.png'), 'autre image');
    await verifier(base, pr, ['medias/exemple/capture-1.png']);
    expect(verifierSolution).toHaveBeenCalledTimes(1);
    const [fiche, contexte] = verifierSolution.mock.calls[0];
    expect(fiche.id).toBe('exemple');
    expect(contexte.avant.id).toBe('exemple');
  });

  it('média sans fiche : refuse', async () => {
    const { base, pr } = await depots();
    await ecrire(pr, 'medias/orphelin/image.png', 'x');
    const constats = await verifier(base, pr, ['medias/orphelin/image.png']);
    expect(regle(constats, 'medias')).toEqual([
      expect.objectContaining({ fichier: 'medias/orphelin/image.png', statut: 'refuse' }),
    ]);
  });

  it('fiche invalide dans la PR : refusée par le chargement, ni vérifiée ni prise pour un retrait', async () => {
    const { base, pr } = await depots();
    await writeFile(path.join(pr, 'solutions/exemple.yml'), 'id: [');
    const constats = await verifier(base, pr, ['solutions/exemple.yml']);
    expect(regle(constats, 'yaml')[0].statut).toBe('refuse');
    expect(verifierSolution).not.toHaveBeenCalled();
    expect(verifierRetrait).not.toHaveBeenCalled();
  });

  it('les vérifications reçoivent les liens à vérifier et une forge', async () => {
    const { base, pr } = await depots();
    await verifier(base, pr, ['solutions/exemple.yml']);
    const [, contexte] = verifierSolution.mock.calls[0];
    expect(contexte.verifierLiens).toBe(true);
    expect(typeof contexte.forge).toBe('function');
  });
});

describe('fiches contributeurs', () => {
  it('modifiée : verifierContributeur(avant de la base, après de la PR)', async () => {
    const { base, pr } = await depots();
    await remplacer(pr, 'contributeurs/alice.yml', 'identifiant: alice', 'identifiant: mallory');
    const constats = await verifier(base, pr, ['contributeurs/alice.yml'], 'mallory');
    const [avant, apres, contexte] = verifierContributeur.mock.calls[0];
    expect(avant.identifiant).toBe('alice');
    expect(apres.identifiant).toBe('mallory');
    expect(contexte.auteurPr).toEqual({ forge: 'github', login: 'mallory' });
    expect(regle(constats, 'identite')[0]).toMatchObject({ fichier: 'contributeurs/alice.yml', statut: 'a_juger' });
  });

  it('ajoutée : verifierContributeur sans avant', async () => {
    const { base, pr } = await depots();
    await ecrire(pr, 'contributeurs/bob.yml', 'id: bob\nnom: Bob\nforge: github\nidentifiant: bob\n');
    await verifier(base, pr, ['contributeurs/bob.yml'], 'bob');
    const [avant, apres] = verifierContributeur.mock.calls[0];
    expect(avant).toBeUndefined();
    expect(apres.id).toBe('bob');
  });

  it('supprimée : verifierContributeur sans après', async () => {
    const { base, pr } = await depots();
    await ecrire(base, 'contributeurs/bob.yml', 'id: bob\nnom: Bob\nforge: github\nidentifiant: bob\n');
    const constats = await verifier(base, pr, ['contributeurs/bob.yml'], 'mallory');
    const [avant, apres] = verifierContributeur.mock.calls[0];
    expect(avant.id).toBe('bob');
    expect(apres).toBeUndefined();
    expect(regle(constats, 'identite')[0].statut).toBe('a_juger');
  });
});

describe('validation structurelle', () => {
  it('porte sur tout le dépôt de la PR, pas seulement les fichiers listés', async () => {
    const { base, pr } = await depots();
    await rm(path.join(pr, 'contributeurs/alice.yml'));
    await ecrire(pr, 'contributeurs/bob.yml', 'id: bob\nnom: Bob\nforge: github\nidentifiant: bob\n');
    const constats = await verifier(base, pr, ['contributeurs/bob.yml'], 'bob');
    expect(regle(constats, 'auteurs')).toEqual([
      expect.objectContaining({ fichier: 'solutions/exemple.yml', statut: 'refuse' }),
    ]);
  });

  it('une fiche cassée hors de la liste est refusée', async () => {
    const { base, pr } = await depots();
    await mkdir(path.join(pr, 'solutions'), { recursive: true });
    await writeFile(path.join(pr, 'solutions/exemple.yml'), 'id: exemple\n');
    const constats = await verifier(base, pr, ['contributeurs/alice.yml']);
    expect(regle(constats, 'schema')[0]).toMatchObject({ fichier: 'solutions/exemple.yml', statut: 'refuse' });
  });
});

describe('bin/verifier-pr.mjs', () => {
  const lancer = async (args) => {
    try {
      const { stdout, stderr } = await executer(process.execPath, [path.join(racineProjet, 'bin/verifier-pr.mjs'), ...args]);
      return { code: 0, stdout, stderr };
    } catch (e) {
      return { code: e.code, stdout: e.stdout, stderr: e.stderr };
    }
  };
  const preparer = async (liste) => {
    const { base, pr } = await depots();
    await writeFile(path.join(pr, 'liste.txt'), liste);
    const sortie = path.join(pr, 'sortie', 'rapport.md');
    const args = ['--base', base, '--pr', pr, '--fichiers', path.join(pr, 'liste.txt'), '--auteur', 'bob', '--sortie', sortie];
    return { base, pr, sortie, args };
  };

  it('sort en 1 et écrit le rapport quand un constat est refuse', async () => {
    const { sortie, args } = await preparer('package.json\n');
    const { code } = await lancer(args);
    expect(code).toBe(1);
    const rapport = await readFile(sortie, 'utf8');
    expect(rapport.startsWith('<!-- vitamin-d-catalogue -->')).toBe(true);
    expect(rapport).toContain('outillage');
  });

  it('sort en 0 sans refus', async () => {
    const { pr, sortie, args } = await preparer('contributeurs/bob.yml\n');
    await ecrire(pr, 'contributeurs/bob.yml', 'id: bob\nnom: Bob\nforge: github\nidentifiant: bob\n');
    const { code } = await lancer(args);
    expect(code).toBe(0);
    expect(await readFile(sortie, 'utf8')).toContain('Tout est conforme');
  });

  it('lit une liste séparée par des octets nuls (git diff -z)', async () => {
    const { pr, sortie, args } = await preparer('contributeurs/bob.yml\0package.json\0');
    await ecrire(pr, 'contributeurs/bob.yml', 'id: bob\nnom: Bob\nforge: github\nidentifiant: bob\n');
    const { code } = await lancer(args);
    expect(code).toBe(1);
    const rapport = await readFile(sortie, 'utf8');
    expect(rapport).toContain('`package.json`');
    expect(rapport).not.toContain('`contributeurs/bob.yml`');
  });

  it('neutralise le texte non fiable écrit dans le journal (commandes de workflow)', async () => {
    const { args } = await preparer('::error::faux\0a\rb%c\n::warning::d\0');
    const { code, stderr } = await lancer(args);
    expect(code).toBe(1);
    expect(stderr.split(/\r?\n/).filter((l) => l.startsWith('::'))).toEqual([]);
    expect(stderr).not.toMatch(/\r/);
    expect(stderr).toContain('a%0Db%25c%0A::warning::d');
    expect(stderr).toContain('::error::faux');
  });

  it('sort en 2 quand un argument manque', async () => {
    const { code, stderr } = await lancer(['--base', '.']);
    expect(code).toBe(2);
    expect(stderr).toContain('Usage');
  });
});
