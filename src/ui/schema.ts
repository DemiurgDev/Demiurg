// Beschreibung aller Regler: Bereich, Einheit, Herkunft (Annahme/Eichung/Referenz) und Erklärung.
// The texts are translated when the module loads: the language is fixed at page load (src/i18n/t.ts).
import { fmtFixed } from '../i18n/format';
import { t } from '../i18n/t';
import { approachLevel } from '../model/guest';
import type { Params } from '../model/params';

export type Source = 'annahme' | 'eichung' | 'referenz';

export const SOURCE_LABEL: Record<Source, string> = {
  annahme: t('Annahme'),
  eichung: t('Eichung'),
  referenz: t('Referenz'),
};

export const SOURCE_TIP: Record<Source, string> = {
  annahme: t('Annahme dieses Werkzeugs: ein frei wählbarer Wert deiner Welt oder eine gesetzte Vereinfachung.'),
  eichung: t('Aus der Erd-Eichung (siehe CALIBRATION.md).'),
  referenz: t('Wert von Erde und Sonne als Bezug (1 M☉, 1 AE, 365 Tage, 24 h).'),
};

export interface NumParam {
  kind: 'num';
  path: string;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  source: Source;
  tip: string;
  /** Anzeige-Skalierung (z. B. 100 für Prozent) */
  scale?: number;
  digits?: number;
  /** nur sichtbar, wenn Bedingung erfüllt */
  when?: (p: Params) => boolean;
  /** Warnung je nach Wert */
  warn?: (v: number, p: Params) => { level: 'rot' | 'gelb'; text: string } | null;
  /** Markierte Bereiche auf der Skala */
  bands?: { from: number; to: number; color: string }[];
}

export interface BoolParam {
  kind: 'bool';
  path: string;
  label: string;
  source: Source;
  tip: string;
  when?: (p: Params) => boolean;
}

export interface ChoiceParam {
  kind: 'choice';
  path: string;
  label: string;
  options: { value: string; label: string }[];
  source: Source;
  tip: string;
  when?: (p: Params) => boolean;
}

export interface InfoItem {
  kind: 'info';
  id: string;
}

export type Item = NumParam | BoolParam | ChoiceParam | InfoItem;

export interface Group {
  id: string;
  title: string;
  hint?: string;
  open?: boolean;
  items: Item[];
}

export function getPath(p: Params, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], p);
}

export function setPath(p: Params, path: string, v: unknown): void {
  const ks = path.split('.');
  const last = ks.pop()!;
  const o = ks.reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], p) as Record<string, unknown>;
  o[last] = v;
}

export const GROUPS: Group[] = [
  {
    id: 'planet',
    title: t('Planet'),
    open: true,
    items: [
      {
        kind: 'num',
        path: 'planet.obliquityDeg',
        label: t('Achsneigung ε'),
        min: 0,
        max: 70,
        step: 0.5,
        unit: '°',
        digits: 1,
        source: 'referenz',
        tip: t('Erde 23,44°. Wendekreise = ε, Polarkreise = 90° − ε.'),
        warn: (v) => (v >= 45 ? { level: 'gelb', text: t('Ab ~45° gibt es keine astronomisch gemäßigte Zone mehr (Wendekreis ≥ Polarkreis).') } : null),
      },
      {
        kind: 'num',
        path: 'planet.radiusRE',
        label: t('Radius'),
        min: 0.8,
        max: 2.2,
        step: 0.05,
        unit: 'R⊕',
        digits: 2,
        source: 'referenz',
        tip: t('Erde 1 R⊕. Beeinflusst Transport (Annahme D ∝ R⁻¹), Hadley-Breite, Fallmond-Bahn und Schwerkraft.'),
      },
      {
        kind: 'choice',
        path: 'planet.gravityMode',
        label: t('Vorgegeben'),
        options: [
          { value: 'g', label: t('Schwerkraft') },
          { value: 'rho', label: t('Dichte') },
        ],
        source: 'annahme',
        tip: t('g = (ρ/ρ⊕)·(R/R⊕). Eine der beiden Größen gibst du vor, die andere folgt.'),
      },
      {
        kind: 'num',
        path: 'planet.gravityG',
        label: t('Oberflächenschwerkraft'),
        min: 0.5,
        max: 2.5,
        step: 0.05,
        unit: 'g',
        digits: 2,
        source: 'referenz',
        tip: t('Erde 1 g.'),
        when: (p) => p.planet.gravityMode === 'g',
      },
      {
        kind: 'num',
        path: 'planet.densityGcm3',
        label: t('Mittlere Dichte'),
        min: 1.5,
        max: 8,
        step: 0.05,
        unit: 'g/cm³',
        digits: 2,
        source: 'referenz',
        tip: t('Erde 5,51 g/cm³. Unter ~3 g/cm³ nur als sehr wasser-/eisreicher Planet.'),
        when: (p) => p.planet.gravityMode === 'rho',
      },
      { kind: 'info', id: 'planetDerived' },
      {
        kind: 'num',
        path: 'planet.dayHours',
        label: t('Tageslänge'),
        min: 10,
        max: 60,
        step: 0.5,
        unit: 'h',
        digits: 1,
        source: 'referenz',
        tip: t('Sonnentag. Wirkt im Modell über die Hadley-Breite (Annahme ∝ Tag^0,6) und die Monde. Gebundene Rotation rechnet das Modell nicht.'),
      },
      {
        kind: 'num',
        path: 'planet.eccentricity',
        label: t('Bahnexzentrizität'),
        min: 0,
        max: 0.05,
        step: 0.001,
        digits: 3,
        source: 'referenz',
        tip: t('Erde 0,0167. Der Regler deckt nur schwach elliptische Bahnen ab.'),
      },
      {
        kind: 'num',
        path: 'planet.perihelionDeg',
        label: t('Sonnenlänge im Perihel'),
        min: 0,
        max: 360,
        step: 1,
        unit: '°',
        digits: 0,
        source: 'annahme',
        tip: t('Wann im Jahr der Planet der Sonne am nächsten ist. 0° = Frühlings-TNG Nord, 270° = Wintersonnenwende Nord. Erde: 282,9° (3. Januar).'),
        when: (p) => p.planet.eccentricity > 0,
      },
      {
        kind: 'choice',
        path: 'planet.landMode',
        label: t('Landverteilung'),
        options: [
          { value: 'uniform', label: t('einheitlich') },
          { value: 'earth', label: t('Erde je Breite') },
          { value: 'map', label: t('aus der Karte') },
        ],
        source: 'annahme',
        tip: t('„einheitlich“: gleicher Landanteil auf allen Breiten. „Erde je Breite“: genäherte Tabelle, für die Eichung. „aus der Karte“: Landanteil je 2°-Breitenband der gemalten Karte (Tab „Karte“); Land ist, was über dem Meeresspiegel liegt, Becken unter dem Meeresspiegel zählen als Ozean. Höhe und Lage der Kontinente gehen nicht ein. Nach dem Malen rechnet erst „Neu berechnen“ in der Kopfzeile.'),
      },
      {
        kind: 'num',
        path: 'planet.oceanFraction',
        label: t('Ozeananteil'),
        min: 0.4,
        max: 0.9,
        step: 0.01,
        unit: '%',
        scale: 100,
        digits: 0,
        source: 'referenz',
        tip: t('Erde 71 %.'),
        when: (p) => p.planet.landMode === 'uniform',
      },
    ],
  },
  {
    id: 'sun',
    title: t('Hauptsonne'),
    hint: t('Stern, Abstand und Jahr hängen zusammen: Masse und Abstand ergeben die Jahreslänge (Kepler), Leuchtkraft und Abstand die Einstrahlung. Referenz: 1 M☉, 1 L☉, 1 AE, 365,25 Tage.'),
    items: [
      {
        kind: 'num',
        path: 'sun.massMsun',
        label: t('Sternmasse'),
        min: 0.6,
        max: 1.4,
        step: 0.01,
        unit: 'M☉',
        digits: 2,
        source: 'referenz',
        tip: t('Masse der Hauptsonne. Ergibt mit dem Abstand die Jahreslänge (Kepler), dazu die Umlaufzeit der Gaststerne und den Sternradius (Annahme R = M^0,8). Beim Verstellen springt die Leuchtkraft auf den Hauptreihenwert M⁴ (Annahme, auf einen Faktor 1,6 genau) und lässt sich danach an ihrem eigenen Regler überschreiben.'),
      },
      {
        kind: 'num',
        path: 'sun.luminosity',
        label: t('Leuchtkraft'),
        min: 0.1,
        max: 4,
        step: 0.005,
        unit: 'L☉',
        digits: 3,
        source: 'referenz',
        tip: t('Einstrahlung = 1361 W/m² · L / a². Der wichtigste Hebel gegen einen Schneeball. Der Regler „Sternmasse“ setzt sie auf den Hauptreihenwert M⁴; hier lässt sie sich überschreiben (der Hauptreihenwert steht unter den Reglern).'),
      },
      {
        kind: 'num',
        path: 'planet.semiMajorAU',
        label: t('Bahnhalbachse'),
        min: 0.3,
        max: 2.5,
        step: 0.005,
        unit: t('AE'),
        digits: 3,
        source: 'referenz',
        tip: t('Mittlerer Abstand zur Hauptsonne. Einstrahlung ∝ 1/a², Jahreslänge ∝ a^1,5/√M. In einem längeren Jahr folgen Land und Meer den Jahreszeiten weiter, in einem kürzeren weniger: Die Wärmekapazitäten bleiben, was sie in Erdjahren sind.'),
      },
      { kind: 'info', id: 'sunDerived' },
    ],
  },
  {
    id: 'guest',
    title: t('Gaststerne'),
    hint: t('Enges Paar, das Hauptsonne + Planet umläuft (hierarchisches Dreifachsystem).'),
    items: [
      { kind: 'bool', path: 'guest.enabled', label: t('Gaststerne an'), source: 'annahme', tip: t('Ein weiteres Sternpaar auf weiter Umlaufbahn.') },
      {
        kind: 'num',
        path: 'guest.cyclePhase',
        label: t('Jahr im Zyklus'),
        min: 0,
        max: 0.999,
        step: 0.001,
        digits: 3,
        source: 'annahme',
        tip: t('0 = Periastron (hellste Zeit), 0,5 = Apastron. Das Klima wird für dieses Jahr ausgewertet. Die Jahreszahl steht darunter.'),
        when: (p) => p.guest.enabled,
      },
      { kind: 'info', id: 'guestDerived' },
      {
        kind: 'num',
        path: 'guest.semiMajorAU',
        label: t('Bahnhalbachse'),
        min: 15,
        max: 60,
        step: 0.5,
        unit: t('AE'),
        digits: 1,
        source: 'annahme',
        tip: t('Günstig: 20–25 AE oder ≥ 45 AE. 33–36 AE: Achsneigung wird chaotisch.'),
        bands: [{ from: 33, to: 36, color: '#dc3c3d' }],
        when: (p) => p.guest.enabled,
        warn: (v) => (v >= 33 && v <= 36 ? { level: 'rot', text: t('33–36 AE: instabil, die Achsneigung wird chaotisch.') } : null),
      },
      {
        kind: 'num',
        path: 'guest.eccentricity',
        label: t('Exzentrizität'),
        min: 0,
        max: 0.85,
        step: 0.01,
        digits: 2,
        source: 'annahme',
        tip: t('So wählen, dass die nächste Annäherung a·(1−e) nicht unter das 8- bis 10-Fache des Planetenabstands fällt (bei 1 AE: 8–10 AE).'),
        when: (p) => p.guest.enabled,
        warn: (v, p) => {
          // the rule of deriveGuest (src/model/guest.ts): 8 and 10 times the planet's distance
          const q = p.guest.semiMajorAU * (1 - v);
          const aP = p.planet.semiMajorAU;
          const lim = (x: number) => fmtFixed(x, Number.isInteger(x) ? 0 : 2);
          const peri = fmtFixed(q, 1);
          const level = approachLevel(q, aP);
          return level === 'rot'
            ? { level, text: t('Periastron {peri} AE < {min} AE: Planetenbahn instabil.', { peri, min: lim(8 * aP) }) }
            : level === 'gelb'
              ? { level, text: t('Periastron {peri} AE im Grenzbereich {lo}–{hi} AE.', { peri, lo: lim(8 * aP), hi: lim(10 * aP) }) }
              : null;
        },
      },
      {
        kind: 'num',
        path: 'guest.inclinationDeg',
        label: t('Bahnneigung'),
        min: 0,
        max: 60,
        step: 0.5,
        unit: '°',
        digits: 1,
        source: 'annahme',
        tip: t('Ab ~39° Kozai-Effekt: Die elliptische Planetenbahn kommt über Jahrtausende zurück.'),
        bands: [{ from: 39, to: 60, color: '#dc3c3d' }],
        when: (p) => p.guest.enabled,
        warn: (v) => (v >= 39 ? { level: 'rot', text: t('Kozai-Effekt: Planetenbahn wird über Jahrtausende stark elliptisch.') } : null),
      },
      {
        kind: 'num',
        path: 'guest.nodeDeg',
        label: t('Richtung des Periastrons'),
        min: 0,
        max: 360,
        step: 1,
        unit: '°',
        digits: 0,
        source: 'annahme',
        tip: t('Ekliptikale Länge des Knotens; bei Argument 0° liegt dort das Periastron. 90° = der Gaststern steht im Nordwinter in Opposition (hoch in den Winternächten des Nordens).'),
        when: (p) => p.guest.enabled,
      },
      {
        kind: 'num',
        path: 'guest.argPeriDeg',
        label: t('Argument des Periastrons'),
        min: 0,
        max: 360,
        step: 1,
        unit: '°',
        digits: 0,
        source: 'annahme',
        tip: t('0° = Periastron in der Ekliptik. 90° = Periastron am höchsten Punkt über der Ekliptik (verstärkt die Nordbevorzugung).'),
        when: (p) => p.guest.enabled,
      },
      {
        kind: 'num',
        path: 'guest.massA',
        label: t('Masse Stern A'),
        min: 0.1,
        max: 1.2,
        step: 0.01,
        unit: 'M☉',
        digits: 2,
        source: 'annahme',
        tip: t('Leuchtkraft aus L ∝ M⁴ (Annahme, Hauptreihe).'),
        when: (p) => p.guest.enabled,
      },
      {
        kind: 'num',
        path: 'guest.massB',
        label: t('Masse Stern B'),
        min: 0.1,
        max: 1.2,
        step: 0.01,
        unit: 'M☉',
        digits: 2,
        source: 'annahme',
        tip: t('Leuchtkraft aus L ∝ M⁴ (Annahme).'),
        when: (p) => p.guest.enabled,
      },
      {
        kind: 'num',
        path: 'guest.brightThreshold',
        label: t('Schwelle „helles Jahr“'),
        min: 0.1,
        max: 0.9,
        step: 0.05,
        unit: '% max',
        scale: 100,
        digits: 0,
        source: 'annahme',
        tip: t('Ein Jahr zählt als hell, wenn der Gaststernfluss mindestens diesen Anteil des Maximums erreicht.'),
        when: (p) => p.guest.enabled,
      },
    ],
  },
  {
    id: 'ring',
    title: t('Ring'),
    hint: t('Gestein und Staub in der Äquatorebene (mit der Achse gekippt).'),
    items: [
      { kind: 'bool', path: 'ring.enabled', label: t('Ring an'), source: 'annahme', tip: t('Sein Schatten nimmt der Winterhalbkugel Sonne.') },
      {
        kind: 'num',
        path: 'ring.innerRP',
        label: t('Innenradius'),
        min: 1.05,
        max: 4,
        step: 0.05,
        unit: 'R',
        digits: 2,
        source: 'annahme',
        tip: t('In Planetenradien.'),
        when: (p) => p.ring.enabled,
      },
      {
        kind: 'num',
        path: 'ring.outerRP',
        label: t('Außenradius'),
        min: 1.1,
        max: 5,
        step: 0.05,
        unit: 'R',
        digits: 2,
        source: 'annahme',
        tip: t('In Planetenradien. Sichtbarkeitsgrenze = arccos(1/r_außen).'),
        when: (p) => p.ring.enabled,
      },
      {
        kind: 'num',
        path: 'ring.transmission',
        label: t('Transmission (senkrecht)'),
        min: 0.05,
        max: 1,
        step: 0.01,
        digits: 2,
        source: 'annahme',
        tip: t('Anteil des Lichts, das senkrecht durch den Ring kommt. Mit schrägem Lichtweg wird es im Winter weniger.'),
        when: (p) => p.ring.enabled,
      },
      {
        kind: 'bool',
        path: 'ring.slantPath',
        label: t('Schräger Lichtweg (T^(1/sin|δ|))'),
        source: 'annahme',
        tip: t('Physikalisch: Je flacher die Sonne über der Ringebene steht, desto länger ist der Weg durch den Ring. Aus: konstante Transmission.'),
        when: (p) => p.ring.enabled,
      },
      {
        kind: 'num',
        path: 'ring.particleAlbedo',
        label: t('Albedo der Ringteilchen'),
        min: 0.05,
        max: 0.6,
        step: 0.01,
        digits: 2,
        source: 'annahme',
        tip: t('Nur für das Ringlicht in der Nacht (kein Klimaeffekt). Gestein und Staub ~0,1–0,3.'),
        when: (p) => p.ring.enabled,
      },
    ],
  },
  {
    id: 'moons',
    title: t('Monde'),
    hint: t('Mehr als zwei große Monde sind langfristig nicht stabil.'),
    items: [
      { kind: 'bool', path: 'moons.fallEnabled', label: t('Fallmond'), source: 'annahme', tip: t('Ein großer Mond nahe am Planeten.') },
      {
        kind: 'num',
        path: 'moons.fallRadiusKmAtEarth',
        label: t('Fallmond-Bahnradius bei 6371 km'),
        min: 12000,
        max: 40000,
        step: 100,
        unit: 'km',
        digits: 0,
        source: 'annahme',
        tip: t('Bahnradius bei Erdradius; skaliert mit dem Planetenradius.'),
        when: (p) => p.moons.fallEnabled,
      },
      {
        kind: 'num',
        path: 'moons.fallDiameterKm',
        label: t('Fallmond-Durchmesser'),
        min: 50,
        max: 1000,
        step: 5,
        unit: 'km',
        digits: 0,
        source: 'annahme',
        tip: t('Bestimmt scheinbare Größe, Finsternisse und Gezeiten.'),
        when: (p) => p.moons.fallEnabled,
      },
      {
        kind: 'num',
        path: 'moons.fallDensity',
        label: t('Fallmond-Dichte'),
        min: 1,
        max: 6,
        step: 0.1,
        unit: 'g/cm³',
        digits: 1,
        source: 'annahme',
        tip: t('Bestimmt mit dem Durchmesser die Masse.'),
        when: (p) => p.moons.fallEnabled,
      },
      { kind: 'bool', path: 'moons.mainEnabled', label: t('Hauptmond'), source: 'referenz', tip: t('Wie der Erdmond.') },
      {
        kind: 'num',
        path: 'moons.mainSynodicDays',
        label: t('Hauptmond synodisch'),
        min: 10,
        max: 60,
        step: 0.01,
        unit: 'd',
        digits: 2,
        source: 'referenz',
        tip: t('Erdmond: 29,53 Tage.'),
        when: (p) => p.moons.mainEnabled,
      },
      { kind: 'bool', path: 'moons.resonanceEnabled', label: t('Resonanzmond'), source: 'annahme', tip: t('Kleiner Mond in Bahnresonanz mit dem Hauptmond.') },
      {
        kind: 'num',
        path: 'moons.resonanceRatio',
        label: t('Resonanz'),
        min: 2,
        max: 6,
        step: 1,
        unit: ':1',
        digits: 0,
        source: 'annahme',
        tip: t('Verhältnis der siderischen Umläufe.'),
        when: (p) => p.moons.resonanceEnabled,
      },
      {
        kind: 'num',
        path: 'moons.resonanceRefDays',
        label: t('Vergleichswert (synodisch)'),
        min: 2,
        max: 20,
        step: 0.1,
        unit: 'd',
        digits: 1,
        source: 'annahme',
        tip: t('Eigene Angabe zur synodischen Periode, zum Vergleich mit der Rechnung.'),
        when: (p) => p.moons.resonanceEnabled,
      },
    ],
  },
  {
    id: 'model',
    title: t('Klimamodell (Eichung)'),
    hint: t('Werte aus der Erd-Eichung. Nur ändern, wenn du die Empfindlichkeit prüfen willst.'),
    items: [
      {
        kind: 'num',
        path: 'model.transportPercent',
        label: t('Wärmetransport'),
        min: 25,
        max: 250,
        step: 5,
        unit: '%',
        digits: 0,
        source: 'annahme',
        tip: t('Multipliziert D. Zusätzlich gilt (abschaltbar) D ∝ R⁻¹ als Annahme.'),
      },
      {
        kind: 'bool',
        path: 'model.transportScalesWithRadius',
        label: 'D ∝ R⁻¹',
        source: 'annahme',
        tip: t('Annahme: Größere Planeten transportieren Wärme schlechter über die Breiten.'),
      },
      { kind: 'num', path: 'model.D', label: t('D bei 1 R⊕'), min: 0.2, max: 1.2, step: 0.005, unit: 'W/m²K', digits: 3, source: 'eichung', tip: t('Diffusionskoeffizient (Start 0,55).') },
      { kind: 'num', path: 'model.DP2', label: t('Breitenform d₂'), min: -0.8, max: 0.8, step: 0.01, digits: 2, source: 'eichung', tip: t('D(φ) = D·(1 + d₂·P₂(sin φ)). Negativ: Transport am Äquator stärker, an den Polen schwächer (Annahme, Eichgröße).') },
      { kind: 'num', path: 'model.A', label: 'OLR A', min: 180, max: 230, step: 0.1, unit: 'W/m²', digits: 1, source: 'referenz', tip: t('Ausstrahlung A + B·T (Startwert 203,3).') },
      { kind: 'num', path: 'model.B', label: 'OLR B', min: 1.5, max: 2.6, step: 0.01, unit: 'W/m²K', digits: 2, source: 'referenz', tip: t('Startwert 2,09.') },
      { kind: 'num', path: 'model.albedoBase', label: t('Grundalbedo a₀'), min: 0.2, max: 0.4, step: 0.001, digits: 3, source: 'eichung', tip: t('a₀ + a₂·P₂(sin φ) (Start 0,30).') },
      { kind: 'num', path: 'model.albedoP2', label: t('Albedo a₂'), min: 0, max: 0.2, step: 0.001, digits: 3, source: 'eichung', tip: t('Start 0,09.') },
      { kind: 'num', path: 'model.albedoIce', label: t('Meereis-Albedo'), min: 0.4, max: 0.8, step: 0.005, digits: 3, source: 'eichung', tip: t('Start 0,62.') },
      { kind: 'num', path: 'model.albedoSnow', label: t('Schnee-Albedo (Land)'), min: 0.3, max: 0.8, step: 0.005, digits: 3, source: 'eichung', tip: t('Annahme: eigene Albedo für Schnee auf Land (Vegetation, Wolken).') },
      { kind: 'num', path: 'model.snowTempC', label: t('Schnee-Schwelle'), min: -15, max: 2, step: 0.1, unit: '°C', digits: 1, source: 'eichung', tip: t('Mitte des tanh-Übergangs (Start −10 °C).') },
      { kind: 'num', path: 'model.cLand', label: t('C Land'), min: 0.1, max: 1.5, step: 0.01, unit: 'W·a/m²K', digits: 2, source: 'eichung', tip: t('Start 0,3.') },
      { kind: 'num', path: 'model.cOcean', label: t('C Meer'), min: 2, max: 30, step: 0.1, unit: 'W·a/m²K', digits: 1, source: 'referenz', tip: t('9,8 ≈ 75 m Mischschicht.') },
      { kind: 'num', path: 'model.nu', label: t('Kopplung ν (zonal)'), min: 0.5, max: 20, step: 0.05, unit: 'W/m²K', digits: 2, source: 'eichung', tip: t('Austausch Land–Meer über die zonal durchmischte Luft: Land ν·f_Meer·(0,5/f_Land)^q, Meer ν·f_Land·(0,5/f_Land)^q (Start 3; q siehe nächste Zeile).') },
      { kind: 'num', path: 'model.nuLandExp', label: t('Schmales Land: Exponent q'), min: 0, max: 1, step: 0.01, digits: 2, source: 'annahme', tip: t('Annahme: Je kleiner der Landanteil eines Breitenbands, desto schmaler ist sein Land und desto mehr davon liegt nahe der Küste; der Austausch je Landfläche wächst mit (0,5/f_Land)^q. q = 0: nur ∝ Meeranteil (alte Form); q = 1: Austausch je Küstenlänge fest. Bei halbem Land ohne Wirkung. Eichgröße.') },
      { kind: 'num', path: 'model.nuCoast', label: t('ν Küste'), min: 1, max: 40, step: 0.1, unit: 'W/m²K', digits: 1, source: 'eichung', tip: t('Diagnostische Säule ohne Rückwirkung (Start 8). Wo die Landsäule eines Bands stärker koppelt (wenig Land, siehe Exponent q), gilt deren Wert auch für die Küste.') },
      { kind: 'num', path: 'model.nuInland', label: t('ν Binnenland'), min: 0.2, max: 6, step: 0.01, unit: 'W/m²K', digits: 2, source: 'eichung', tip: t('Diagnostische Säule ohne Rückwirkung (Start 0,8). Der Wert gilt bei etwa 35° Breite, siehe Breitenform.') },
      { kind: 'num', path: 'model.nuInlandP2', label: t('Breitenform ν Binnenland'), min: -1.5, max: 0.5, step: 0.01, digits: 2, source: 'annahme', tip: t('Annahme: ν_B(φ) = ν_B·(1 + b₂·P₂(sin φ)), mindestens 0,05·ν_B. Negativ: Binnenland tauscht in niedrigen Breiten stärker mit dem Meer und zu den Polen schwächer, wie der Transport D. 0 = überall gleich. Eichgröße.') },
      { kind: 'num', path: 'model.convectiveCoupling', label: t('Konvektionsfaktor'), min: 1, max: 8, step: 0.05, unit: '×', digits: 2, source: 'annahme', tip: t('Ist Land wärmer als Meer, koppelt die konvektive Grenzschicht stärker (ν × Faktor); ist es kälter, entkoppelt eine Inversion. Ohne das werden Landsommer viel zu heiß.') },
      { kind: 'bool', path: 'model.seaIce', label: t('Meereis (Wagner & Eisenman)'), source: 'annahme', tip: t('Thermodynamisches Meereis: Eis isoliert die Mischschicht. Ohne Meereis wird das Polarmeer viel zu warm.') },
      { kind: 'num', path: 'model.oceanHeatFlux', label: t('Ozeanwärme unter Eis'), min: 0, max: 15, step: 0.1, unit: 'W/m²', digits: 1, source: 'eichung', tip: t('Wärme aus dem tiefen Ozean. Begrenzt die Eisdicke; ohne sie wächst das Eis unbegrenzt.') },
      { kind: 'num', path: 'model.hadleyRadiusExp', label: t('Hadley ∝ R^x'), min: -1.5, max: 0, step: 0.05, digits: 2, source: 'annahme', tip: t('Exponent für den Radius (−0,6).') },
      { kind: 'num', path: 'model.hadleyDayExp', label: t('Hadley ∝ Tag^x'), min: 0, max: 1.5, step: 0.05, digits: 2, source: 'annahme', tip: t('Exponent für die Tageslänge (0,6): schnellere Rotation ergibt schmalere Zellen.') },
      { kind: 'num', path: 'model.rainBeltHalfWidth', label: t('Regengürtel ±'), min: 4, max: 20, step: 0.5, unit: '°', digits: 1, source: 'annahme', tip: t('Halbe Breite des ITCZ-Regengürtels für die Feuchte-Einordnung.') },
    ],
  },
  {
    id: 'num',
    title: t('Numerik'),
    items: [
      { kind: 'num', path: 'model.theta', label: t('θ (0,5 = Crank-Nicolson)'), min: 0.5, max: 1, step: 0.05, digits: 2, source: 'annahme', tip: t('0,5 Crank-Nicolson (Standard), 1 implizites Euler.') },
      { kind: 'num', path: 'model.spinupStartC', label: t('Starttemperatur'), min: -30, max: 35, step: 1, unit: '°C', digits: 0, source: 'annahme', tip: t('Warmstart (25 °C, eisfrei) findet den wärmsten stabilen Zustand. Kaltstart zeigt, ob es einen zweiten gibt.') },
      { kind: 'num', path: 'model.spinupYears', label: t('Mindestjahre'), min: 5, max: 100, step: 1, unit: 'a', digits: 0, source: 'annahme', tip: t('Danach weiter bis zur Konvergenz (höchstens 250 Jahre).') },
    ],
  },
];
