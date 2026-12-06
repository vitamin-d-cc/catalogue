import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const racine = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const chemin = '.github/workflows/redeployer-site.yml';
const texte = await readFile(path.join(racine, chemin), 'utf8').catch(() => null);
const sansCommentaires = (texte ?? '').replace(/^\s*#.*$/gm, '');
const flux = texte === null ? {} : parse(texte);
const job = Object.values(flux.jobs ?? {})[0] ?? {};
const etapes = job.steps ?? [];
const etapeGh = etapes.find((e) => /gh workflow run/.test(e.run ?? ''));

describe('workflow « Redéployer le site »', () => {
  it('existe', () => {
    expect(texte).not.toBeNull();
  });

  it('se déclenche par push sur main (trois chemins) et workflow_dispatch, jamais par une PR', () => {
    expect(Object.keys(flux.on ?? {}).sort()).toEqual(['push', 'workflow_dispatch']);
    expect(flux.on.push).toEqual({
      branches: ['main'],
      paths: ['solutions/**', 'contributeurs/**', 'medias/**'],
    });
    expect(sansCommentaires).not.toMatch(/pull_request|workflow_run/);
  });

  it('ne donne aucune permission au GITHUB_TOKEN', () => {
    expect(flux.permissions).toEqual({});
  });

  it('un seul job, sur runner hébergé, limité au dépôt catalogue, sans checkout ni code du dépôt', () => {
    expect(Object.keys(flux.jobs ?? {})).toHaveLength(1);
    expect(job['runs-on']).toBe('ubuntu-latest');
    expect(job['timeout-minutes']).toBe(5);
    expect(job.if).toBe("github.repository == 'vitamin-d-cc/catalogue'");
    expect(sansCommentaires).not.toMatch(/self-hosted/);
    for (const e of etapes) {
      expect(e.uses ?? '').not.toMatch(/actions\/checkout/);
      expect(e.run ?? '').not.toMatch(/\b(node|pnpm|npm|npx)\b/);
    }
  });

  it('SITE_DEPLOY_TOKEN n’apparaît que dans l’env de l’étape qui appelle gh', () => {
    expect(etapeGh).toBeDefined();
    expect(etapeGh.env).toEqual({ GH_TOKEN: '${{ secrets.SITE_DEPLOY_TOKEN }}' });
    expect(sansCommentaires.match(/secrets\.SITE_DEPLOY_TOKEN/g)).toHaveLength(1);
  });

  it('l’étape échoue explicitement si le secret est absent, puis lance deploy.yml du site sur main', () => {
    expect(etapeGh.run).toContain('::error::SITE_DEPLOY_TOKEN absent : le site ne sera pas redéployé');
    expect(etapeGh.run).toContain('gh workflow run deploy.yml -R vitamin-d-cc/site --ref main');
    expect(etapeGh.run.indexOf('::error::')).toBeLessThan(etapeGh.run.indexOf('gh workflow run'));
  });
});
