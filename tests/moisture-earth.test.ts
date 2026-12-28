// Moisture index (docs/milestones/M18.md, M26.md) through the real model on the Earth map (tests/fixtures/earth.world,
// ETOPO 2022) against the regions of config/moisture-regions.json.
// Anchors: the brief's Earth checks (Sahara, Arabia, central Australia dry; Amazon, Congo, Western Europe wet;
// the Atacama and the Indian monsoon as documented misses), the Köppen-Geiger class of each region and the share
// of Earth's land in the dry climates B, 30.2 % (Peel, Finlayson, McMahon 2007), and the published table
// (CALIBRATION.md, config/moisture-result.json), which must be the table a fresh run gives.
// A region is dry when at least half of its land is steppe or desert in the zone layer, wet at a tenth or less.
// Documented misses stand as test.fails, so that each turns red on the day it is met and the published text
// must be renewed.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import published from '../config/moisture-result.json';
import { MOISTURE_DEFAULTS, MOIST_ZONE_ORDER, STEPPE_INDEX, deriveSurface, meanMarch, moistureField, oceanShareOk } from '../src/climate2d';
import { decodeWorld } from '../src/world';
import { runFull } from '../scripts/lib/run';
import { DOC_FILE, EARTH_DRY_SHARE, buildMoisture, docBlock, loadRegions, moistureReport, resultJson } from '../scripts/lib/moisture';

const { doc } = decodeWorld(new Uint8Array(readFileSync(new URL('./fixtures/earth.world', import.meta.url))));
const report = moistureReport(doc, doc.params, 'tests/fixtures/earth.world');
const row = (id: string) => {
  const r = report.rows.find((x) => x.id === id);
  if (!r) throw new Error(`no region ${id}`);
  return r;
};

describe('Earth: the published moisture table', () => {
  test('config/moisture-result.json is what a fresh run gives', () => {
    expect(JSON.parse(resultJson(report))).toEqual(published);
  });

  test('CALIBRATION.md holds the table of that run', () => {
    const text = readFileSync(new URL(`../${DOC_FILE}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(text).toContain(docBlock(report));
  });

  test('every region has land on the Earth map, a Köppen class and the status the model gives it', () => {
    const regions = loadRegions();
    expect(regions.filter((r) => r.brief).map((r) => r.id)).toEqual(['sahara', 'arabia', 'australia', 'amazon', 'congo', 'westeurope', 'atacama', 'india-west']);
    expect(report.rows.length).toBe(regions.length);
    for (const r of report.rows) {
      expect(r.landCells).toBeGreaterThan(50);
      expect(r.koeppen).toMatch(/^[A-E]/);
      expect(r.koeppen.startsWith('B')).toBe(r.expect === 'dry');
      expect(`${r.id}: ${r.ok ? 'met' : 'missed'}`).toBe(`${r.id}: ${r.status}`);
      if (r.status === 'missed') expect((r.note ?? '').length).toBeGreaterThan(40);
    }
  });
});

describe('Earth: the checks of the brief', () => {
  for (const id of ['sahara', 'arabia', 'australia']) {
    test(`${id} is dry: at least half steppe or desert`, () => {
      expect(row(id).found).toBe('dry');
    });
    // the bound of M18, kept as it was: central Australia misses it by 0.001 since M26
    (id === 'australia' ? test.fails : test)(`${id}: mean index below 0.2`, () => {
      expect(row(id).index).toBeLessThan(0.2);
    });
  }

  for (const id of ['amazon', 'congo', 'westeurope']) {
    test(`${id} is wet: at most a tenth steppe or desert, mean index above 0.4`, () => {
      expect(row(id).found).toBe('wet');
      expect(row(id).index).toBeGreaterThan(0.4);
    });
  }

  test('the driest wet region is at least twice as moist as the wettest dry one', () => {
    const dry = Math.max(...['sahara', 'arabia', 'australia'].map((id) => row(id).index));
    const wet = Math.min(...['amazon', 'congo', 'westeurope'].map((id) => row(id).index));
    expect(wet).toBeGreaterThan(2 * dry);
  });

  // The brief expected a miss here. The model has the Atacama dry, but not for Earth's reason (the cold current
  // is not modelled): its trade wind arrives across the continent and the Andes (CALIBRATION.md).
  test('the Atacama is dry (the brief expected a miss)', () => {
    expect(row('atacama').found).toBe('dry');
  });

  test.fails('documented miss: the west coast of India is wet (half of it is steppe: the slanted trade wind comes dry from inner Asia, CALIBRATION.md)', () => {
    expect(row('india-west').found).toBe('wet');
  });
});

describe('Earth: further regions and the whole map', () => {
  test('the Siberian taiga is not dry although its index is below the steppe limit of warm land: cold needs little water', () => {
    expect(row('greatbasin').found).toBe('dry');
    expect(row('siberia').found).toBe('wet');
    expect(row('siberia').index).toBeLessThan(STEPPE_INDEX);
  });

  test('Patagonia lies in a rain shadow: its march is under half of that at the Chilean coast', () => {
    // 44° S, 73° W is the windward coast; the box of the region lies east of the crest
    const run = runFull(doc.params, { surface: deriveSurface(doc) });
    const { m } = buildMoisture(doc, run.r, doc.params);
    const j = Math.round((90 + 44) / (180 / doc.height));
    const at = (lon: number): number => meanMarch(m, j * doc.width + Math.round((lon + 180) / (360 / doc.width)));
    expect(at(-73)).toBeGreaterThan(0.7);
    expect(row('patagonia').march).toBeLessThan(at(-73) / 2);
  });

  for (const [id, why] of [
    ['useast', 'four tenths of it, inland, are steppe'],
    ['sechina', 'the hills behind the coast are steppe'],
    ['sebrazil', 'the interior behind the coastal range is steppe'],
  ] as const) {
    test.fails(`documented miss: ${id} is wet (${why}, CALIBRATION.md)`, () => {
      expect(row(id).found).toBe('wet');
    });
  }

  test('humid east coasts (M26): Queensland and New South Wales are wet; none of the misses is desert, and all are far moister than with zonal winds', () => {
    for (const id of ['queensland', 'newsouthwales']) expect(`${id} ${row(id).found}`).toBe(`${id} wet`);
    // the indices of M18 were 0.042 and 0.092, with 100 % and 82 % desert
    for (const id of ['useast', 'sechina', 'sebrazil']) {
      expect(row(id).desert).toBeLessThan(0.01);
      expect(row(id).index).toBeGreaterThan(0.2);
    }
  });

  for (const [id, why] of [
    ['somalia', 'it is wet: a windward coast in the rain belt for most of the year'],
    ['patagonia', 'a tenth of it is steppe: the index stays just above the limit'],
  ] as const) {
    test.fails(`documented miss: ${id} is dry (${why}, CALIBRATION.md)`, () => {
      expect(row(id).found).toBe('dry');
    });
  }

  test('with the orography switched off the rain shadows go and the humid coasts reach inland: mountains hold the model\'s moisture back', () => {
    // a scale height far above any mountain and no weight on forced rain: the march then sees coasts only
    const flat = moistureReport(doc, doc.params, 'tests/fixtures/earth.world', { ...MOISTURE_DEFAULTS, vapourScaleM: 1e9, upliftKm: 0 });
    const at = (id: string) => flat.rows.find((r) => r.id === id)!;
    for (const id of ['atacama', 'greatbasin', 'patagonia', 'useast', 'sechina', 'india-west']) expect(`${id} ${at(id).found}`).toBe(`${id} wet`);
    expect(at('sahara').found).toBe('dry');
    expect(flat.dryShare).toBeLessThan(report.dryShare - 0.05); // 10.8 % against 31.7 %
  });

  test(`steppe and desert cover 25 to 35 % of the land (M26), within 5 points of Earth's ${EARTH_DRY_SHARE * 100} %; desert is not more than a third`, () => {
    expect(report.dryShare).toBeGreaterThan(0.25);
    expect(report.dryShare).toBeLessThan(0.35);
    expect(Math.abs(report.dryShare - EARTH_DRY_SHARE)).toBeLessThan(0.05);
    expect(report.zoneShare[MOIST_ZONE_ORDER.indexOf('wueste')]).toBeLessThan(1 / 3);
  });

  test('Earth is inside the range of sea share the method was made for', () => {
    expect(report.oceanShare).toBeCloseTo(0.709, 2);
    expect(oceanShareOk(report.oceanShare)).toBe(true);
  });

  test('the index is 0..1 on every land cell and NaN on the sea; march, index and zones take under 1 s on 1440 × 720', () => {
    const run = runFull(doc.params, { surface: deriveSurface(doc) });
    const { m, zones, ms } = buildMoisture(doc, run.r, doc.params);
    expect(doc.width * doc.height).toBe(1440 * 720);
    expect(ms.march + ms.fields).toBeLessThan(1000);
    const v = moistureField(m);
    let bad = 0;
    for (let k = 0; k < v.length; k++) {
      const land = doc.elevation[k] > doc.seaLevelM;
      if (land ? !(v[k] >= 0 && v[k] <= 1) : !Number.isNaN(v[k])) bad++;
      if (land !== zones[k] > 0) bad++;
    }
    expect(bad).toBe(0);
  });
});
