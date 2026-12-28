// What a release depends on (M22): one version everywhere and licence notices that have their text.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const run = (...args: string[]) => spawnSync(process.execPath, args, { encoding: 'utf8' });
const json = (f: string) => JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>;

describe('release files', () => {
  it('package.json, both manifests and versions.json name one version (else: npm run -s version:sync)', () => {
    const r = run('scripts/version-sync.mjs', '--check');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(json('manifest.json')).toEqual(json('plugin/manifest.json'));
    expect(json('versions.json')[json('package.json').version as string]).toBe(json('manifest.json').minAppVersion);
  });

  it('the notices carry the licence of Demiurg and of each built-in library', () => {
    const r = run('--input-type=module', '-e', "import { scriptBanner, htmlBanner } from './scripts/lib/notices.mjs'; process.stdout.write(JSON.stringify([scriptBanner(), htmlBanner()]))");
    const [script, html] = JSON.parse(r.stdout) as string[];
    for (const text of [script, html]) {
      for (const needle of ['Demiurg Dev', 'three.js authors', 'Arjun Barrett', 'above copyright notice and this permission notice']) expect(text).toContain(needle);
    }
    expect(script.indexOf('*/')).toBe(script.length - 2);
    expect(html.slice(4, -3)).not.toContain('--');
  });
});
