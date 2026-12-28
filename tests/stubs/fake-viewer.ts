// Fake GlobeViewer for the plugin tests (no WebGL in Node): records mounts, textures, the sun ring, flights and
// disposal; pick returns `pickAt` (set by a test) for every pixel.
import type { ViewerLike } from '../../plugin/view';
import type { LatLonDeg, RgbaImage, SunRing } from '../../src/globe/viewer';

export class FakeViewer implements ViewerLike {
  readonly maxTextureSize = 4096;
  mounted = 0;
  disposed = 0;
  textures: (RgbaImage | null)[] = [];
  sun: SunRing | null = null;
  /** flyToRegion calls. */
  flights: (LatLonDeg & { radiusDeg: number })[] = [];
  /** pick calls (x, y). */
  picks: [number, number][] = [];
  /** What pick returns. */
  pickAt: LatLonDeg | null = null;
  mount(): void { this.mounted++; }
  setSunRing(s: SunRing): void { this.sun = s; }
  setMapTexture(img: RgbaImage | null): void { this.textures.push(img); }
  pick(x: number, y: number): LatLonDeg | null { this.picks.push([x, y]); return this.pickAt; }
  async flyToRegion(r: LatLonDeg & { radiusDeg: number }): Promise<void> { this.flights.push(r); }
  dispose(): void { this.disposed++; }
}
