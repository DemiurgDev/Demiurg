// Words for the codes the model returns: warnings, wind belts, notes of the moons, the checkpoints and the Azgaar
// export, the labels of columns and zones, and the name of an edited world. The only place where a model code becomes
// a sentence (the flags of the constellation: src/ui/constellation.ts).
// Contract: no DOM, no store (the sim CLI uses it too); every text goes through t() at call time, every number
// through the locale formatter.
import { fmtFixed } from '../i18n/format';
import { t } from '../i18n/t';
import {
  COLUMN_LABEL, HUMIDITY_LABEL, ZONE_LABEL,
  type AzgaarNote, type BeltKind, type BeltSpan, type CheckpointNote, type CheckpointValue, type ColumnKey, type Humidity, type ModelWarning, type Zone,
} from '../model/analysis';
import type { MoonNote } from '../model/moons';
import type { PlanetFlag } from '../model/planet';
import { CHANGED_SUFFIX } from '../presets/demo';

export const columnLabel = (k: ColumnKey): string => t(COLUMN_LABEL[k]);
export const zoneLabel = (z: Zone): string => t(ZONE_LABEL[z]);
export const humidityLabel = (h: Humidity): string => t(HUMIDITY_LABEL[h]);

/** A world's name as shown: preset names are translated, also with the mark of an edited preset. */
export function worldName(name: string): string {
  return name.endsWith(CHANGED_SUFFIX) ? `${t(name.slice(0, -CHANGED_SUFFIX.length))} ${t('(geändert)')}` : t(name);
}

export function planetFlagText(f: PlanetFlag): string {
  return f.code === 'highGravity'
    ? t('Oberflächenschwerkraft {g} g liegt über 1,3 g. Große Lebewesen wären benachteiligt.', { g: fmtFixed(f.g, 2) })
    : t('Nötige Dichte {rho} g/cm³ liegt unter ~3 g/cm³. Ein Gesteinsplanet dieser Größe wird durch sein Eigengewicht stärker verdichtet. Das ginge nur als sehr wasser- bzw. eisreicher Planet mit kaum Metallkern.', { rho: fmtFixed(f.rho, 2) });
}

/** A distance limit: whole numbers without decimals ("8"), others with two. */
const limit = (v: number): string => fmtFixed(v, Number.isInteger(v) ? 0 : 2);

export function warningText(w: ModelWarning): string {
  switch (w.code) {
    case 'highGravity':
    case 'lowDensity':
      return planetFlagText(w);
    case 'guestResonance':
      return t('Bahnhalbachse 33–36 AE: Die Achsneigung wird hier chaotisch (Säkularresonanz).');
    case 'guestKozai':
      return t('Bahnneigung {i}° ≥ 39°: Kozai-Effekt pumpt die Exzentrizität der Planetenbahn über Jahrtausende auf.', { i: fmtFixed(w.inclinationDeg, 0) });
    case 'guestKozaiNear':
      return t('Bahnneigung nahe der Kozai-Grenze (~39°).');
    case 'guestApproach':
      return w.level === 'rot'
        ? t('Nächste Annäherung {q} AE < {min} AE: Planetenbahn nicht mehr stabil.', { q: fmtFixed(w.periAU, 1), min: limit(8 * w.planetAU) })
        : t('Nächste Annäherung {q} AE: im Grenzbereich {min}–{max} AE.', { q: fmtFixed(w.periAU, 1), min: limit(8 * w.planetAU), max: limit(10 * w.planetAU) });
    case 'guestHolmanWiegert':
      return w.level === 'rot'
        ? t('Holman-Wiegert-Grenze {hw} AE < {a} AE: Die Planetenbahn wäre nach dieser Näherung instabil.', { hw: fmtFixed(w.limitAU, 2), a: limit(w.planetAU) })
        : t('Holman-Wiegert-Grenze {hw} AE: knapp über {a} AE.', { hw: fmtFixed(w.limitAU, 2), a: limit(w.planetAU) });
    case 'snowball':
      return t('Das Modell ist in einen Schneeball-Zustand gekippt (Eis-Albedo-Rückkopplung).');
    case 'runaway':
      return t(
        'Treibhaus-Grenze überschritten: {t} °C im globalen Mittel verlangen {olr} W/m² Abstrahlung, mehr als feuchte Luft abgeben kann (etwa {limit} W/m², Goldblatt u. a. 2013). Ein Planet mit Ozeanen verlöre hier sein Wasser; das Modell rechnet mit linearer Abstrahlung weiter, seine Temperaturen sind hier nicht belastbar.',
        { t: fmtFixed(w.globalMeanT, 0), olr: fmtFixed(w.olr, 0), limit: String(w.limit) },
      );
    case 'mapOcean':
      return t(
        'Die Karte hat {ocean} % Ozean und liegt damit außerhalb des Bereichs des Ozean-Reglers (40–90 %). Das Modell ist an der Erde geeicht (71 % Ozean): Mit mehr Ozean wird es darin kälter (mit Erd-Parametern von 17 °C bei 40 % auf 7 °C bei 100 % Ozean), weil helles Meereis dunkleres verschneites Land ersetzt; diese Steigung ist nicht geprüft. Für solche Welten ist das Ergebnis nicht belastbar.',
        { ocean: fmtFixed(100 * w.ocean, 1) },
      );
    case 'noConverge':
      return t('Einschwingen nach {years} Jahren nicht konvergiert: Die Werte driften noch.', { years: w.years });
  }
}

/** Whether the banner shows a warning as critical (red) instead of as a caution. */
export function isCriticalWarning(w: ModelWarning): boolean {
  return ('level' in w && w.level === 'rot') || w.code === 'snowball' || w.code === 'noConverge' || w.code === 'guestKozaiNear';
}

export function moonNoteText(n: MoonNote): string {
  return n === 'fallInsideRoche'
    ? t('Der Fallmond liegt innerhalb der Roche-Grenze (flüssig) und würde zerrissen.')
    : t('Der Fallmond liegt außerhalb der Synchronbahn: Er würde steigen statt sinken.');
}

export function beltName(k: BeltKind): string {
  if (k === 'trade') return t('Passat (Ostwind)');
  return k === 'westerlies' ? t('Westwind') : t('Polare Ostwinde');
}

/** The note of an Azgaar wind tier that more than one belt covers; '' when one belt covers it. */
export function tierNoteText(spans: readonly BeltSpan[]): string {
  if (!spans.length) return '';
  return t('gemischt: {belts}', { belts: spans.map((s) => `${beltName(s.kind)} ${Math.round(s.from)}–${Math.round(s.to)}°`).join(', ') });
}

export function azgaarNoteText(n: AzgaarNote): string {
  switch (n.code) {
    case 'noSeasons':
      return t('Azgaar kennt keine Jahreszeiten und keine Achsneigung. Übertragbar sind nur Jahresmittel. Die Jahresamplitude (bei 50°: Küste {coast} K, Binnenland {inland} K) musst du bei Biomen und Kulturen selbst berücksichtigen.', {
        coast: fmtFixed(n.amp50Coast, 0),
        inland: fmtFixed(n.amp50Inland, 0),
      });
    case 'tropics':
      // a decimal point in both languages, as the German line has always had it (docs/OPEN.md, M20)
      return t('Wendekreise bei ±{tropic}°, Polarkreise bei ±{polar}°. Azgaar-Biome sind auf die Erde (23,4°) zugeschnitten.', {
        tropic: n.obliquityDeg.toFixed(1),
        polar: (90 - n.obliquityDeg).toFixed(1),
      });
    case 'cells':
      return t('Azgaar-Windstufen sind fest 30° breit. Hier liegt die Hadley-Grenze bei {hadley}° und die Grenze Westwind/Polar bei {ferrel}° (Abschätzung).', {
        hadley: fmtFixed(n.hadleyDeg, 0),
        ferrel: fmtFixed(n.ferrelDeg, 0),
      });
    case 'dryBelt':
      return t('Trockengürtel bei {from}–{to}° Breite. Dort in Azgaar die Niederschläge bzw. Wüsten-Biome prüfen.', { from: fmtFixed(n.from, 0), to: fmtFixed(n.to, 0) });
  }
}

export const checkpointNoteText = (n: CheckpointNote): string => (n === 'ringOff' ? t('Ring ist ausgeschaltet.') : t('Gaststern ist ausgeschaltet.'));

export function checkpointValueLabel(k: CheckpointValue): string {
  if (k === 'polarNightDays') return t('Tage Polarnacht');
  return k === 'winterLoss' ? t('Verlust Winterhalbjahr') : t('max. Höhe in der Winternacht (°)');
}
