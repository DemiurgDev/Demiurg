// Words for the constellation: the derived lines under the sun sliders and the text of each validity flag
// (src/model/validity.ts). Used by the sidebar and by the sim CLI (which switches to English first).
// Contract: no DOM, no store; every text goes through t(), every number through fmtNum().
import { fmtNum } from '../i18n/format';
import { t } from '../i18n/t';
import { deriveConstellation, mainSequenceLuminosity, mainSequenceRadius } from '../model/constellation';
import type { Params } from '../model/params';
import { stepsPerPlanetYear } from '../model/timeaxis';
import { constellationFlags, type ValidityFlag } from '../model/validity';

/**
 * A main-sequence star of this mass: sets the mass and, as its default, the luminosity M⁴. The luminosity stays an
 * input of its own and can be set afterwards. What the mass slider and the CLI's --star do.
 */
export function setStarMass(p: Params, massMsun: number): void {
  p.sun.massMsun = massMsun;
  p.sun.luminosity = mainSequenceLuminosity(massMsun);
}

/** One sentence per flag. */
export function flagText(f: ValidityFlag): string {
  const v = f.values;
  switch (f.code) {
    case 'massRange':
      return t('Sternmasse {mass} M☉ liegt außerhalb von {min} bis {max} M☉: Die Hauptreihen-Näherungen für Leuchtkraft und Radius sind dafür nicht gedacht.', {
        mass: fmtNum(v.mass, 2),
        min: fmtNum(v.min, 1),
        max: fmtNum(v.max, 1),
      });
    case 'offMainSequence':
      return t('Leuchtkraft {luminosity} L☉ weicht um mehr als das Doppelte vom Hauptreihenwert {mainSequence} L☉ für {mass} M☉ ab: So ein Stern ist kein gewöhnlicher Hauptreihenstern.', {
        luminosity: fmtNum(v.luminosity, 3),
        mainSequence: fmtNum(v.mainSequence, 3),
        mass: fmtNum(v.mass, 2),
      });
    case 'tidalLock':
      return t('Abstand {au} AE liegt innerhalb von {limit} AE: Der Planet wäre nach einigen Milliarden Jahren wahrscheinlich gebunden rotierend (Größenordnung). Das Modell rechnet weiter mit einem rotierenden Planeten.', {
        au: fmtNum(v.au, 3),
        limit: fmtNum(v.limitAU, 2),
      });
    case 'coarseStep':
      return v.cycleYears > 0
        ? t('Der Gaststern-Zyklus ({years} Jahre) rechnet mit Schritten von {step} Erdtagen statt einem: Zykluskurve und gezeigtes Jahr können dadurch zu kalt sein. In Testrechnungen bewohnbarer Welten in 1 AE waren es im globalen Mittel etwa 0,2 bis 1,3 K und in einzelnen Monaten und Breiten bis etwa 11 K, bei anderem Abstand oder leichteren Gaststernen mehrere K im globalen Mittel. Nahe der Kippschwelle kann die Welt fälschlich vereisen.', { years: fmtNum(v.cycleYears, 0), step: fmtNum(v.stepDays, 1) })
        : t('Ein Zeitschritt dauert {step} Erdtage ({steps} Schritte je Jahr, Eichung: ein Erdtag): Der Jahresgang wird um mehrere K ungenau, am stärksten in hohen Breiten.', { step: fmtNum(v.stepDays, 1), steps: fmtNum(v.steps, 0) });
    case 'moonHill':
      return t('Ein Mond in {a} km Abstand liegt außerhalb der stabilen Zone bis {limit} km (knapp die Hälfte des Hill-Radius): Der Stern würde ihn dem Planeten entreißen.', {
        a: fmtNum(v.aKm, 0),
        limit: fmtNum(v.limitKm, 0),
      });
    case 'guestReference':
      return t('Die Grenzwerte für Gaststerne (Annäherung 8 bis 10 AE, 33 bis 36 AE, Kozai-Winkel) gelten für 1 M☉ und einen Planeten in 1 AE. Hier ist nur die Annäherung mit dem Abstand des Planeten skaliert, der Rest ist ungeprüft.');
  }
}

/** The lines under the sun sliders: year, flux, main-sequence values for the mass, time axis, then the flags. */
export function constellationLines(p: Params): string[] {
  const c = deriveConstellation(p.sun, p.planet);
  const steps = stepsPerPlanetYear(p, c);
  const lines = [
    t('Jahr {days} Erdtage = {years} Erdjahre = {local} Ortstage', {
      days: fmtNum(c.yearDays, 2),
      years: fmtNum(c.yearYears, 3),
      local: fmtNum((c.yearDays * 24) / p.planet.dayHours, 1),
    }),
    t('Einstrahlung {s} W/m² = {pct} % der Erde (S₀ · L / a²)', { s: fmtNum(c.S0, 0), pct: fmtNum(c.fluxRel * 100, 1) }),
    t('Hauptreihe bei {mass} M☉ (Annahme): Leuchtkraft {l} L☉, Radius {r} R☉ · Sonnenscheibe {deg}°', {
      mass: fmtNum(c.massMsun, 2),
      l: fmtNum(mainSequenceLuminosity(c.massMsun), 3),
      r: fmtNum(mainSequenceRadius(c.massMsun), 2),
      deg: fmtNum(c.starDiamDeg, 2),
    }),
    t('Zeitachse: {steps} Schritte je Jahr, ein Schritt = {step} Erdtage (etwa ein Erdtag wie in der Eichung), 12 gleiche Monate', {
      steps: fmtNum(steps, 0),
      step: fmtNum(c.yearDays / steps, 2),
    }),
  ];
  for (const f of constellationFlags(p)) lines.push(`${f.level === 'rot' ? '!' : '⚠'} ${flagText(f)}`);
  return lines;
}
