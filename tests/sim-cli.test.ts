import { describe, expect, it } from 'vitest';
import { ENUMS, f, flatten, nearPaths, parseArgs, parseScan, setPath, splitSets, table, UsageError } from '../scripts/lib/cli';
import { earthPreset } from '../src/model/params';
import { skyPreset } from '../src/presets/demo';

describe('sim-cli Hilfsfunktionen', () => {
  it('parseArgs: Befehl, Optionen, Flags', () => {
    const a = parseArgs(['scan', 'a=1:2:1', '--preset', 'earth', '--json', '--set=x=1'], ['summary', 'scan']);
    expect(a.cmd).toBe('scan');
    expect(a.pos).toEqual(['a=1:2:1']);
    expect(a.opts.preset).toEqual(['earth']);
    expect(a.opts.json).toEqual(['true']);
    expect(a.opts.set).toEqual(['x=1']);
    expect(parseArgs(['--json'], ['summary']).cmd).toBe('summary');
    expect(parseArgs(['-h'], ['summary']).opts.help).toEqual(['true']);
    expect(() => parseArgs(['--preset'], [])).toThrow(UsageError);
  });
  it('parseArgs: unbekannte Optionen und Werte an Flags sind Fehler', () => {
    expect(() => parseArgs(['--presett', 'earth'], ['summary'])).toThrow(/unknown option --presett/);
    expect(() => parseArgs(['--no-ring'], ['summary'])).toThrow(UsageError);
    expect(() => parseArgs(['--json=false'], ['summary'])).toThrow(/takes no value/);
  });
  it('setPath: Typen und Fehler mit Vorschlägen', () => {
    const p = skyPreset() as unknown as Record<string, unknown>;
    setPath(p, 'planet.obliquityDeg', '30');
    setPath(p, 'guest.enabled', 'false');
    setPath(p, 'planet.landMode', 'earth');
    const q = p as unknown as ReturnType<typeof skyPreset>;
    expect(q.planet.obliquityDeg).toBe(30);
    expect(q.guest.enabled).toBe(false);
    expect(q.planet.landMode).toBe('earth');
    expect(() => setPath(p, 'planet.obliquityDeg', 'x')).toThrow(/not a number/);
    expect(() => setPath(p, 'obliquityDeg', '1')).toThrow(UsageError);
    expect(() => setPath(p, 'tilt.obliquityDeg', '1')).toThrow(/near: planet\.obliquityDeg/);
    expect(() => setPath(p, 'planet', '1')).toThrow(/unknown path/);
    // ohne ähnlichen Namen: Geschwister, sonst die Gruppen
    expect(() => setPath(p, 'planet.tilt', '1')).toThrow(/near: planet\.obliquityDeg planet\.radiusRE/);
    expect(() => setPath(p, 'tilt', '1')).toThrow(/groups: name planet sun/);
  });
  it('setPath: feste Werte für Zeichenketten, passend zu den Voreinstellungen', () => {
    const p = skyPreset() as unknown as Record<string, unknown>;
    expect(() => setPath(p, 'planet.landMode', 'Earth')).toThrow(/use uniform\|earth/);
    for (const preset of [earthPreset(), skyPreset()]) {
      const leaves = new Map(flatten(preset));
      for (const [path, allowed] of Object.entries(ENUMS)) expect(allowed).toContain(leaves.get(path));
    }
  });
  it('parseScan und splitSets', () => {
    expect(parseScan('sun.luminosity=1:1.2:0.1').values).toEqual([1, 1.1, 1.2]);
    expect(parseScan('a.b=30:28:-1').values).toEqual([30, 29, 28]);
    expect(parseScan('a=1:1:1').values).toEqual([1]);
    expect(() => parseScan('a=1:2:0')).toThrow(UsageError);
    expect(() => parseScan('a=2:1:1')).toThrow(UsageError);
    expect(() => parseScan('a=x:2:1')).toThrow(UsageError);
    expect(splitSets('a.b=1,c.d=x')).toEqual([['a.b', '1'], ['c.d', 'x']]);
    expect(splitSets('name=Foo, Bar,a.b=1')).toEqual([['name', 'Foo, Bar'], ['a.b', '1']]);
    expect(() => splitSets('name')).toThrow(UsageError);
  });
  it('flatten, nearPaths, f', () => {
    expect(flatten({ a: { b: 1 }, c: true })).toEqual([['a.b', 1], ['c', true]]);
    expect(nearPaths(['x.tilt', 'y.z'], 'tilt')).toEqual(['x.tilt']);
    expect(f(-0.04)).toBe('0.0');
    expect(f(14.26)).toBe('14.3');
  });
  it('table: Zahlenspalten rechts, Textspalten links, keine Leerzeichen am Zeilenende', () => {
    const t = table([['lat', 'zonal', 'zone', 'tip'], ['89', '-17.2', 'eis', '<0.8000'], ['-1', '6.4', 'tropisch', '1.0117']]);
    expect(t.split('\n')).toEqual(['lat zonal zone         tip', '89  -17.2 eis      <0.8000', '-1    6.4 tropisch  1.0117']);
  });
});
