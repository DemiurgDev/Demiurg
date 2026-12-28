// GlobeViewer: one three.js globe for the app, the map editor and the Obsidian plugin.
// Contract: imports only three and pure directories; knows no store, no app UI, no text. The caller owns the data:
// it hands over RGBA images and directions, and calls updateRows() after changing map pixels in place.
// Rendering is on demand: every setter and every camera move calls invalidate(), which renders once in the next
// animation frame; nothing runs while the globe is idle. Frame and lat/lon conventions: ./geo (z-up, lon east).
// Labels: project() maps a surface point to canvas pixels; onRender listeners run after every frame (so HTML labels
// follow the camera without a loop of their own). flyToRegion flies to a region's centre at a distance that fits it.
// Lifecycle: new GlobeViewer() → mount(host) → setters … → dispose() (frees GPU memory, forceContextLoss).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { clampCameraLat, fitDistance, flyPath, latLonToVec, narrowFov, MAX_CAMERA_LAT, raySphere, vecToLatLon, type Vec3 } from './geo';
import { dataTexture, disposeTree, latCircle, smallCirclePoints, stars, v3 } from './parts';
import { planetFS, planetVS, ringFS, ringVS } from './shaders';

/** RGBA8 image, data.length = width * height * 4. */
export interface RgbaImage { width: number; height: number; data: Uint8Array }
export interface Ring { inner: number; outer: number; transmission: number; slant: boolean }
export interface SunRing {
  /** Direction to the sun (z-up, need not be normalised). */
  sun: Vec3;
  /** Ring in planet radii, or null for none. */
  ring?: Ring | null;
  /** Brightness of the night side (default 0.32). */
  night?: number;
  /** Draw a sun arrow (default false). */
  arrow?: boolean;
}
export interface LatCircle { latDeg: number; color: number }
export interface GlobeViewerOptions { background?: number; stars?: boolean; minDistance?: number; maxDistance?: number }
export interface LatLonDeg { latDeg: number; lonDeg: number }
/** A ring on the surface (brush cursor): centre and angular radius in degrees, colour 0xRRGGBB. */
export interface SurfaceRing extends LatLonDeg { radiusDeg: number; color?: number }

const DEG = Math.PI / 180;
/** Share of map rows changed between two frames above which updateRows uploads the whole texture instead of rows. */
export const FULL_UPLOAD_SHARE = 0.5;
/** Vertical field of view of the camera, degrees. */
export const FOV_DEG = 35;

export class GlobeViewer {
  readonly canvas: HTMLCanvasElement;
  /** Vertical field of view, degrees (lets a test hook project without three). */
  readonly fovDeg = FOV_DEG;
  /** Frames rendered so far (test hook: stays constant while the globe is idle). */
  renderCount = 0;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 0.01, 100);
  private readonly controls: OrbitControls;
  private readonly u = {
    uField: { value: null as THREE.Texture | null }, uFieldOn: { value: 0 }, uDay: { value: 0 },
    uMap: { value: null as THREE.Texture | null }, uMapOn: { value: 0 },
    uSun: { value: new THREE.Vector3(1, 0, 0) }, uRing: { value: new THREE.Vector3(1.5, 2.3, 0.5) },
    uSlant: { value: 1 }, uRingOn: { value: 0 }, uNight: { value: 0.32 },
  };
  private readonly ringU = { uSun: this.u.uSun, uT: { value: 0.5 } };
  private readonly guides = new THREE.Group();
  private readonly arrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 2.6, 0xffd27a, 0.14, 0.08);
  private ringMesh: THREE.Mesh | null = null;
  private cursor: THREE.Line | null = null;
  private ringKey = '';
  private mapTex: THREE.DataTexture | null = null;
  /** The next upload of the map is a full one (the share of changed rows exceeded FULL_UPLOAD_SHARE). */
  private mapFull = false;
  /** Distinct map rows queued for upload since the last frame. */
  private readonly mapRows = new Set<number>();
  /** What the last updateRows queued: 'rows' (partial upload) or 'full'; for tests. */
  lastUpload: 'rows' | 'full' | null = null;
  private mapUploaded = false;
  private host: HTMLElement | null = null;
  private resizeObs: ResizeObserver | null = null;
  private raf = 0;
  private fly: { from: LatLonDeg; to: LatLonDeg; dist: number; t0: number; ms: number; done: () => void } | null = null;
  private disposed = false;
  private readonly renderListeners = new Set<() => void>();

  constructor(opts: GlobeViewerOptions = {}) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.canvas = this.renderer.domElement;
    this.scene.background = new THREE.Color(opts.background ?? 0x0b0d12);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(4.2, -4.6, 2.2);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.enablePan = false; // the camera always orbits the centre: view(), pick and flyTo rely on it
    this.controls.minDistance = opts.minDistance ?? 1.6;
    this.controls.maxDistance = opts.maxDistance ?? 20;
    this.controls.minPolarAngle = (90 - MAX_CAMERA_LAT) * DEG;
    this.controls.maxPolarAngle = (90 + MAX_CAMERA_LAT) * DEG;
    this.controls.addEventListener('change', () => this.invalidate());
    this.controls.addEventListener('start', () => this.endFly());
    if (opts.stars !== false) this.scene.add(stars());
    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(1, 160, 80).rotateX(Math.PI / 2), // three's sphere has y as its pole; ours is z
      new THREE.ShaderMaterial({ uniforms: this.u, vertexShader: planetVS, fragmentShader: planetFS }),
    );
    this.arrow.visible = false;
    this.scene.add(planet, this.guides, this.arrow);
  }

  /** Puts the canvas into host as its first child (overlays added before stay on top) and sizes it to host. */
  mount(host: HTMLElement): void {
    this.host = host;
    host.prepend(this.canvas);
    this.renderer.setPixelRatio(host.ownerDocument.defaultView?.devicePixelRatio ?? 1);
    this.resizeObs = new ResizeObserver(() => this.invalidate());
    this.resizeObs.observe(host);
    this.invalidate();
  }

  /** Zonal field: x = day of year, y = latitude band, row 0 = southernmost band; null for none. */
  setZonalField(img: RgbaImage | null, dayFrac?: number): void {
    (this.u.uField.value as THREE.Texture | null)?.dispose();
    this.u.uField.value = img ? dataTexture(img) : null;
    this.u.uFieldOn.value = img ? 1 : 0;
    if (dayFrac !== undefined) this.u.uDay.value = dayFrac;
    this.invalidate();
  }

  /** Day coordinate into the zonal field, 0..1 (centre of day d of n: (d + 0.5) / n). */
  setDay(dayFrac: number): void {
    this.u.uDay.value = dayFrac;
    this.invalidate();
  }

  /**
   * Map layer, equirectangular like src/map/grid (width = 2 × height, row 0 = north, column 0 starts at -180°);
   * alpha mixes it over the zonal field. The viewer keeps a reference to img.data: change pixels in place and call
   * updateRows(). Throws RangeError beyond the GPU's maximum texture size.
   */
  setMapTexture(img: RgbaImage | null): void {
    const max = this.renderer.capabilities.maxTextureSize;
    if (img && Math.max(img.width, img.height) > max) throw new RangeError(`map ${img.width}x${img.height} exceeds the GPU texture limit ${max}`);
    this.mapTex?.dispose();
    this.mapTex = img ? dataTexture(img) : null;
    this.mapUploaded = false;
    this.mapFull = false;
    this.mapRows.clear();
    this.u.uMap.value = this.mapTex;
    this.u.uMapOn.value = img ? 1 : 0;
    this.invalidate();
  }

  /**
   * Re-uploads map rows j0 ≤ j < j1 after their pixels changed in place. Only those rows go to the GPU, except when
   * the rows queued since the last frame exceed FULL_UPLOAD_SHARE of the map: then the whole texture is uploaded once.
   */
  updateRows(j0: number, j1: number): void {
    const t = this.mapTex;
    if (!t) return;
    const w = t.image.width, h = t.image.height;
    const a = Math.max(0, Math.floor(j0)), b = Math.min(h, Math.ceil(j1));
    if (b <= a) return;
    if (this.mapUploaded && !this.mapFull) {
      // three uploads each range as a single row (height 1), so one range per row
      for (let j = a; j < b; j++) if (!this.mapRows.has(j)) this.mapRows.add(j), t.addUpdateRange(j * w * 4, w * 4);
      if (this.mapRows.size > FULL_UPLOAD_SHARE * h) this.mapFull = true;
    }
    if (this.mapFull) t.clearUpdateRanges(); // no ranges: three uploads the whole texture
    t.needsUpdate = true;
    this.lastUpload = !this.mapUploaded || this.mapFull ? 'full' : 'rows';
    this.invalidate();
  }

  /** The GPU's largest texture side; a bigger map must be resampled before setMapTexture. */
  get maxTextureSize(): number {
    return this.renderer.capabilities.maxTextureSize;
  }

  /** Sun direction, ring and night brightness. */
  setSunRing(s: SunRing): void {
    const sun = v3(s.sun).normalize();
    this.u.uSun.value.copy(sun);
    if (s.night !== undefined) this.u.uNight.value = s.night;
    this.arrow.visible = !!s.arrow;
    this.arrow.setDirection(sun);
    this.arrow.position.copy(sun).multiplyScalar(1.05);
    const r = s.ring ?? null;
    const key = r ? `${r.inner}|${r.outer}` : '';
    if (key !== this.ringKey) {
      this.ringKey = key;
      if (this.ringMesh) this.scene.remove(this.ringMesh), this.ringMesh.geometry.dispose(), (this.ringMesh.material as THREE.Material).dispose();
      this.ringMesh = null;
      if (r) {
        const mat = new THREE.ShaderMaterial({ uniforms: this.ringU, vertexShader: ringVS, fragmentShader: ringFS, transparent: true, side: THREE.DoubleSide, depthWrite: false });
        this.ringMesh = new THREE.Mesh(new THREE.RingGeometry(Math.min(r.inner, r.outer), Math.max(r.inner, r.outer), 256, 8), mat);
        this.scene.add(this.ringMesh);
      }
    }
    this.u.uRingOn.value = r ? 1 : 0;
    if (r) {
      this.u.uRing.value.set(Math.min(r.inner, r.outer), Math.max(r.inner, r.outer), r.transmission);
      this.u.uSlant.value = r.slant ? 1 : 0;
      this.ringU.uT.value = r.transmission;
    }
    this.invalidate();
  }

  /** Latitude circles and optionally the rotation axis. */
  setGuides(circles: readonly LatCircle[], axis = false, axisColor = 0x9aa4b4): void {
    disposeTree(this.guides);
    this.guides.clear();
    for (const c of circles) this.guides.add(latCircle(c.latDeg, c.color));
    if (axis) this.guides.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([v3([0, 0, -1.35]), v3([0, 0, 1.35])]), new THREE.LineBasicMaterial({ color: axisColor })));
    this.invalidate();
  }

  /**
   * What a left drag (and a one-finger touch) does: 'rotate' turns the camera (default); 'none' leaves the pointer to
   * the caller (a brush), and the right button (two fingers on touch) turns the camera instead. The wheel always zooms.
   */
  setLeftDrag(mode: 'rotate' | 'none'): void {
    const free = mode === 'none';
    this.controls.mouseButtons = { LEFT: free ? null : THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: free ? THREE.MOUSE.ROTATE : null };
    this.controls.touches = { ONE: free ? null : THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
  }

  /** Shows a ring on the surface (brush cursor), or hides it with null. */
  setCursor(c: SurfaceRing | null): void {
    if (!c) {
      if (this.cursor) this.cursor.visible = false;
      return this.invalidate();
    }
    const pts = smallCirclePoints(c.latDeg, c.lonDeg, c.radiusDeg);
    if (!this.cursor) {
      this.cursor = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: c.color ?? 0xffffff, transparent: true, opacity: 0.9, depthTest: true }));
      this.scene.add(this.cursor);
    } else {
      this.cursor.geometry.setFromPoints(pts);
      this.cursor.geometry.computeBoundingSphere(); // setFromPoints rewrites in place; culling reads the sphere
      (this.cursor.material as THREE.LineBasicMaterial).color.setHex(c.color ?? 0xffffff);
    }
    this.cursor.visible = true;
    this.invalidate();
  }

  /** Point on the globe under canvas pixel (x, y) (CSS pixels from the canvas's top left), or null. Analytic. */
  pick(x: number, y: number): LatLonDeg | null {
    this.syncSize();
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    this.camera.updateMatrixWorld();
    const p = new THREE.Vector3((x / w) * 2 - 1, 1 - (y / h) * 2, 0.5).unproject(this.camera);
    const o = this.camera.position;
    const hit = raySphere([o.x, o.y, o.z], [p.x - o.x, p.y - o.y, p.z - o.z]);
    return hit ? vecToLatLon(hit) : null;
  }

  /** Sub-point of the camera (the point it looks straight down on) and its distance from the centre. */
  view(): LatLonDeg & { distance: number } {
    const c = this.camera.position;
    return { ...vecToLatLon([c.x, c.y, c.z]), distance: c.length() };
  }

  /** Turns the camera over (lat, lon), latitude clamped to ±85°, never across a pole. Resolves when it arrives
   *  or is interrupted (another flyTo, a drag, dispose); rejects with RangeError on a non-finite argument. */
  flyTo(latDeg: number, lonDeg: number, opts: { durationMs?: number; distance?: number } = {}): Promise<void> {
    if (![latDeg, lonDeg, opts.durationMs ?? 0, opts.distance ?? 0].every(Number.isFinite)) return Promise.reject(new RangeError(`flyTo needs finite numbers, got ${latDeg}, ${lonDeg}`));
    if (this.disposed) return Promise.resolve();
    this.endFly();
    // Apply and clear the rotation still pending from a drag (damping), or it would turn the camera after arrival
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    const c = this.camera.position;
    const dist = Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, opts.distance ?? c.length()));
    const v = vecToLatLon([c.x, c.y, c.z]);
    const from = { latDeg: clampCameraLat(v.latDeg), lonDeg: v.lonDeg }, to = { latDeg: clampCameraLat(latDeg), lonDeg };
    return new Promise((done) => {
      this.fly = { from, to, dist, t0: performance.now(), ms: Math.max(0, opts.durationMs ?? 800), done };
      this.invalidate();
    });
  }

  /** Canvas pixel (CSS pixels from the canvas's top left) of a surface point, and whether it faces the camera. */
  project(latDeg: number, lonDeg: number): { x: number; y: number; front: boolean } {
    const w = this.canvas.clientWidth || 1, h = this.canvas.clientHeight || 1;
    const v = latLonToVec(latDeg, lonDeg), c = this.camera.position;
    const front = v[0] * (c.x - v[0]) + v[1] * (c.y - v[1]) + v[2] * (c.z - v[2]) > 0;
    this.camera.updateMatrixWorld();
    const p = new THREE.Vector3(v[0], v[1], v[2]).project(this.camera);
    return { x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h, front };
  }

  /** Runs `f` after every rendered frame; returns the function that removes it. */
  onRender(f: () => void): () => void {
    this.renderListeners.add(f);
    return () => this.renderListeners.delete(f);
  }

  /** flyTo the centre of a region (snapped centroid and angular radius in degrees), ~600 ms, at a distance that fits it
   *  in the narrower direction of the canvas (as far as maxDistance allows).
   *  A centre beyond ±85° is seen from 85° (the camera latitude clamp of flyTo). */
  flyToRegion(r: LatLonDeg & { radiusDeg: number }, opts: { durationMs?: number } = {}): Promise<void> {
    if (!Number.isFinite(r.radiusDeg)) return Promise.reject(new RangeError(`flyToRegion needs a finite radius, got ${r.radiusDeg}`));
    this.syncSize(); // the canvas may never have been drawn in its current host size
    return this.flyTo(r.latDeg, r.lonDeg, { durationMs: opts.durationMs ?? 600, distance: fitDistance(r.radiusDeg, narrowFov(this.fovDeg, this.camera.aspect)) });
  }

  /** Schedules one render in the next animation frame (several calls coalesce). */
  invalidate(): void {
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame(() => this.frame());
  }

  /** Frees textures, geometry and the WebGL context, and removes the canvas. The viewer is unusable afterwards. */
  dispose(): void {
    if (this.disposed) return;
    this.endFly();
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.resizeObs?.disconnect();
    this.controls.dispose();
    (this.u.uField.value as THREE.Texture | null)?.dispose();
    this.mapTex?.dispose();
    disposeTree(this.scene);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
    this.host = null;
    this.renderListeners.clear();
  }

  private frame(): void {
    this.raf = 0;
    if (this.disposed) return;
    this.syncSize();
    const f = this.fly;
    if (f) {
      const k = f.ms > 0 ? Math.min(1, (performance.now() - f.t0) / f.ms) : 1;
      const e = k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
      const d = latLonToVec(...flyPath(f.from.latDeg, f.from.lonDeg, f.to.latDeg, f.to.lonDeg, e));
      this.camera.position.set(d[0] * f.dist, d[1] * f.dist, d[2] * f.dist);
      this.camera.lookAt(this.controls.target);
      if (k >= 1) this.endFly();
      else this.invalidate();
    } else if (this.controls.update()) this.invalidate(); // damping still moving
    this.renderer.render(this.scene, this.camera);
    this.renderCount++;
    for (const f of this.renderListeners) f();
    if (this.mapTex) this.mapUploaded = true;
    this.mapFull = false;
    this.mapRows.clear();
  }

  private endFly(): void {
    const f = this.fly;
    this.fly = null;
    if (f) this.controls.update(), f.done();
  }

  private syncSize(): void {
    const host = this.host;
    if (!host) return;
    const w = host.clientWidth, h = host.clientHeight;
    if (w < 1 || h < 1) return;
    if (this.canvas.width !== Math.round(w * this.renderer.getPixelRatio()) || this.canvas.height !== Math.round(h * this.renderer.getPixelRatio())) {
      this.renderer.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }
}
