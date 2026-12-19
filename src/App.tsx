import { useEffect, useRef, useState } from 'react';
import { Engine, Scene, ArcRotateCamera, Vector3, HemisphericLight, DirectionalLight, MeshBuilder, Color3, Color4, StandardMaterial, Mesh, Animation, QuadraticEase, EasingFunction, Matrix, Quaternion, VertexData, VertexBuffer, DynamicTexture, Material } from '@babylonjs/core';
import './menu.css';

// Seberapa jauh sawit digeser ke kanan (fraksi lebar layar), supaya pas di
// tengah ruang kosong antara judul (kiri) dan tombol menu (kanan).
const MENU_SHIFT = 0.05;

// Kamera lobby: agak rendah supaya horizon terlihat, tanah terbentang jauh.
const MENU_ALPHA = -Math.PI / 2.6;
const MENU_BETA = 1.36;
const MENU_RADIUS = 12;
// Kamera saat loading (mendekat ke tandan).
const PLAY_ALPHA_DELTA = 0.65;
const PLAY_BETA = 0.8;
const PLAY_RADIUS = 7;

const SKY_HORIZON = new Color3(.80, .62, .38);
const SKY_ZENITH = new Color3(.16, .27, .32);

/* ------------------------------ helpers ------------------------------ */
const makeRng = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ctx2d = (t: DynamicTexture) => t.getContext() as unknown as CanvasRenderingContext2D;

const makeMat = (scene: Scene, name: string, hex: string, gloss = false) => {
  const m = new StandardMaterial(name, scene);
  m.diffuseColor = Color3.FromHexString(hex);
  m.specularColor = gloss ? new Color3(.32, .22, .12) : new Color3(.1, .08, .05);
  if (gloss) m.specularPower = 28;
  return m;
};

// Satu draw call untuk ratusan salinan (thin instances), statis & ringan di HP.
const addThin = (mesh: Mesh, mats: Matrix[]) => {
  if (!mats.length) { mesh.setEnabled(false); return; }
  const buf = new Float32Array(mats.length * 16);
  mats.forEach((m, i) => m.copyToArray(buf, i * 16));
  mesh.thinInstanceSetBuffer('matrix', buf, 16, true);
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.isPickable = false;
};

// Putar sumbu +Y supaya menghadap ke arah normal n.
const alignUp = (n: Vector3) => {
  const up = Vector3.Up();
  const d = Vector3.Dot(up, n);
  if (d > .9999) return Quaternion.Identity();
  if (d < -.9999) return Quaternion.RotationAxis(Vector3.Right(), Math.PI);
  return Quaternion.RotationAxis(Vector3.Cross(up, n).normalize(), Math.acos(d));
};

// Titik merata di permukaan bola (Fibonacci), dipakai untuk menata buah.
const fib = (i: number, n: number) => {
  const y = 1 - 2 * (i + .5) / n, r = Math.sqrt(Math.max(0, 1 - y * y)), phi = i * 2.399963;
  return new Vector3(Math.cos(phi) * r, y, Math.sin(phi) * r);
};

/* -------------------------- langit, tanah, kabut -------------------------- */
const buildSky = (scene: Scene) => {
  const R = 800;
  const sky = MeshBuilder.CreateSphere('sky', { diameter: R * 2, segments: 40 }, scene);
  const pos = sky.getVerticesData(VertexBuffer.PositionKind)!;
  const sun = new Vector3(-.55, .16, .82).normalize();
  const colors: number[] = [];
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i] / R, y = pos[i + 1] / R, z = pos[i + 2] / R;
    const t = Math.pow(clamp01(y), .5);
    // Cahaya senja di arah matahari, memudar ke horizon supaya menyatu dengan kabut.
    const glow = Math.pow(clamp01(x * sun.x + y * sun.y + z * sun.z), 7) * clamp01(y / .12);
    colors.push(
      clamp01(lerp(SKY_HORIZON.r, SKY_ZENITH.r, t) + glow * .30),
      clamp01(lerp(SKY_HORIZON.g, SKY_ZENITH.g, t) + glow * .16),
      clamp01(lerp(SKY_HORIZON.b, SKY_ZENITH.b, t) + glow * .02),
      1,
    );
  }
  sky.setVerticesData(VertexBuffer.ColorKind, colors);
  const m = new StandardMaterial('sky mat', scene);
  m.backFaceCulling = false; m.disableLighting = true; m.disableDepthWrite = true; m.fogEnabled = false;
  m.diffuseColor = Color3.Black(); m.specularColor = Color3.Black(); m.emissiveColor = Color3.White();
  sky.material = m; sky.infiniteDistance = true; sky.isPickable = false; sky.applyFog = false;
};

const buildGround = (scene: Scene) => {
  const size = 256;
  const tex = new DynamicTexture('ground tex', { width: size, height: size }, scene, true);
  const c = ctx2d(tex);
  const r = makeRng(7);
  c.fillStyle = '#58482d'; c.fillRect(0, 0, size, size);
  const palette = ['#4d3f28', '#665434', '#5a6a39', '#4b5a2f', '#6f5b38', '#3e3222'];
  for (let i = 0; i < 520; i++) {
    const x = r() * size, y = r() * size, rad = 3 + r() * 14;
    const ry = rad * (.45 + r() * .5), rot = r() * 3;
    c.fillStyle = palette[Math.floor(r() * palette.length)];
    c.globalAlpha = .16 + r() * .24;
    // Digambar di 9 posisi supaya tekstur menyambung mulus saat diulang.
    for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
      c.beginPath(); c.ellipse(x + dx, y + dy, rad, ry, rot, 0, Math.PI * 2); c.fill();
    }
  }
  c.globalAlpha = .5; c.lineWidth = 1.2;
  for (let i = 0; i < 900; i++) {
    const x = r() * size, y = r() * size;
    c.strokeStyle = r() < .6 ? '#7d8a45' : '#8a7740';
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + (r() - .5) * 3, y - 2 - r() * 4); c.stroke();
  }
  c.globalAlpha = 1;
  tex.update();
  tex.anisotropicFilteringLevel = 8;
  const mat = new StandardMaterial('ground mat', scene);
  mat.diffuseTexture = tex;
  mat.specularColor = Color3.Black();
  const SIZE = 2400;
  tex.uScale = tex.vScale = SIZE / 9;
  const ground = MeshBuilder.CreateGround('soil', { width: SIZE, height: SIZE, subdivisions: 1 }, scene);
  ground.material = mat; ground.isPickable = false;
};

// Tanah terinjak di sekitar tandan + bayangan lembut di bawahnya.
const buildDecals = (scene: Scene) => {
  const decal = (name: string, radius: number, y: number, stops: [number, string][]) => {
    const t = new DynamicTexture(name + ' tex', { width: 128, height: 128 }, scene, false);
    const c = ctx2d(t);
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    stops.forEach(([o, col]) => g.addColorStop(o, col));
    c.fillStyle = g; c.fillRect(0, 0, 128, 128);
    t.hasAlpha = true; t.update();
    const m = new StandardMaterial(name + ' mat', scene);
    m.diffuseTexture = t; m.useAlphaFromDiffuseTexture = true;
    m.transparencyMode = Material.MATERIAL_ALPHABLEND;
    m.specularColor = Color3.Black(); m.backFaceCulling = false; m.zOffset = -2;
    const d = MeshBuilder.CreateDisc(name, { radius, tessellation: 48 }, scene);
    d.rotation.x = Math.PI / 2; d.position.y = y; d.material = m; d.isPickable = false;
  };
  decal('trampled soil', 6, .012, [[0, 'rgba(128,102,62,.9)'], [.55, 'rgba(118,94,56,.55)'], [1, 'rgba(110,88,52,0)']]);
  decal('bunch shadow', 1.7, .02, [[0, 'rgba(0,0,0,.55)'], [.6, 'rgba(0,0,0,.3)'], [1, 'rgba(0,0,0,0)']]);
};

/* ------------------------------ pohon sawit ------------------------------ */
type TreeSpot = { x: number; z: number; hero: boolean };

// Tentukan posisi pohon: beberapa "hero" yang pasti terlihat dari kamera lobby,
// sisanya tersebar melingkar. Tidak ada yang menghalangi jalur kamera.
const planTrees = (rand: () => number): TreeSpot[] => {
  const Fx = -Math.cos(MENU_ALPHA), Fz = -Math.sin(MENU_ALPHA);
  const Rx = Fz, Rz = -Fx;
  const camPts: [number, number][] = [];
  for (let k = 0; k <= 8; k++) {
    const t = k / 8, a = MENU_ALPHA + PLAY_ALPHA_DELTA * t, b = lerp(MENU_BETA, PLAY_BETA, t), r = lerp(MENU_RADIUS, PLAY_RADIUS, t);
    camPts.push([r * Math.cos(a) * Math.sin(b), r * Math.sin(a) * Math.sin(b)]);
  }
  const distSeg = (px: number, pz: number, cx: number, cz: number) => {
    const dx = -cx, dz = -cz, l2 = dx * dx + dz * dz;
    const t = clamp01(((px - cx) * dx + (pz - cz) * dz) / l2);
    return Math.hypot(px - (cx + dx * t), pz - (cz + dz * t));
  };
  const spots: TreeSpot[] = [];
  const ok = (x: number, z: number) =>
    Math.hypot(x, z) >= 8 &&
    camPts.every(([cx, cz]) => Math.hypot(x - cx, z - cz) > 7 && distSeg(x, z, cx, cz) > 4.5) &&
    spots.every(s => Math.hypot(s.x - x, s.z - z) > 4.8);

  // [jarak ke depan dari tandan, geser kanan(+)/kiri(-)]
  const HERO: [number, number][] = [[6,-13.5],[6,14],[16,-9],[18,7.5],[27,-2],[25,13],[12,-4],[34,6],[40,-12]];
  for (const [a, b] of HERO) {
    const x = Fx * a + Rx * b, z = Fz * a + Rz * b;
    if (ok(x, z)) spots.push({ x, z, hero: true });
  }
  const N = 30;
  for (let i = 0; i < N; i++) {
    for (let tries = 0; tries < 6; tries++) {
      const ang = (i + rand()) / N * Math.PI * 2, d = 14 + Math.pow(rand(), 1.4) * 42;
      const x = Math.cos(ang) * d, z = Math.sin(ang) * d;
      if (ok(x, z)) { spots.push({ x, z, hero: false }); break; }
    }
  }
  return spots;
};

const buildPalms = (scene: Scene, rand: () => number, spots: TreeSpot[]) => {
  // Batang: tekstur bekas pelepah.
  const tt = new DynamicTexture('trunk tex', { width: 128, height: 256 }, scene, true);
  const c = ctx2d(tt);
  c.fillStyle = '#5a4631'; c.fillRect(0, 0, 128, 256);
  c.lineWidth = 2;
  for (let row = 0; row < 18; row++) {
    const y = row * 14.2 + 4;
    for (let col = 0; col < 7; col++) {
      const x = col * 18.3 + (row % 2) * 9;
      for (const dx of [-128, 0, 128]) {
        c.beginPath(); c.ellipse(x + dx, y, 9, 5.5, 0, 0, Math.PI * 2);
        c.fillStyle = '#6d573e'; c.fill(); c.strokeStyle = '#2b2015'; c.stroke();
      }
    }
  }
  tt.update(); tt.anisotropicFilteringLevel = 4;
  const trunkMat = new StandardMaterial('trunk mat', scene);
  trunkMat.diffuseTexture = tt; trunkMat.specularColor = Color3.Black();
  const trunk = MeshBuilder.CreateCylinder('trunk', { height: 1, diameterBottom: .85, diameterTop: .58, tessellation: 12 }, scene);
  trunk.bakeTransformIntoVertices(Matrix.Translation(0, .5, 0));
  trunk.material = trunkMat;

  // Pelepah: pita melengkung berbentuk V dengan tekstur anak daun.
  const ft = new DynamicTexture('frond tex', { width: 256, height: 128 }, scene, true);
  const fc = ctx2d(ft);
  fc.clearRect(0, 0, 256, 128);
  fc.lineWidth = 3.2; fc.lineCap = 'round';
  for (let x = 6, n = 0; x < 246; x += 7, n++) {
    for (const side of [-1, 1]) {
      fc.strokeStyle = n % 2 ? '#5d8a2c' : '#4b6f25';
      fc.beginPath(); fc.moveTo(x, 64); fc.quadraticCurveTo(x + 6, 64 + side * 31, x + 16, 64 + side * 58); fc.stroke();
    }
  }
  fc.strokeStyle = '#8a7a3a'; fc.lineWidth = 5;
  fc.beginPath(); fc.moveTo(0, 64); fc.lineTo(256, 64); fc.stroke();
  ft.hasAlpha = true; ft.update(); ft.anisotropicFilteringLevel = 4;
  const frondMat = new StandardMaterial('frond mat', scene);
  frondMat.diffuseTexture = ft; frondMat.useAlphaFromDiffuseTexture = true;
  frondMat.transparencyMode = Material.MATERIAL_ALPHATEST; frondMat.alphaCutOff = .4;
  frondMat.backFaceCulling = false; frondMat.twoSidedLighting = true; frondMat.specularColor = Color3.Black();

  const frond = new Mesh('frond', scene);
  {
    const N = 12, L = 4.4, positions: number[] = [], uvs: number[] = [], indices: number[] = [], normals: number[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, x = L * t, y = 1.5 * t - 2.4 * t * t;
      const w = 1.05 * Math.pow(Math.sin(Math.PI * Math.min(1, t * .93 + .035)), .6), drop = .5 * w;
      positions.push(x, y - drop, -w, x, y, 0, x, y - drop, w);
      uvs.push(t, 0, t, .5, t, 1);
    }
    for (let i = 0; i < N; i++) for (let s = 0; s < 2; s++) {
      const a = i * 3 + s, b = a + 1, c2 = a + 3, d = a + 4;
      indices.push(a, c2, b, b, c2, d);
    }
    VertexData.ComputeNormals(positions, indices, normals);
    const vd = new VertexData();
    vd.positions = positions; vd.indices = indices; vd.normals = normals; vd.uvs = uvs;
    vd.applyToMesh(frond);
  }
  frond.material = frondMat;

  const spear = MeshBuilder.CreateCylinder('spear', { height: 1.6, diameterTop: 0, diameterBottom: .24, tessellation: 7 }, scene);
  spear.bakeTransformIntoVertices(Matrix.Translation(0, .8, 0));
  spear.material = makeMat(scene, 'spear', '#8aa23c');
  const bulb = MeshBuilder.CreateSphere('crown bulb', { diameter: 1, segments: 8 }, scene);
  bulb.material = makeMat(scene, 'bulb', '#4a3a22');

  const trunkM: Matrix[] = [], frondM: Matrix[] = [], spearM: Matrix[] = [], bulbM: Matrix[] = [];
  const NF = 17;
  for (const s of spots) {
    const h = 4.9 + rand() * 1.5, w = .85 + rand() * .3;
    const rm = Matrix.RotationYawPitchRoll(rand() * 6.28, (rand() - .5) * .09, (rand() - .5) * .09);
    trunkM.push(Matrix.Scaling(w, h, w).multiply(rm).multiply(Matrix.Translation(s.x, 0, s.z)));
    const top = Vector3.TransformCoordinates(new Vector3(0, h, 0), rm).add(new Vector3(s.x, 0, s.z));
    const cs = .9 + rand() * .3;
    for (let k = 0; k < NF; k++) {
      const f = k / (NF - 1);
      const yaw = k * 2.39996 + rand() * .35;
      const tilt = lerp(1.0, -.15, f) + (rand() - .5) * .22;
      const sc = cs * (lerp(.85, 1.05, f) + rand() * .12);
      frondM.push(Matrix.Scaling(sc, sc, sc).multiply(Matrix.RotationYawPitchRoll(yaw, 0, tilt)).multiply(Matrix.Translation(top.x, top.y, top.z)));
    }
    spearM.push(Matrix.Scaling(cs, cs, cs).multiply(Matrix.Translation(top.x, top.y - .05, top.z)));
    bulbM.push(Matrix.Scaling(1.25 * cs, .75 * cs, 1.25 * cs).multiply(Matrix.Translation(top.x, top.y - .1, top.z)));
  }
  addThin(trunk, trunkM); addThin(frond, frondM); addThin(spear, spearM); addThin(bulb, bulbM);
};

// Brondolan: buah sawit lepas, berserakan di sekitar pangkal pohon.
const buildBrondolan = (scene: Scene, rand: () => number, spots: TreeSpot[]) => {
  const shades = ['#e0601a', '#a82a12', '#4a2218'].map((hex, i) => makeMat(scene, 'brondolan' + i, hex, true));
  const src = shades.map((m, i) => {
    const s = MeshBuilder.CreateSphere('brondolan' + i, { diameter: .42, segments: 8 }, scene);
    s.material = m; return s;
  });
  const lists: Matrix[][] = shades.map(() => []);
  const drop = (x: number, z: number) => {
    const k = rand(), idx = k < .5 ? 0 : k < .8 ? 1 : 2;
    const s = .85 + rand() * .3;
    const q = Quaternion.RotationYawPitchRoll(rand() * 6.28, (rand() - .5) * 1.2, (rand() - .5) * 1.2);
    lists[idx].push(Matrix.Compose(new Vector3(.85 * s, 1.2 * s, .85 * s), q, new Vector3(x, .19, z)));
  };
  for (const s of spots) {
    const n = s.hero ? 12 : 4 + Math.floor(rand() * 4);
    for (let i = 0; i < n; i++) {
      const a = rand() * 6.28, r = 1.1 + rand() * 2.3;
      drop(s.x + Math.cos(a) * r, s.z + Math.sin(a) * r);
    }
  }
  // Sedikit di sekitar tandan utama.
  for (let i = 0; i < 10; i++) {
    const a = rand() * 6.28, r = 2.4 + rand() * 4.5;
    drop(Math.cos(a) * r, Math.sin(a) * r);
  }
  src.forEach((m, i) => addThin(m, lists[i]));
};

/* --------------------------------- tandan --------------------------------- */
const buildBunch = (scene: Scene, rand: () => number, parent: Mesh) => {
  const shades = ['#6b1b10', '#a82a12', '#d4481a', '#e8691c', '#f59a2c'].map((hex, i) => makeMat(scene, 'fruit' + i, hex, true));
  const fruitSrc = shades.map((m, i) => {
    const s = MeshBuilder.CreateSphere('fruit' + i, { diameter: .36, segments: 10 }, scene);
    s.material = m; s.parent = parent; return s;
  });
  const fruitM: Matrix[][] = shades.map(() => []);
  const C = new Vector3(0, 1, 0), A = new Vector3(.82, .98, .82);
  const normalAt = (n: Vector3) => new Vector3(n.x / A.x, n.y / A.y, n.z / A.z).normalize();

  // Lapisan luar: buah oranye-merah dengan gradasi halus (bukan acak per buah).
  const OUT = 185;
  for (let i = 0; i < OUT; i++) {
    const n = fib(i, OUT);
    const p = C.add(new Vector3(n.x * A.x, n.y * A.y, n.z * A.z).scale(.97));
    const tone = .5 + .5 * Math.sin(Math.atan2(n.z, n.x) * 1.7 + n.y * 3.1 + 1.3);
    let idx = 1 + Math.min(3, Math.floor((.65 * tone + .35 * rand()) * 4));
    if (n.y > .75) idx = Math.max(1, idx - 1);
    const s = .92 + rand() * .2;
    fruitM[idx].push(Matrix.Compose(new Vector3(.82 * s, 1.3 * s, .82 * s), alignUp(normalAt(n)), p));
  }
  // Lapisan dalam yang gelap, menutup celah supaya tidak bolong.
  const IN = 70;
  for (let i = 0; i < IN; i++) {
    const n = fib(i, IN);
    const p = C.add(new Vector3(n.x * A.x, n.y * A.y, n.z * A.z).scale(.72));
    fruitM[0].push(Matrix.Compose(new Vector3(.9, 1.2, .9), alignUp(normalAt(n)), p));
  }
  fruitSrc.forEach((m, i) => addThin(m, fruitM[i]));

  // Duri runcing di sela buah: ciri khas tandan sawit.
  const thorn = MeshBuilder.CreateCylinder('thorn', { height: .6, diameterTop: 0, diameterBottom: .07, tessellation: 5 }, scene);
  thorn.bakeTransformIntoVertices(Matrix.Translation(0, .3, 0));
  thorn.material = makeMat(scene, 'thorn', '#33180d'); thorn.parent = parent;
  const thornM: Matrix[] = [];
  const TH = 84;
  for (let i = 0; i < TH; i++) {
    const n = fib(i + .37, TH);
    const p = C.add(new Vector3(n.x * A.x, n.y * A.y, n.z * A.z).scale(.9));
    const dir = normalAt(n).add(new Vector3(rand() - .5, rand() - .5, rand() - .5).scale(.5)).normalize();
    thornM.push(Matrix.Compose(new Vector3(1, .8 + rand() * .5, 1), alignUp(dir), p));
  }
  addThin(thorn, thornM);

  const core = MeshBuilder.CreateSphere('bunch core', { diameter: 1.4, segments: 8 }, scene);
  core.scaling.set(1.1, 1.35, 1.1); core.position.copyFrom(C); core.material = makeMat(scene, 'core', '#3b1810'); core.parent = parent;
  const stalk = MeshBuilder.CreateCylinder('stalk', { height: .6, diameter: .26, tessellation: 7 }, scene);
  stalk.parent = parent; stalk.position.set(0, 2.25, 0); stalk.material = makeMat(scene, 'stem', '#6e6138');
};

export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reset = useRef<() => void>(() => {});
  const play = useRef<() => void>(() => {});
  const shiftTarget = useRef(MENU_SHIFT);
  const [phase, setPhase] = useState<'menu'|'transition'|'loading'|'ready'>('menu');
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState('');
  const [sceneError, setSceneError] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const lockLandscape = async () => {
    const orientation = screen.orientation as ScreenOrientation & { lock?: (v: string) => Promise<void> };
    try { await orientation?.lock?.('landscape'); } catch { /* Browser may require a gesture. */ }
  };
  const fullscreen = async () => {
    const el = document.documentElement;
    try {
      if (!document.fullscreenElement && el.requestFullscreen) await el.requestFullscreen();
    } catch { /* Fullscreen may be blocked by the browser. */ }
    await lockLandscape();
  };

  useEffect(() => {
    // Installed PWAs may lock orientation without a gesture on supported devices.
    void lockLandscape();
  }, []);

  // Di browser biasa, kunci landscape butuh gesture: ketukan pertama di mana saja
  // langsung masuk fullscreen + landscape (hanya di layar sentuh).
  useEffect(() => {
    if (!window.matchMedia('(pointer:coarse)').matches) return;
    const onTap = () => {
      if (window.matchMedia('(display-mode: fullscreen)').matches) { void lockLandscape(); return; }
      void fullscreen();
    };
    window.addEventListener('pointerdown', onTap);
    return () => window.removeEventListener('pointerdown', onTap);
  }, []);

  // Posisi sawit di layar mengikuti fase: geser saat menu, tengah saat loading.
  useEffect(() => {
    shiftTarget.current = phase === 'menu' ? MENU_SHIFT : 0;
  }, [phase]);

  // Pesan "belum tersedia" hilang sendiri.
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 2600);
    return () => clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    if (!canvas.current) return;
    try {
    const engine = new Engine(canvas.current, true, { stencil: true, powerPreference: 'high-performance' }, false);
    // Tajam di layar HP tapi tidak berat: batasi resolusi render ke 2x.
    engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, 2));
    const scene = new Scene(engine);
    scene.clearColor = new Color4(SKY_HORIZON.r, SKY_HORIZON.g, SKY_HORIZON.b, 1);
    // Kabut menyatukan tanah yang jauh dengan horizon: kesan terbentang luas.
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogColor = SKY_HORIZON.clone();
    scene.fogStart = 28;
    scene.fogEnd = 170;
    const camera = new ArcRotateCamera('camera', MENU_ALPHA, MENU_BETA, MENU_RADIUS, new Vector3(0,1,0), scene);
    camera.fov = .8;
    camera.minZ = .5;
    camera.maxZ = 2500;
    const light = new HemisphericLight('sky light', new Vector3(0,1,0),scene);
    light.intensity = .85;
    light.groundColor = new Color3(.23,.19,.12);
    const sun = new DirectionalLight('sun',new Vector3(-1,-2,1),scene);
    sun.intensity = 1.2;
    sun.diffuse = new Color3(1,.9,.72);

    const rand = makeRng(39);
    buildSky(scene);
    buildGround(scene);
    buildDecals(scene);
    const spots = planTrees(rand);
    buildPalms(scene, rand, spots);
    buildBrondolan(scene, rand, spots);

    const bunch=new Mesh('joj os sawit',scene);
    bunch.position.y=.12;
    buildBunch(scene, rand, bunch);

    // T-handle loading tool, inspired by the reference.
    const metal=makeMat(scene,'steel','#555b57');
    const tool=new Mesh('joj os tool',scene);
    tool.position.set(.25,1.5,0);
    tool.rotation.z=-.55;
    const shaft=MeshBuilder.CreateCylinder('shaft',{height:3.1,diameter:.075,tessellation:8},scene);
    shaft.parent=tool; shaft.position.y=1.55; shaft.material=metal;
    const handle=MeshBuilder.CreateCylinder('T handle',{height:.72,diameter:.12,tessellation:8},scene);
    handle.parent=tool;handle.rotation.z=Math.PI/2;handle.position.y=3.1;handle.material=metal;
    const tip=MeshBuilder.CreateCylinder('tip',{height:.45,diameterTop:.08,diameterBottom:.01,tessellation:8},scene);
    tip.parent=tool;tip.position.y=-.2;tip.material=metal;

    // Geser sawit ke kanan secara halus. Offset dihitung dari lebar layar yang
    // terlihat, jadi posisinya konsisten di semua rasio layar & jarak kamera.
    let shift = MENU_SHIFT;
    scene.onBeforeRenderObservable.add(() => {
      const dt = engine.getDeltaTime() / 1000;
      shift += (shiftTarget.current - shift) * Math.min(1, dt * 4);
      const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
      const visibleWidth = 2 * camera.radius * Math.tan(camera.fov / 2) * aspect;
      camera.targetScreenOffset.x = shift * visibleWidth;
    });

    const animateCamera = (alpha: number, beta: number, radius: number, frames: number) => {
      scene.stopAnimation(camera);
      const ease = new QuadraticEase();
      ease.setEasingMode(EasingFunction.EASINGMODE_EASEINOUT);
      const tracks: [string, number, number][] = [
        ['alpha', camera.alpha, alpha],
        ['beta', camera.beta, beta],
        ['radius', camera.radius, radius],
      ];
      const anims = tracks.map(([prop, from, to]) => {
        const a = new Animation('camera ' + prop, prop, 60, Animation.ANIMATIONTYPE_FLOAT, Animation.ANIMATIONLOOPMODE_CONSTANT);
        a.setKeys([{ frame: 0, value: from }, { frame: frames, value: to }]);
        a.setEasingFunction(ease);
        return a;
      });
      scene.beginDirectAnimation(camera, anims, 0, frames, false);
    };

    // Loading scene keeps the same bunch, rather than swapping it for an icon.
    reset.current=()=>{
      tool.setEnabled(true);
      animateCamera(MENU_ALPHA, MENU_BETA, MENU_RADIUS, 45);
    };
    play.current=()=>{
      tool.setEnabled(false);
      animateCamera(MENU_ALPHA + PLAY_ALPHA_DELTA, PLAY_BETA, PLAY_RADIUS, 75);
    };

    engine.runRenderLoop(()=>scene.render());
    const resize=()=>{
      const el=canvas.current;
      if (!el || !el.clientWidth || !el.clientHeight) return;
      engine.resize();
      // Layar hampir kotak butuh FOV lebih lebar supaya sawit tidak terpotong.
      const aspect=el.clientWidth/el.clientHeight;
      camera.fov=aspect < 1.5 ? .95 : .8;
    };
    resize();
    const viewport=window.visualViewport;
    const observer=new ResizeObserver(resize);
    observer.observe(canvas.current!);
    window.addEventListener('resize',resize);
    window.addEventListener('orientationchange',resize);
    viewport?.addEventListener('resize',resize);
    return ()=>{observer.disconnect();window.removeEventListener('resize',resize);window.removeEventListener('orientationchange',resize);viewport?.removeEventListener('resize',resize);scene.dispose();engine.dispose();};
    } catch (error) {
      console.error('Babylon scene failed:', error);
      setSceneError(true);
    }
  },[]);

  useEffect(()=>()=>{
    if(timer.current) clearInterval(timer.current);
    if(startTimer.current) clearTimeout(startTimer.current);
  },[]);

  const start=()=>{
    if (phase!=='menu') return;
    fullscreen(); setNotice(''); setProgress(0); setPhase('transition'); play.current();
    startTimer.current=setTimeout(()=>{
      setPhase('loading'); let n=0;
      timer.current=setInterval(()=>{
        n=Math.min(100,n+5); setProgress(n);
        if(n===100){if(timer.current) clearInterval(timer.current);setPhase('ready');}
      },100);
    },1250);
  };

  // Menu tetap tampil selama transisi supaya bisa fade-out, bukan hilang mendadak.
  const menuShown = phase==='menu' || phase==='transition';

  return <main className={'game '+phase} onContextMenu={e=>e.preventDefault()}>
    <canvas ref={canvas} aria-label="Scene buah sawit 3D" />
    {sceneError && <div className="scene-fallback" role="status"><strong>Mode grafis sederhana</strong><p>WebGL tidak tersedia di perangkat ini.</p></div>}
    <div className="shade" />
    {menuShown && <div className="stage-ui">
      <header className="brand"><span className="eyebrow">SAWIT REPEE</span><h1>Penyawits<br/><em>Gilak</em></h1><p>Gilak kan aja nya sawit bapak mu itu</p></header>
      <nav className="menu" aria-label="Menu utama">
        <button className="primary" onClick={start}><span>▶</span> Play</button>
        <button onClick={()=>setNotice('Join belum tersedia.')}><span>＋</span> Join</button>
        <button onClick={()=>setNotice('Setting belum tersedia.')}><span>⚙</span> Setting</button>
        {notice && <p role="status">{notice}</p>}
      </nav>
    </div>}
    {phase==='loading' && <section className="loading-ui"><span>MEMUAT DUNIA SAWIT</span><div className="track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><i style={{width:progress+'%'}} /></div><b>{progress}%</b></section>}
    {phase==='ready' && <section className="ready-ui"><h2>Area sawit siap</h2><button onClick={()=>{reset.current();setProgress(0);setPhase('menu');}}>Kembali ke menu</button></section>}
    <div className="rotate" role="alert"><i className="rotate-icon" aria-hidden="true" /><strong>Putar perangkat</strong><p>Gunakan mode landscape untuk bermain.</p><button onClick={fullscreen}>Aktifkan landscape &amp; fullscreen</button></div>
  </main>;
}
