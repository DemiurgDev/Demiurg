// Ring: Sichtbarkeit von der Oberfläche, Ringlicht in der Nacht.
import { DEG, LUX_SUN, RAD } from './constants';
import type { RingGeom } from './insolation';

export interface RingVisibility {
  /** jenseits dieser Breite ist der Ring ganz unter dem Horizont, Grad */
  invisibleBeyondDeg: number;
  /** bis zu dieser Breite ist der ganze Ring (auch die Innenkante) sichtbar, Grad */
  fullyVisibleBelowDeg: number;
}

export function ringVisibility(ring: RingGeom): RingVisibility {
  const acosd = (x: number) => Math.acos(Math.max(-1, Math.min(1, x))) * RAD;
  return {
    invisibleBeyondDeg: acosd(1 / ring.rOut),
    fullyVisibleBelowDeg: acosd(1 / ring.rIn),
  };
}

/** Reflexion der beleuchteten Seite eines Ringteilchen-Schicht (Einfachstreuung, isotrop) */
function reflectLit(w: number, tau: number, mu0: number, mu: number): number {
  return (w / 4) * (mu0 / (mu0 + mu)) * (1 - Math.exp(-tau * (1 / mu0 + 1 / mu)));
}

/** Diffuse Transmission (Blick auf die unbeleuchtete Seite) */
function reflectUnlit(w: number, tau: number, mu0: number, mu: number): number {
  if (Math.abs(mu - mu0) < 1e-4) return (w / 4) * (tau / mu0) * Math.exp(-tau / mu0);
  return (w / 4) * (mu0 / (mu0 - mu)) * (Math.exp(-tau / mu0) - Math.exp(-tau / mu));
}

export interface RingLightOptions {
  /** Einfachstreu-Albedo der Ringteilchen */
  albedo: number;
  /** The main sun's flux at the planet in units of Earth's: L / a² (solar luminosities, AU) */
  luminosity: number;
  nr?: number;
  nth?: number;
}

/**
 * Beleuchtungsstärke (lx) durch Ringlicht auf einer waagrechten Fläche.
 * latDeg: Breite des Beobachters; declRad: Deklination der Sonne; hourAngle: Stundenwinkel
 * der Sonne beim Beobachter (π = Mitternacht). Annahmen: Einfachstreuung, isotrope Teilchen,
 * keine Extinktion in der Atmosphäre, Planetenschatten als Zylinder.
 */
export function ringIlluminance(
  latDeg: number,
  declRad: number,
  hourAngle: number,
  ring: RingGeom,
  opt: RingLightOptions,
): number {
  if (!ring.enabled) return 0;
  const nr = opt.nr ?? 16;
  const nth = opt.nth ?? 90; // halber Umlauf, Symmetrie in y
  const phi = latDeg * DEG;
  const sinP = Math.sin(phi);
  const cosP = Math.cos(phi);
  const px = cosP * Math.cos(hourAngle);
  const py = cosP * Math.sin(hourAngle);
  const pz = sinP;
  const sinD = Math.sin(declRad);
  const cosD = Math.cos(declRad);
  const mu0 = Math.abs(sinD);
  if (mu0 < 1e-4) return 0;
  const tau = -Math.log(Math.max(1e-6, ring.tNormal));
  const litSide = sinD * sinP > 0; // Beobachter sieht die beleuchtete Seite
  const Esun = LUX_SUN * opt.luminosity;
  const dr = (ring.rOut - ring.rIn) / nr;
  const dth = Math.PI / nth;
  let E = 0;
  for (let a = 0; a < nr; a++) {
    const r = ring.rIn + (a + 0.5) * dr;
    for (let b = 0; b < nth; b++) {
      const th = (b + 0.5) * dth;
      for (const sgn of [1, -1]) {
        const qx = r * Math.cos(th);
        const qy = sgn * r * Math.sin(th);
        // Planetenschatten auf dem Ring (Zylinder in Richtung −Sonne)
        const qs = qx * cosD; // q·s mit s = (cosδ, 0, sinδ), q_z = 0
        if (qs < 0) {
          const px2 = qx - qs * cosD;
          const pz2 = -qs * sinD;
          if (px2 * px2 + qy * qy + pz2 * pz2 < 1) continue;
        }
        const vx = qx - px;
        const vy = qy - py;
        const vz = -pz;
        const d2 = vx * vx + vy * vy + vz * vz;
        const d = Math.sqrt(d2);
        const cosZ = (vx * px + vy * py + vz * pz) / d;
        if (cosZ <= 0) continue; // unter dem Horizont
        const mu = Math.abs(vz) / d;
        if (mu < 1e-4) continue;
        const iof = litSide ? reflectLit(opt.albedo, tau, mu0, mu) : reflectUnlit(opt.albedo, tau, mu0, mu);
        const L = (iof * Esun) / Math.PI;
        const dOmega = (r * dr * dth * mu) / d2;
        E += L * cosZ * dOmega;
      }
    }
  }
  return E;
}
