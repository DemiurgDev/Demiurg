// Globe geometry: z-up unit vectors, latitude/longitude, analytic ray-sphere intersection, camera clamp.
// Contract: pure functions on plain number tuples, no three.js, no DOM.
// Frame (the globe's own, z-up): x = cos φ cos λ, y = cos φ sin λ, z = sin φ; lon 0 on the equator is +x,
// lon +90° (east) is +y, the north pole is +z. src/map/grid.ts uses a y-up frame for the same point:
// (x, y, z)_grid = (x, z, -y)_globe. Whoever joins the two converts explicitly.

export type Vec3 = readonly [number, number, number];

/** Highest camera latitude, degrees: z-up orbit controls are singular over the poles. */
export const MAX_CAMERA_LAT = 85;

const DEG = Math.PI / 180;

/** Unit vector (z-up) of a point given in degrees. */
export function latLonToVec(latDeg: number, lonDeg: number): [number, number, number] {
  const phi = latDeg * DEG, lam = lonDeg * DEG, c = Math.cos(phi);
  return [c * Math.cos(lam), c * Math.sin(lam), Math.sin(phi)];
}

/** Latitude and longitude (degrees, lon in (-180, 180]) of a direction; it need not be normalised. */
export function vecToLatLon(v: Vec3): { latDeg: number; lonDeg: number } {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  const latDeg = Math.asin(Math.max(-1, Math.min(1, v[2] / n))) / DEG;
  const lonDeg = Math.atan2(v[1], v[0]) / DEG;
  return { latDeg, lonDeg: lonDeg === -180 ? 180 : lonDeg };
}

/**
 * First intersection of the ray o + t d (t ≥ 0) with the sphere of radius r around the origin, or null.
 * d need not be normalised. A ray that starts inside the sphere returns its exit point.
 */
export function raySphere(o: Vec3, d: Vec3, r = 1): [number, number, number] | null {
  const a = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  if (!(a > 0)) return null;
  const b = o[0] * d[0] + o[1] * d[1] + o[2] * d[2];
  const c = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - r * r;
  const disc = b * b - a * c;
  if (disc < 0) return null;
  const s = Math.sqrt(disc);
  let t = (-b - s) / a;
  if (t < 0) t = (-b + s) / a;
  if (t < 0) return null;
  return [o[0] + t * d[0], o[1] + t * d[1], o[2] + t * d[2]];
}

/** Great-circle distance between two points, degrees. */
export function angleDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const a = latLonToVec(lat1, lon1), b = latLonToVec(lat2, lon2);
  const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
  return Math.atan2(cross, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / DEG;
}

/** Camera latitude clamped to ±MAX_CAMERA_LAT. */
export function clampCameraLat(latDeg: number): number {
  return Math.max(-MAX_CAMERA_LAT, Math.min(MAX_CAMERA_LAT, latDeg));
}

/**
 * Camera path of a flight at share f (0..1), degrees: latitude linear, longitude the short way round. It never
 * passes over a pole and never goes beyond the larger end latitude, so clamped ends keep the whole path clamped.
 */
export function flyPath(lat0: number, lon0: number, lat1: number, lon1: number, f: number): [number, number] {
  const dLon = ((((lon1 - lon0) % 360) + 540) % 360) - 180;
  return [lat0 + (lat1 - lat0) * f, lon0 + dLon * f];
}

/** The smaller of the vertical field of view `fovDeg` and the horizontal one it gives at `aspect` (width / height), degrees. */
export function narrowFov(fovDeg: number, aspect: number): number {
  return aspect >= 1 ? fovDeg : (2 * Math.atan(Math.tan((fovDeg * DEG) / 2) * aspect)) / DEG;
}

/**
 * Camera distance (globe radii, from the centre) at which a cap of angular radius `radiusDeg` around the sub-point
 * fills `fill` of the field of view `fovDeg`: d = cos ρ + sin ρ / tan(fill · fov / 2). Caps wider than
 * 80° count as 80° (beyond that the rim is near the horizon and no distance shows it whole).
 */
export function fitDistance(radiusDeg: number, fovDeg: number, fill = 0.6): number {
  const rho = Math.min(80, Math.max(0, radiusDeg)) * (Math.PI / 180), a = (fill * fovDeg * Math.PI) / 360;
  return Math.cos(rho) + Math.sin(rho) / Math.tan(a);
}
