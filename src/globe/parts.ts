// Scene parts of the GlobeViewer: RGBA data textures, latitude circles, star field, recursive disposal.
// Contract: three.js objects only, no DOM, no state; frame and conventions as in ./geo (z-up).
import * as THREE from 'three';
import { latLonToVec, type Vec3 } from './geo';
import type { RgbaImage } from './viewer';

export const v3 = (v: Vec3) => new THREE.Vector3(v[0], v[1], v[2]);

/** Texture over img.data (no copy): linear, no mipmaps, sRGB, repeating in x. Throws RangeError on a size mismatch. */
export function dataTexture(img: RgbaImage): THREE.DataTexture {
  if (img.data.length !== img.width * img.height * 4) throw new RangeError(`RGBA image ${img.width}x${img.height} needs ${img.width * img.height * 4} bytes, got ${img.data.length}`);
  const tex = new THREE.DataTexture(img.data, img.width, img.height, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter; // no mipmaps: the atan2 longitude lookup would otherwise draw a seam at 180°
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Latitude circle slightly above the surface. */
export function latCircle(latDeg: number, color: number, r = 1.003): THREE.LineLoop {
  const pts: THREE.Vector3[] = [];
  for (let k = 0; k <= 180; k++) pts.push(v3(latLonToVec(latDeg, k * 2)).multiplyScalar(r));
  return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.85 }));
}

/** Small circle of angular radius radiusDeg around (latDeg, lonDeg), slightly above the surface (n + 1 points, closed). */
export function smallCirclePoints(latDeg: number, lonDeg: number, radiusDeg: number, n = 96, r = 1.004): THREE.Vector3[] {
  const c = v3(latLonToVec(latDeg, lonDeg));
  const a = Math.abs(c.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(c, a).normalize(), w = new THREE.Vector3().crossVectors(c, u);
  const rho = (Math.min(180, Math.max(0, radiusDeg)) * Math.PI) / 180, cr = Math.cos(rho), sr = Math.sin(rho);
  const pts: THREE.Vector3[] = [];
  for (let k = 0; k <= n; k++) {
    const th = (2 * Math.PI * k) / n;
    pts.push(c.clone().multiplyScalar(cr).addScaledVector(u, sr * Math.cos(th)).addScaledVector(w, sr * Math.sin(th)).multiplyScalar(r));
  }
  return pts;
}

/** Fixed pseudo-random star field on a sphere of radius 40. */
export function stars(): THREE.Points {
  const sp: number[] = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 1500; k++) {
    const u = rnd() * 2 - 1, th = rnd() * 2 * Math.PI, s = Math.sqrt(1 - u * u);
    sp.push(40 * s * Math.cos(th), 40 * s * Math.sin(th), 40 * u);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ color: 0x8890a0, size: 0.06 }));
}

/** Disposes geometry and materials of o and its descendants. */
export function disposeTree(o: THREE.Object3D): void {
  o.traverse((x) => {
    const m = x as THREE.Mesh;
    m.geometry?.dispose?.();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((q) => q.dispose());
    else mat?.dispose?.();
  });
}
