// The checkpoint set that travels with a world (M22): optional world.json key `checkpoints`.
import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, strToU8 } from 'fflate';
import standard from '../config/pruefpunkte.json';
import { COLUMNS, type CheckpointConfig } from '../src/model/analysis';
import { checkpointProblem, createWorld, decodeWorld, encodeWorld, readZipDirectory, extractZipEntry, worldInputHash } from '../src/world';
import { writeZip } from '../src/world/zip';

const set: CheckpointConfig = {
  version: 1,
  pruefpunkte: [{ id: 'mild', name: 'Mild', saeulen: ['binnen'], jahresmittel: { min: 5 } }],
};

/** The parsed world.json of `.world` bytes. */
function worldJson(bytes: Uint8Array): Record<string, unknown> {
  const dir = readZipDirectory(bytes);
  return JSON.parse(strFromU8(extractZipEntry(bytes, dir.get('world.json')!, 1 << 20))) as Record<string, unknown>;
}

/** `bytes` with `checkpoints` set to `value` in world.json, as another writer might leave it. */
function withRaw(bytes: Uint8Array, value: unknown): Uint8Array {
  const dir = readZipDirectory(bytes);
  const entries = new Map([...dir].map(([n, info]) => [n, extractZipEntry(bytes, info, 1 << 22)]));
  entries.set('world.json', strToU8(JSON.stringify({ ...worldJson(bytes), checkpoints: value })));
  return writeZip(entries);
}

describe('checkpoints in a world file', () => {
  it('the set and its source come back; the input hash does not depend on them', () => {
    const doc = createWorld({ height: 4 });
    const before = worldInputHash(doc);
    doc.checkpoints = { source: 'mein-satz.json', config: set };
    const back = decodeWorld(encodeWorld(doc));
    expect(back.warnings).toEqual([]);
    expect(back.doc.checkpoints).toEqual({ source: 'mein-satz.json', config: set });
    expect(worldInputHash(back.doc)).toBe(before);
  });

  it('a world without the key stays without it, byte for byte', () => {
    const bytes = encodeWorld(createWorld({ height: 4 }));
    expect('checkpoints' in worldJson(bytes)).toBe(false);
    const { doc } = decodeWorld(bytes);
    expect(doc.checkpoints).toBeUndefined();
    expect(encodeWorld(doc)).toEqual(bytes);
  });

  it('removing the set removes the key; a new set inherits nothing from the old one', () => {
    const doc = createWorld({ height: 4 });
    doc.checkpoints = { source: 'a.json', config: { ...set, hinweis: 'from A' } };
    const read = decodeWorld(encodeWorld(doc)).doc;
    read.checkpoints = { source: 'b.json', config: set };
    expect(worldJson(encodeWorld(read)).checkpoints).toEqual({ source: 'b.json', config: set });
    delete read.checkpoints;
    expect('checkpoints' in worldJson(encodeWorld(read))).toBe(false);
  });

  it('unknown keys inside the key survive load and save', () => {
    const bytes = withRaw(encodeWorld(createWorld({ height: 4 })), { source: 's', config: { ...set, later: 1 }, note: 'x' });
    const again = encodeWorld(decodeWorld(bytes).doc);
    expect(worldJson(again).checkpoints).toEqual({ source: 's', config: { ...set, later: 1 }, note: 'x' });
  });

  it('an unusable value is reported, ignored and not written again; writing one is refused', () => {
    const plain = encodeWorld(createWorld({ height: 4 }));
    for (const bad of [null, 5, { source: 's' }, { config: set }, { source: 's', config: { pruefpunkte: [null] } }]) {
      const r = decodeWorld(withRaw(plain, bad));
      expect(r.doc.checkpoints).toBeUndefined();
      expect(r.warnings.join()).toContain('the standard checkpoints are used');
      expect('checkpoints' in worldJson(encodeWorld(r.doc))).toBe(false);
    }
    const doc = createWorld({ height: 4 });
    doc.checkpoints = { source: 's', config: { pruefpunkte: [{ id: 'x' }] } as unknown as CheckpointConfig };
    expect(() => encodeWorld(doc)).toThrow(/pruefpunkte\[0\]\.name/);
  });

  it('accepts the standard set and every column; names the first bad key', () => {
    expect(checkpointProblem(standard)).toBeNull();
    expect(checkpointProblem({ pruefpunkte: [{ id: 'a', name: 'A', saeulen: COLUMNS }] })).toBeNull();
    expect(checkpointProblem({})).toEqual({ at: null, key: 'pruefpunkte' });
    expect(checkpointProblem({ pruefpunkte: [set.pruefpunkte[0], { id: 'b', name: 'B', saeulen: ['binen'] }] })).toEqual({ at: 1, key: 'saeulen' });
  });

  const dir = mkdtempSync(join(tmpdir(), 'demiurg-cp-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const cli = (script: string, ...args: string[]) =>
    spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', `scripts/${script}.ts`, ...args], { encoding: 'utf8' });

  it('sim --world uses the set of the file, and world inspect names it', () => {
    const doc = createWorld({ height: 4 });
    doc.checkpoints = { source: 'mein-satz.json', config: set };
    const file = join(dir, 'w.world');
    writeFileSync(file, encodeWorld(doc));
    const sim = cli('sim', 'checkpoints', '--world', file, '--json');
    expect(sim.status).toBe(0);
    expect((JSON.parse(sim.stdout) as { id: string }[]).map((c) => c.id)).toEqual(['mild']);
    const info = cli('world', 'inspect', file);
    expect(info.stdout).toMatch(/checkpoints\s+1 from "mein-satz\.json"/);
    expect(info.stdout).toContain('none (all content understood)');
  }, 30000);
});
