// Alle Eingabeparameter des Werkzeugs und die Erd-Voreinstellung (Eichung). Die Demo-Welten liegen in src/presets/demo.ts.

/** 'map': land fraction per band from a SurfaceInput (src/model/surface.ts), the model's second input */
export type LandMode = 'uniform' | 'earth' | 'map';
export type GravityMode = 'g' | 'rho';

export interface PlanetParams {
  /** Achsneigung ε in Grad */
  obliquityDeg: number;
  /** Radius in Erdradien */
  radiusRE: number;
  /** Was ist vorgegeben: Oberflächenschwerkraft oder Dichte */
  gravityMode: GravityMode;
  /** Oberflächenschwerkraft in g (wenn gravityMode = 'g') */
  gravityG: number;
  /** mittlere Dichte in g/cm³ (wenn gravityMode = 'rho') */
  densityGcm3: number;
  /** Länge des Sonnentags in Stunden */
  dayHours: number;
  /** Bahnexzentrizität um die Hauptsonne */
  eccentricity: number;
  /** Semi-major axis of the orbit around the main sun, AU. With the star's mass it sets the year (Kepler), with its luminosity the flux L / a². */
  semiMajorAU: number;
  /** ekliptikale Länge der Sonne im Perihel (Grad, ab Frühlingspunkt). Erde: 282,9° (3. Januar) */
  perihelionDeg: number;
  /** Landverteilung: einheitlich, Erde je Breite oder aus der Karte (dann braucht der Lauf eine SurfaceInput) */
  landMode: LandMode;
  /** Ozeananteil (nur bei landMode 'uniform') */
  oceanFraction: number;
}

export interface SunParams {
  /** Leuchtkraft der Hauptsonne in L☉. An input of its own: the main-sequence value for the mass (M⁴) is only its default. */
  luminosity: number;
  /** Mass of the main sun in solar masses (0.6 to 1.4). Sets the year, the guest stars' period and the star's radius. */
  massMsun: number;
}

export interface GuestParams {
  enabled: boolean;
  /** Massen des engen Gaststernpaars in M☉ */
  massA: number;
  massB: number;
  /** Bahnhalbachse des Paars um Hauptsonne+Planet, AE */
  semiMajorAU: number;
  eccentricity: number;
  /** Bahnneigung gegen die Planetenbahn (Ekliptik), Grad */
  inclinationDeg: number;
  /** Länge des aufsteigenden Knotens, Grad (ekliptikal, ab Frühlingspunkt) */
  nodeDeg: number;
  /** Argument des Periastrons, Grad (0 = Periastron liegt im Knoten, also in der Ekliptik) */
  argPeriDeg: number;
  /** Phase im Zyklus 0..1, 0 = Periastron (hellste Zeit), 0,5 = Apastron */
  cyclePhase: number;
  /** „helles Jahr“: Fluss ≥ dieser Anteil des Maximalflusses */
  brightThreshold: number;
}

export interface RingParams {
  enabled: boolean;
  /** Innen- und Außenradius in Planetenradien */
  innerRP: number;
  outerRP: number;
  /** Transmission bei senkrechtem Durchgang */
  transmission: number;
  /** schräger Lichtweg: T^(1/sin|δ|) statt konstanter Transmission */
  slantPath: boolean;
  /** Einfachstreu-Albedo der Ringteilchen (nur für Ringlicht) */
  particleAlbedo: number;
}

export interface MoonParams {
  fallEnabled: boolean;
  /** Bahnradius des Fallmonds bei Erdradius (6371 km); skaliert mit dem Planetenradius */
  fallRadiusKmAtEarth: number;
  fallDiameterKm: number;
  fallDensity: number;
  mainEnabled: boolean;
  /** synodische Periode des Hauptmonds, Tage */
  mainSynodicDays: number;
  resonanceEnabled: boolean;
  /** Bahnresonanz Hauptmond : Resonanzmond (siderisch) */
  resonanceRatio: number;
  /** freier Vergleichswert zur synodischen Periode, Tage */
  resonanceRefDays: number;
}

export interface ModelParams {
  /** OLR = A + B·T (T in °C) */
  A: number;
  B: number;
  /** Diffusionskoeffizient bei R = 1 R⊕, W/(m²·K) */
  D: number;
  /** Annahme: Breitenabhängigkeit des Transports, D(φ) = D·(1 + d₂·P₂(sin φ)) */
  DP2: number;
  /** Annahme: D ∝ R⁻¹ */
  transportScalesWithRadius: boolean;
  /** Regler „Wärmetransport %“, multipliziert D */
  transportPercent: number;
  albedoBase: number;
  albedoP2: number;
  /** Albedo von Meereis */
  albedoIce: number;
  /** Albedo schneebedeckten Landes (Annahme: eigene Albedo, Eichgröße) */
  albedoSnow: number;
  /** Schnee auf Land: Mitte des tanh-Übergangs, °C */
  snowTempC: number;
  /** Breite des Übergangs, K */
  snowWidthK: number;
  /** Annahme: thermodynamisches Meereis (Wagner & Eisenman 2015) */
  seaIce: boolean;
  /** Gefrierpunkt des Meerwassers, °C */
  freezeTempC: number;
  /** Wärmeleitfähigkeit von Eis, W/(m·K) */
  iceConductivity: number;
  /** latente Wärme je m³ Eis (ρ_Eis·L_f), J/m³ */
  iceLatent: number;
  /** Eisdicke, ab der die volle Eis-Albedo gilt, m */
  iceAlbedoThickness: number;
  /** Wärmefluss aus dem tiefen Ozean unter das Eis, W/m² */
  oceanHeatFlux: number;
  /** Annahme: stabilitätsabhängige Kopplung, Faktor wenn Land wärmer als Meer (1 = aus) */
  convectiveCoupling: number;
  /** Wärmekapazitäten in W·Jahr/(m²·K) */
  cOcean: number;
  cLand: number;
  /** Austausch Land–Meer im zonalen Mittel, W/(m²·K) je Landfläche */
  nu: number;
  /** diagnostische Säulen */
  nuCoast: number;
  nuInland: number;
  /** Assumption: latitude shape of the inland exchange, nuInland * (1 + P2 * P2(sin lat)) */
  nuInlandP2: number;
  /** Assumption: exponent by which the land column's exchange grows with narrower land, nu * (1 - f) * (0.5 / f)^q */
  nuLandExp: number;
  /** Zirkulation */
  hadleyEarthDeg: number;
  hadleyRadiusExp: number;
  hadleyDayExp: number;
  ferrelEarthDeg: number;
  dryBeltEquatorward: number;
  dryBeltPoleward: number;
  rainBeltHalfWidth: number;
  /** Numerik */
  /** Starttemperatur des Einschwingens, °C (Warmstart ohne Eis → wärmster stabiler Zustand) */
  spinupStartC: number;
  /** Mindestjahre des Einschwingens */
  spinupYears: number;
  /** Höchstjahre des Einschwingens */
  spinupMaxYears: number;
  /** Konvergenz: Änderung des globalen Mittels über 5 Jahre, K */
  spinupTolK: number;
  /** steps per EARTH year: a planet year takes round(stepsPerYear · its length in Earth years), see timeaxis.ts */
  stepsPerYear: number;
  theta: number;
  bandDeg: number;
  ringSteps: number;
}

export interface Params {
  name: string;
  planet: PlanetParams;
  sun: SunParams;
  guest: GuestParams;
  ring: RingParams;
  moons: MoonParams;
  model: ModelParams;
}

/** Klimamodell-Konstanten nach der Erd-Eichung (siehe CALIBRATION.md). */
/**
 * Klimamodell-Konstanten nach der Erd-Eichung (siehe CALIBRATION.md). Startwerte aus dem Auftrag
 * standen in Klammern; geeicht wurden Albedo, Transport, Kopplungen und Meereis gegen die
 * Erd-Zielwerte (tests/eichung.test.ts).
 */
export const MODEL_DEFAULTS: ModelParams = {
  A: 203.3,
  B: 2.09,
  D: 0.62, // (0,55)
  DP2: -0.53, // Annahme: Transport am Äquator stärker, an den Polen schwächer
  transportScalesWithRadius: true,
  transportPercent: 100,
  albedoBase: 0.2944, // (0,30)
  albedoP2: 0.047, // (0,09)
  albedoIce: 0.74, // (0,62)
  albedoSnow: 0.6, // Annahme: eigene Schnee-Albedo auf Land
  snowTempC: -9.6, // (−10)
  snowWidthK: 3,
  seaIce: true,
  freezeTempC: -1.8,
  iceConductivity: 2,
  iceLatent: 3.06e8,
  iceAlbedoThickness: 0.5,
  oceanHeatFlux: 6.5,
  convectiveCoupling: 3.18,
  cOcean: 9.8,
  cLand: 0.15, // (0,3)
  nu: 8.73, // (3)
  nuCoast: 11.7, // (8)
  nuInland: 3.33, // (0,8); the value at 35°, with the latitude shape 1.48 at 62°
  nuInlandP2: -0.83, // assumption: inland air exchanges more with the sea in low latitudes, less towards the poles
  nuLandExp: 0.35, // assumption: narrow land (a small land fraction) exchanges more heat per area with the sea
  hadleyEarthDeg: 30,
  hadleyRadiusExp: -0.6,
  hadleyDayExp: 0.6,
  ferrelEarthDeg: 60,
  dryBeltEquatorward: 8,
  dryBeltPoleward: 7,
  rainBeltHalfWidth: 10,
  spinupStartC: 25,
  spinupYears: 20,
  spinupMaxYears: 250,
  spinupTolK: 0.05,
  stepsPerYear: 365,
  theta: 0.5,
  bandDeg: 2,
  ringSteps: 96,
};

export function earthPreset(): Params {
  return {
    name: 'Erde (Eichung)',
    planet: {
      obliquityDeg: 23.44,
      radiusRE: 1,
      gravityMode: 'g',
      gravityG: 1,
      densityGcm3: 5.514,
      dayHours: 24,
      eccentricity: 0.0167,
      semiMajorAU: 1,
      perihelionDeg: 282.9,
      landMode: 'earth',
      oceanFraction: 0.71,
    },
    sun: { luminosity: 1, massMsun: 1 },
    guest: {
      enabled: false,
      massA: 0.8,
      massB: 0.6,
      semiMajorAU: 24,
      eccentricity: 0.5,
      inclinationDeg: 8,
      nodeDeg: 60,
      argPeriDeg: 0,
      cyclePhase: 0.5,
      brightThreshold: 0.5,
    },
    ring: {
      enabled: false,
      innerRP: 1.4,
      outerRP: 2,
      transmission: 0.75,
      slantPath: true,
      particleAlbedo: 0.2,
    },
    moons: {
      fallEnabled: false,
      fallRadiusKmAtEarth: 25000,
      fallDiameterKm: 240,
      fallDensity: 3,
      mainEnabled: true,
      mainSynodicDays: 29.530589,
      resonanceEnabled: false,
      resonanceRatio: 2,
      resonanceRefDays: 14,
    },
    model: { ...MODEL_DEFAULTS },
  };
}

export function cloneParams(p: Params): Params {
  return JSON.parse(JSON.stringify(p)) as Params;
}
