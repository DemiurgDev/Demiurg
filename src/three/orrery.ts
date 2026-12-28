// Orrery 3D: Hauptsonne, Planet mit Neigung und Ring, drei Monde, Gaststernbahn.
// Ekliptisches System: x zum Frühlingspunkt, z zum ekliptikalen Nordpol.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { t } from '../i18n/t';
import type { ClimateResult } from '../model/analysis';
import { AU_KM, DEG } from '../model/constants';
import { deriveConstellation } from '../model/constellation';
import { guestPositionAU } from '../model/guest';
import { de } from '../ui/charts';
import { store } from '../ui/store';
import { card, el, seg } from '../ui/views/common';
import { buildField } from './fields';
import { planetFS, planetVS, ringFS, ringVS } from '../globe/shaders';

type ScaleMode = 'lesbar' | 'echt';
type Focus = 'planet' | 'sonne' | 'system';
const ui = { scale: 'lesbar' as ScaleMode, focus: 'planet' as Focus, playing: false, speed: 1 };

interface Label {
  el: HTMLSpanElement;
  obj: THREE.Object3D;
}

function circle(radius: number, color: number, opacity = 0.5, segments = 256): THREE.LineLoop {
  const pts: THREE.Vector3[] = [];
  for (let k = 0; k < segments; k++) {
    const a = (k / segments) * 2 * Math.PI;
    pts.push(new THREE.Vector3(radius * Math.cos(a), radius * Math.sin(a), 0));
  }
  return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity }));
}

export function mount(root: HTMLElement, r0: ClimateResult): () => void {
  let r = r0;
  const c = card(
    t('Orrery'),
    t('Hauptsonne, Planet mit Achsneigung und Ring, Fallmond (in der Äquatorebene), Hauptmond und Resonanzmond (nahe der Ekliptik, Annahme), Gaststernbahn. „Lesbar“ staucht Abstände logarithmisch und vergrößert Körper; „echt“ zeigt wahre Verhältnisse. Markiert sind außerdem die Synchronbahn (mitlaufender Mond) und L4/L5 des Hauptmonds.'),
  );
  const ctr = el('div', 'controls-row');
  c.append(ctr);
  const wrap = el('div', 'three-wrap');
  wrap.style.height = '600px';
  const overlay = el('div', 'three-overlay');
  const labels = el('div', 'three-labels');
  wrap.append(overlay, labels);
  c.append(wrap);
  const sliders = el('div');
  c.append(sliders);
  root.append(c);

  const renderer = new THREE.WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  wrap.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x07090d);
  const camera = new THREE.PerspectiveCamera(40, 1, 1e-5, 1e5);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  const world = new THREE.Group();
  scene.add(world);
  scene.add(new THREE.AmbientLight(0x404040, 0.6));
  const sunLight = new THREE.PointLight(0xffffff, 3, 0, 0);
  scene.add(sunLight);

  let labelList: Label[] = [];
  const addLabel = (text: string, obj: THREE.Object3D) => {
    const s = document.createElement('span');
    s.textContent = text;
    labels.append(s);
    labelList.push({ el: s, obj });
  };

  // Objekte, die bei Maßstabswechsel neu gebaut werden
  let sun: THREE.Mesh;
  let planetPivot: THREE.Group; // Position des Planeten
  let equator: THREE.Group; // Äquatorsystem des Planeten (z = Nordpol)
  let planetMesh: THREE.Mesh;
  let fall: THREE.Mesh | null = null;
  let main: THREE.Mesh | null = null;
  let res: THREE.Mesh | null = null;
  let mainOrbitGroup: THREE.Group | null = null;
  let guest: THREE.Mesh | null = null;
  let l45: THREE.Object3D[] = [];
  let syncMarker: THREE.Mesh | null = null;
  let au = 8;
  /** radius of the planet's orbit in scene units, and its semi-major axis in AU */
  let orbitR = 8;
  let orbitAU = 1;
  let Rdisp = 0.35;
  let moonDist = (aKm: number) => aKm;
  const planetU = {
    uField: { value: null as THREE.Texture | null },
    uFieldOn: { value: 1 },
    uDay: { value: 0 },
    uMap: { value: null as THREE.Texture | null },
    uMapOn: { value: 0 },
    uSun: { value: new THREE.Vector3(1, 0, 0) },
    uRing: { value: new THREE.Vector3(1.5, 2.3, 0.5) },
    uSlant: { value: 1 },
    uRingOn: { value: 1 },
    uNight: { value: 0.25 },
  };
  const ringU = { uSun: { value: new THREE.Vector3(1, 0, 0) }, uT: { value: 0.5 } };
  let fieldTex: THREE.Texture | null = null;

  const guestDisp = (v: THREE.Vector3) => {
    if (ui.scale === 'echt') return v.clone().multiplyScalar(au);
    // schematic scale: distances relative to the planet's orbit, which sits on the circle of radius au
    const d = v.length();
    const dd = au * (1 + 1.1 * Math.log(Math.max(1, d / orbitAU)));
    return v.clone().multiplyScalar(dd / Math.max(1e-9, d));
  };

  function build(): void {
    world.clear();
    labels.innerHTML = '';
    labelList = [];
    const p = store.params;
    const Rkm = r.planet.radiusKm;
    au = 8;
    const con = deriveConstellation(p.sun, p.planet);
    orbitAU = con.semiMajorAU;
    orbitR = ui.scale === 'echt' ? au * orbitAU : au;
    if (ui.scale === 'echt') {
      Rdisp = (Rkm / AU_KM) * au;
      moonDist = (aKm: number) => (aKm / Rkm) * Rdisp;
    } else {
      Rdisp = 0.35;
      moonDist = (aKm: number) => Rdisp * (1.3 + 1.6 * Math.log(aKm / Rkm));
    }
    const sunR = ui.scale === 'echt' ? ((696000 * con.starRadiusRsun) / AU_KM) * au : 0.7;
    sun = new THREE.Mesh(new THREE.SphereGeometry(sunR, 48, 24), new THREE.MeshBasicMaterial({ color: 0xffe2a0 }));
    world.add(sun);
    addLabel(t('Hauptsonne'), sun);
    world.add(circle(orbitR, 0x5a6a80, 0.6));

    planetPivot = new THREE.Group();
    world.add(planetPivot);
    equator = new THREE.Group();
    // Pol (0, sin ε, cos ε): Drehung um x um −ε
    equator.rotation.x = -p.planet.obliquityDeg * DEG;
    planetPivot.add(equator);
    fieldTex?.dispose();
    fieldTex = buildField(r, 'zone', 'binnen', p.planet.dayHours).tex;
    planetU.uField.value = fieldTex;
    planetMesh = new THREE.Mesh(
      new THREE.SphereGeometry(Rdisp, 96, 48),
      new THREE.ShaderMaterial({ uniforms: planetU, vertexShader: planetVS.replace('vPos = position;', `vPos = position / ${Rdisp.toExponential(6)};`), fragmentShader: planetFS }),
    );
    planetMesh.geometry.rotateX(Math.PI / 2);
    equator.add(planetMesh);
    addLabel(t('Planet'), planetMesh);
    const axis = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, -Rdisp * 1.6), new THREE.Vector3(0, 0, Rdisp * 1.6)]);
    equator.add(new THREE.Line(axis, new THREE.LineBasicMaterial({ color: 0x9aa4b4 })));
    planetU.uRingOn.value = p.ring.enabled ? 1 : 0;
    if (p.ring.enabled) {
      const rin = Math.min(p.ring.innerRP, p.ring.outerRP);
      const rout = Math.max(p.ring.innerRP, p.ring.outerRP);
      planetU.uRing.value.set(rin, rout, p.ring.transmission);
      planetU.uSlant.value = p.ring.slantPath ? 1 : 0;
      ringU.uT.value = p.ring.transmission;
      const ringMat = new THREE.ShaderMaterial({
        uniforms: ringU,
        vertexShader: ringVS.replace('vPos = position;', `vPos = position / ${Rdisp.toExponential(6)};`),
        fragmentShader: ringFS,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      equator.add(new THREE.Mesh(new THREE.RingGeometry(rin * Rdisp, rout * Rdisp, 192, 4), ringMat));
    }
    const m = r.moons;
    const moonSize = (km: number) => (ui.scale === 'echt' ? (km / 2 / Rkm) * Rdisp : Math.max(0.04, Rdisp * 0.18 * Math.cbrt(km / 1000)));
    fall = main = res = null;
    mainOrbitGroup = null;
    l45 = [];
    if (m.fall) {
      const d = moonDist(m.fall.aKm);
      equator.add(circle(d, 0xc58b5a, 0.6));
      fall = new THREE.Mesh(new THREE.SphereGeometry(moonSize(p.moons.fallDiameterKm), 24, 12), new THREE.MeshStandardMaterial({ color: 0xb08868 }));
      equator.add(fall);
      addLabel(t('Fallmond'), fall);
    }
    // Synchronbahn (Interpretation: mitlaufender Mond)
    const ds = moonDist(m.synchronousKm);
    equator.add(circle(ds, 0x6fd3c1, 0.35));
    syncMarker = new THREE.Mesh(new THREE.OctahedronGeometry(Math.max(0.03, Rdisp * 0.08)), new THREE.MeshBasicMaterial({ color: 0x6fd3c1 }));
    equator.add(syncMarker);
    addLabel(t('Synchronbahn'), syncMarker);
    mainOrbitGroup = new THREE.Group();
    mainOrbitGroup.rotation.x = 5.1 * DEG; // Annahme: leicht gegen die Ekliptik geneigt
    planetPivot.add(mainOrbitGroup);
    if (m.main) {
      const d = moonDist(m.main.aKm);
      mainOrbitGroup.add(circle(d, 0xb9c3d3, 0.45));
      main = new THREE.Mesh(new THREE.SphereGeometry(moonSize(3474.8), 32, 16), new THREE.MeshStandardMaterial({ color: 0xd8d8d8 }));
      mainOrbitGroup.add(main);
      addLabel(t('Hauptmond'), main);
      for (const k of [4, 5]) {
        const mk = new THREE.Mesh(new THREE.OctahedronGeometry(Math.max(0.025, Rdisp * 0.06)), new THREE.MeshBasicMaterial({ color: 0xf2a600 }));
        mainOrbitGroup.add(mk);
        l45.push(mk);
        addLabel(`L${k}`, mk);
      }
    }
    if (m.resonance) {
      const d = moonDist(m.resonance.aKm);
      mainOrbitGroup.add(circle(d, 0x8f9db0, 0.35));
      res = new THREE.Mesh(new THREE.SphereGeometry(moonSize(400), 16, 8), new THREE.MeshStandardMaterial({ color: 0xaab4c0 }));
      mainOrbitGroup.add(res);
      addLabel(t('Resonanzmond'), res);
    }
    guest = null;
    if (p.guest.enabled) {
      const pts: THREE.Vector3[] = [];
      for (let k = 0; k < 400; k++) {
        const v = guestPositionAU(p.guest, k / 400);
        pts.push(guestDisp(new THREE.Vector3(v.x, v.y, v.z)));
      }
      world.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xff9a5a, transparent: true, opacity: 0.6 })));
      guest = new THREE.Mesh(new THREE.SphereGeometry(ui.scale === 'echt' ? sunR * 0.9 : 0.55, 24, 12), new THREE.MeshBasicMaterial({ color: 0xffb37a }));
      world.add(guest);
      addLabel(t('Gaststerne'), guest);
    }
    focusCamera();
  }

  function focusCamera(): void {
    const target = new THREE.Vector3();
    if (ui.focus === 'planet') planetPivot.getWorldPosition(target);
    controls.target.copy(target);
    const dist = ui.focus === 'planet' ? Math.max(Rdisp * 14, moonDist(r.moons.main?.aKm ?? r.planet.radiusKm * 4) * 2.6) : ui.focus === 'sonne' ? au * 3 : au * 11;
    camera.position.copy(target).add(new THREE.Vector3(dist * 0.55, -dist * 0.8, dist * 0.45));
    controls.update();
  }

  function buildControls(): void {
    ctr.innerHTML = '';
    ctr.append(
      seg<ScaleMode>(
        [
          { value: 'lesbar', label: t('lesbar') },
          { value: 'echt', label: t('echt') },
        ],
        ui.scale,
        (v) => {
          ui.scale = v;
          buildControls();
          build();
        },
      ),
      seg<Focus>(
        [
          { value: 'planet', label: t('Planet') },
          { value: 'sonne', label: t('Innenbahn') },
          { value: 'system', label: t('System + Gaststern') },
        ],
        ui.focus,
        (v) => {
          ui.focus = v;
          buildControls();
          focusCamera();
        },
      ),
    );
  }

  function slider(label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void, fmt: (v: number) => string) {
    const row = el('div', 'slider-row');
    const rng = el('input') as HTMLInputElement;
    rng.type = 'range';
    rng.min = String(min);
    rng.max = String(max);
    rng.step = String(step);
    rng.value = String(get());
    const val = el('span', 'val', fmt(get()));
    rng.addEventListener('input', () => {
      set(parseFloat(rng.value));
      val.textContent = fmt(get());
    });
    row.append(el('span', undefined, label), rng, val);
    sliders.append(row);
    return { rng, refresh: () => ((rng.value = String(get())), (val.textContent = fmt(get()))) };
  }
  const daySl = slider(t('Tag des Jahres'), 0, r.days - 1, 0.01, () => store.ui.day, (v) => (store.ui.day = v), (v) => t('Tag {d}', { d: de(v, 1) }));
  const hourSl = slider(t('Uhrzeit'), 0, store.params.planet.dayHours, 0.05, () => store.ui.hour, (v) => (store.ui.hour = v), (v) => `${de(v, 1)} h`);
  if (store.params.guest.enabled) {
    slider(
      t('Jahr im Gaststern-Zyklus'),
      0,
      0.999,
      0.001,
      () => store.params.guest.cyclePhase,
      (v) => {
        store.selectCycle(v);
        if (guest) {
          const g = guestPositionAU(store.params.guest, v);
          guest.position.copy(guestDisp(new THREE.Vector3(g.x, g.y, g.z)));
        }
      },
      (v) => t('Jahr {n} von {m}', { n: de(v * r.guest.periodYears, 1), m: de(r.guest.periodYears, 1) }),
    );
  }
  const playRow = el('div', 'controls-row');
  const play = el('button', 'primary', t('Zeit laufen lassen'));
  const speeds: [string, number][] = [
    ['1 h/s', 1],
    [t('1 Tag/s'), 24],
    [t('10 Tage/s'), 240],
  ];
  const sp = el('div', 'seg');
  const drawSpeeds = () => {
    sp.innerHTML = '';
    for (const [lab, v] of speeds) {
      const b = el('button', ui.speed === v ? 'on' : '', lab);
      b.addEventListener('click', () => {
        ui.speed = v;
        drawSpeeds();
      });
      sp.append(b);
    }
  };
  drawSpeeds();
  play.addEventListener('click', () => {
    ui.playing = !ui.playing;
    play.textContent = ui.playing ? t('Anhalten') : t('Zeit laufen lassen');
  });
  playRow.append(play, sp);
  sliders.append(playRow);

  buildControls();
  build();

  const onResult = () => {
    if (!store.result) return;
    r = store.result;
    daySl.rng.max = String(r.days - 1); // the year may have another length now
    daySl.refresh();
    build();
  };
  window.addEventListener('demiurg-result', onResult);

  let raf = 0;
  let last = performance.now();
  const tmp = new THREE.Vector3();
  const loop = () => {
    raf = requestAnimationFrame(loop);
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (renderer.domElement.width !== Math.round(w * renderer.getPixelRatio())) {
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    const p = store.params;
    const dayH = p.planet.dayHours;
    if (ui.playing) {
      let hr = store.ui.hour + dt * ui.speed;
      let dd = store.ui.day;
      while (hr >= dayH) {
        hr -= dayH;
        dd += (dayH / 24) * (r.days / deriveConstellation(p.sun, p.planet).yearDays);
      }
      store.ui.hour = hr;
      store.ui.day = dd % r.days;
      daySl.refresh();
      hourSl.refresh();
    }
    const d = Math.min(r.days - 1, Math.floor(store.ui.day));
    const lam = (r.lambdaDeg[d] + ((store.ui.day - d) * 360) / r.days) * DEG;
    // Planet gegenüber der Sonne (Sonne steht vom Planeten aus bei λ)
    const prev = planetPivot.position.clone();
    planetPivot.position.set(-orbitR * Math.cos(lam), -orbitR * Math.sin(lam), 0);
    if (ui.focus === 'planet') {
      const delta = planetPivot.position.clone().sub(prev);
      camera.position.add(delta);
      controls.target.add(delta);
    }
    // Sonnenrichtung im Äquatorsystem und Drehung des Planeten (Uhrzeit an Länge 0)
    const sunWorld = planetPivot.position.clone().multiplyScalar(-1).normalize();
    const q = equator.getWorldQuaternion(new THREE.Quaternion()).invert();
    const sunEq = sunWorld.clone().applyQuaternion(q);
    const raSun = Math.atan2(sunEq.y, sunEq.x);
    const lonSub = -((store.ui.hour - dayH / 2) / dayH) * 2 * Math.PI;
    planetMesh.rotation.z = raSun - lonSub;
    const sunBody = sunEq.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), -(raSun - lonSub));
    planetU.uSun.value.copy(sunBody);
    planetU.uDay.value = (d + 0.5) / r.days;
    // Ring liegt im (nicht mitdrehenden) Äquatorsystem
    ringU.uSun.value.copy(sunEq);
    const tHours = store.ui.day * 24 * (deriveConstellation(p.sun, p.planet).yearDays / r.days) + store.ui.hour;
    const m = r.moons;
    if (fall && m.fall) {
      const a = (2 * Math.PI * tHours) / m.fall.periodH;
      const dd = moonDist(m.fall.aKm);
      fall.position.set(dd * Math.cos(a), dd * Math.sin(a), 0);
    }
    if (syncMarker) {
      const a = planetMesh.rotation.z;
      const dd = moonDist(m.synchronousKm);
      syncMarker.position.set(dd * Math.cos(a), dd * Math.sin(a), 0);
    }
    if (main && m.main) {
      const a = (2 * Math.PI * tHours) / (m.main.siderealD * 24);
      const dd = moonDist(m.main.aKm);
      main.position.set(dd * Math.cos(a), dd * Math.sin(a), 0);
      l45.forEach((mk, k) => {
        const b = a + (k === 0 ? 1 : -1) * (Math.PI / 3);
        mk.position.set(dd * Math.cos(b), dd * Math.sin(b), 0);
      });
      if (res && m.resonance) {
        const ar = (2 * Math.PI * tHours) / (m.resonance.siderealD * 24);
        const dr = moonDist(m.resonance.aKm);
        res.position.set(dr * Math.cos(ar), dr * Math.sin(ar), 0);
      }
    }
    if (guest) {
      const g = guestPositionAU(p.guest, p.guest.cyclePhase);
      guest.position.copy(guestDisp(new THREE.Vector3(g.x, g.y, g.z)));
    }
    sunLight.position.set(0, 0, 0);
    controls.update();
    renderer.render(scene, camera);
    // Beschriftungen
    for (const lb of labelList) {
      lb.obj.getWorldPosition(tmp);
      const v = tmp.clone().project(camera);
      const vis = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
      lb.el.style.display = vis ? '' : 'none';
      lb.el.style.left = `${((v.x + 1) / 2) * w}px`;
      lb.el.style.top = `${((1 - v.y) / 2) * h}px`;
    }
    overlay.style.whiteSpace = 'pre-line';
    overlay.textContent = [
      t('Tag {d} · Uhrzeit {h} h · Sonnenlänge {l}°', { d: de(store.ui.day, 1), h: de(store.ui.hour, 1), l: de((lam / DEG) % 360, 0) }),
      m.fall ? t('Fallmond: Umlauf {h} h', { h: de(m.fall.periodH, 2) }) : '',
      p.guest.enabled ? t('Gaststern: Jahr {n} von {m}', { n: de(p.guest.cyclePhase * r.guest.periodYears, 1), m: de(r.guest.periodYears, 1) }) : '',
      t('Maßstab: {scale}', { scale: ui.scale === 'echt' ? t('echt') : t('lesbar') }),
    ]
      .filter(Boolean)
      .join('\n');
  };
  loop();

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('demiurg-result', onResult);
    controls.dispose();
    renderer.dispose();
    fieldTex?.dispose();
  };
}
