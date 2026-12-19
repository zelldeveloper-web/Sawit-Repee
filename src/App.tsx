import { useEffect, useRef, useState } from 'react';
import { Engine, Scene, ArcRotateCamera, Vector3, HemisphericLight, DirectionalLight, MeshBuilder, Color3, Color4, StandardMaterial, Mesh, Animation, QuadraticEase, EasingFunction, Matrix, Quaternion, VertexData, VertexBuffer, DynamicTexture, Material, TransformNode, InstancedMesh } from '@babylonjs/core';
import './menu.css';
import './game.css';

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
  ground.material = mat; ground.isPickable = false; ground.position.y = -.08;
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

const makePalmParts = (scene: Scene) => {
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

  return { trunk, frond, spear, bulb };
};

const buildPalms = (scene: Scene, rand: () => number, spots: TreeSpot[]) => {
  const { trunk, frond, spear, bulb } = makePalmParts(scene);

  const trunkM: Matrix[] = [], frondM: Matrix[] = [], spearM: Matrix[] = [], bulbM: Matrix[] = [];
  const NF = 17;
  for (const s of spots) {
    const gy = H(s.x, s.z), h = 4.9 + rand() * 1.5, w = .85 + rand() * .3;
    const rm = Matrix.RotationYawPitchRoll(rand() * 6.28, (rand() - .5) * .09, (rand() - .5) * .09);
    trunkM.push(Matrix.Scaling(w, h, w).multiply(rm).multiply(Matrix.Translation(s.x, gy, s.z)));
    const top = Vector3.TransformCoordinates(new Vector3(0, h, 0), rm).add(new Vector3(s.x, gy, s.z));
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
    lists[idx].push(Matrix.Compose(new Vector3(.85 * s, 1.2 * s, .85 * s), q, new Vector3(x, .19 + H(x, z), z)));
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

/* ------------------------------ tanah bergelombang ------------------------------ */
const ss = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const wave = (x: number, z: number) =>
  1.5 * Math.sin(x * .05 + 1.3) * Math.cos(z * .045 - .4) + .9 * Math.sin(x * .12 + z * .1 + 2) +
  .5 * Math.sin(x * .27 + .7) * Math.sin(z * .23 + 1.9) + .18 * Math.sin(x * .7 + z * .6);
const FIELD_C = new Vector3(600, 0, 18);
// Tinggi tanah di (x,z). Area lobby (dekat 0,0) tetap rata, kebon & sekelilingnya bergelombang.
const H = (x: number, z: number) => {
  const r = Math.hypot(x, z);
  const a = ss(10, 30, r) * (1 - ss(90, 130, r));
  const b = 1 - ss(90, 130, Math.hypot(x - FIELD_C.x, z - FIELD_C.z));
  return Math.max(a, b) * (wave(x, z) + 3.2) * .55;
};
const hash2 = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const vnoise = (x: number, y: number) => {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return lerp(lerp(hash2(xi, yi), hash2(xi + 1, yi), u), lerp(hash2(xi, yi + 1), hash2(xi + 1, yi + 1), u), v);
};

const makeTerrainMat = (scene: Scene) => {
  const size = 256, tex = new DynamicTexture('terrain tex', { width: size, height: size }, scene, true);
  const c = ctx2d(tex), r = makeRng(21);
  c.fillStyle = '#d2cab6'; c.fillRect(0, 0, size, size);
  const pal = ['#b7ae98', '#e4ddca', '#a8a28c', '#d8d0a6', '#c2b9a0'];
  for (let i = 0; i < 700; i++) {
    const x = r() * size, y = r() * size, rad = 2 + r() * 10, ry = rad * (.4 + r() * .5), rot = r() * 3;
    c.fillStyle = pal[Math.floor(r() * pal.length)]; c.globalAlpha = .18 + r() * .28;
    for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) { c.beginPath(); c.ellipse(x + dx, y + dy, rad, ry, rot, 0, 6.3); c.fill(); }
  }
  c.globalAlpha = .55; c.lineWidth = 1.1;
  for (let i = 0; i < 1100; i++) {
    const x = r() * size, y = r() * size;
    c.strokeStyle = r() < .5 ? '#f1ecd8' : '#8d8670';
    c.beginPath(); c.moveTo(x, y); c.lineTo(x + (r() - .5) * 3, y - 2 - r() * 5); c.stroke();
  }
  c.globalAlpha = 1; tex.update(); tex.anisotropicFilteringLevel = 8;
  const m = new StandardMaterial('terrain mat', scene);
  m.diffuseTexture = tex; m.specularColor = Color3.Black(); m.backFaceCulling = false;
  return m;
};

// Tanah bergelombang dengan warna beragam (lumpur, tanah, liat, rumput subur/kering) menurut tinggi, lereng, dan bercak acak.
const buildTerrain = (scene: Scene, name: string, cx: number, cz: number, half: number, step: number, mat: StandardMaterial) => {
  const n = Math.round(half * 2 / step) + 1;
  const pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [], nor: number[] = [];
  const C: Record<string, number[]> = { mud: [.24, .18, .11], soil: [.44, .32, .19], clay: [.58, .31, .17], lush: [.17, .34, .1], grass: [.34, .45, .17], dry: [.66, .58, .3] };
  const mix = (a: number[], b: number[], t: number) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = cx - half + i * step, z = cz - half + j * step, y = H(x, z);
    pos.push(x, y, z); uv.push(x / 7, z / 7);
    const n1 = vnoise(x * .035, z * .035), n2 = vnoise(x * .4, z * .4), n3 = vnoise(x * .09 + 9, z * .09);
    const slope = (Math.abs(H(x + 1.5, z) - H(x - 1.5, z)) + Math.abs(H(x, z + 1.5) - H(x, z - 1.5))) / 3;
    const grassAmt = clamp01(.3 + 1.1 * (n1 - .5) + .2 * (n2 - .5) - y * .05);
    let c = mix(mix(C.mud, C.soil, clamp01(n3 * 1.5 + .1 * n2)), mix(C.lush, C.grass, clamp01(n2 * 1.4 + n3 * .3)), grassAmt);
    c = mix(c, C.clay, clamp01(slope * 3.5 - .2) * .8);
    c = mix(c, C.dry, clamp01((y - 1.9) * .6) * clamp01(n2 + .2) * .8);
    const tone = .82 + .36 * n2;
    col.push(c[0] * tone, c[1] * tone, c[2] * tone, 1);
  }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, c2 = a + n, d = c2 + 1;
    idx.push(a, c2, b, b, c2, d);
  }
  VertexData.ComputeNormals(pos, idx, nor);
  if (nor[1] < 0) { for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; } VertexData.ComputeNormals(pos, idx, nor); }
  const vd = new VertexData();
  vd.positions = pos; vd.indices = idx; vd.normals = nor; vd.uvs = uv; vd.colors = col;
  const mesh = new Mesh(name, scene);
  vd.applyToMesh(mesh); mesh.material = mat; mesh.isPickable = false;
  return mesh;
};

/* ------------------------------ kebon (gameplay) ------------------------------ */
type Weapon = 'jojos' | 'dodos';
type Palm = { pos: Vector3; crown: TransformNode; fronds: InstancedMesh[]; bunch: InstancedMesh | null; phase: number };

const STORY = [
  { icon: '🐓', text: 'Subuh. Ayam berkokok, mata masih berat… tapi sawit tidak menunggu.' },
  { icon: '🍚', text: 'Bangun tidur, cuci muka, lalu sarapan nasi hangat.' },
  { icon: '🧹', text: 'Beres-beres rumah sebentar sebelum berangkat.' },
  { icon: '🥾', text: 'Pakai sepatu bot, topi caping, dan sarung tangan.' },
  { icon: '🎒', text: 'Bawa jojos, dodos, bekal, dan air minum.' },
  { icon: '🏍️', text: 'Starter motor, tarik gas… berangkat ke kebon!' },
];

const part = (m: Mesh, parent: TransformNode, x: number, y: number, z: number, mat: StandardMaterial) => {
  m.parent = parent; m.position.set(x, y, z); m.material = mat; m.isPickable = false; return m;
};
const capsule = (scene: Scene, h: number, r: number) => MeshBuilder.CreateCapsule('cap', { height: h, radius: r, tessellation: 10, subdivisions: 1, capSubdivisions: 3 }, scene);

const paintMesh = (m: Mesh, r: number, g: number, b: number) => {
  const n = m.getTotalVertices(), c = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { c[i * 4] = r; c[i * 4 + 1] = g; c[i * 4 + 2] = b; c[i * 4 + 3] = 1; }
  m.setVerticesData(VertexBuffer.ColorKind, c);
};

// Tandan sawit detail: ratusan buah bergradasi merah-oranye, inti gelap, duri runcing, dan tangkai. Satu mesh gabungan.
const makeBunchMesh = (scene: Scene, rand: () => number) => {
  const A = new Vector3(.25, .33, .25), list: Mesh[] = [];
  const core = MeshBuilder.CreateSphere('core', { diameter: .4, segments: 8 }, scene);
  core.scaling.set(1.1, 1.5, 1.1); paintMesh(core, .23, .08, .05); list.push(core);
  const normalAt = (n: Vector3) => new Vector3(n.x / A.x, n.y / A.y, n.z / A.z).normalize();
  const ring = (count: number, k: number, dia: number, dark: boolean) => {
    for (let i = 0; i < count; i++) {
      const n = fib(i + (dark ? .4 : 0), count), f = MeshBuilder.CreateSphere('fruit', { diameter: dia, segments: 5 }, scene);
      f.position.set(n.x * A.x * k, n.y * A.y * k, n.z * A.z * k);
      f.scaling.set(1, 1.3, 1); f.rotationQuaternion = alignUp(normalAt(n));
      const tone = .5 + .5 * Math.sin(Math.atan2(n.z, n.x) * 1.7 + n.y * 3.1 + 1.3);
      const t = dark ? .05 : clamp01(.25 + .5 * tone + .3 * rand() - n.y * .12);
      paintMesh(f, lerp(.5, .97, t), lerp(.1, .46, t * t), lerp(.05, .1, t));
      list.push(f);
    }
  };
  ring(96, 1, .15, false); ring(44, .72, .17, true);
  for (let i = 0; i < 46; i++) {
    const n = fib(i + .7, 46), dir = normalAt(n).add(new Vector3(rand() - .5, rand() - .5, rand() - .5).scale(.35)).normalize();
    const t = MeshBuilder.CreateCylinder('thorn', { height: .26, diameterTop: 0, diameterBottom: .03, tessellation: 4 }, scene);
    t.position.set(n.x * A.x + dir.x * .1, n.y * A.y + dir.y * .1, n.z * A.z + dir.z * .1);
    t.rotationQuaternion = alignUp(dir); paintMesh(t, .16, .08, .04); list.push(t);
  }
  const stem = MeshBuilder.CreateCylinder('stem', { height: .18, diameter: .07, tessellation: 6 }, scene);
  stem.position.y = .46; paintMesh(stem, .42, .38, .2); list.push(stem);
  const m = Mesh.MergeMeshes(list, true, true)!;
  m.name = 'bunch src';
  const mat = new StandardMaterial('bunch mat', scene);
  mat.diffuseColor = Color3.White(); mat.specularColor = new Color3(.35, .25, .15); mat.specularPower = 24;
  m.material = mat; m.isVisible = false; m.isPickable = false;
  return m;
};

const buildField = (scene: Scene, rand: () => number, c: Vector3) => {
  const P = makePalmParts(scene);
  [P.trunk, P.frond, P.spear, P.bulb].forEach(m => { m.isVisible = false; m.isPickable = false; });
  const bunchSrc = makeBunchMesh(scene, rand);
  const palms: Palm[] = [];
  const NF = 10;
  for (let row = 0; row < 4; row++) for (let col = 0; col < 5; col++) {
    const x = c.x + (col - 2) * 6.5 + (rand() - .5) * .8, z = c.z + 9 + row * 7 + (rand() - .5) * .8;
    const gy = H(x, z), h = 4.6 + rand() * .8, w = .9 + rand() * .15;
    const tr = P.trunk.createInstance('trunk'); tr.position.set(x, gy, z); tr.scaling.set(w, h, w); tr.rotation.y = rand() * 6.28; tr.isPickable = false;
    const crown = new TransformNode('crown', scene); crown.position.set(x, gy + h, z);
    const sp = P.spear.createInstance('spear'); sp.parent = crown; sp.position.y = -.05; sp.isPickable = false;
    const bl = P.bulb.createInstance('bulb'); bl.parent = crown; bl.position.set(0, -.1, 0); bl.scaling.set(1.25, .75, 1.25); bl.isPickable = false;
    const fronds: InstancedMesh[] = [];
    for (let k = 0; k < NF; k++) {
      const f = k / (NF - 1), fr = P.frond.createInstance('frond');
      fr.parent = crown; fr.isPickable = false;
      fr.rotation.set(0, k * 2.39996 + rand() * .3, lerp(1.0, -.15, f) + (rand() - .5) * .2);
      fr.scaling.setAll(lerp(.85, 1.05, f) + rand() * .12);
      fronds.push(fr);
    }
    const bn = bunchSrc.createInstance('bunch'); bn.parent = crown; bn.isPickable = false;
    const a = rand() * 6.28; bn.position.set(Math.cos(a) * .6, -.9, Math.sin(a) * .6); bn.rotation.y = rand() * 6.28; bn.scaling.setAll(1.15);
    palms.push({ pos: new Vector3(x, gy, z), crown, fronds, bunch: bn, phase: rand() * 6.28 });
  }
  return { palms, bunchSrc };
};

// Motor dengan box paket di kiri-kanan (seperti motor kurir); buah dimuat ke dalam box.
const buildBike = (scene: Scene, bunchSrc: Mesh) => {
  const root = new TransformNode('bike', scene);
  const red = makeMat(scene, 'bike red', '#a8281c', true), dark = makeMat(scene, 'bike dark', '#1d1d1d'),
    steel = makeMat(scene, 'bike steel', '#8a8f8c', true), box = makeMat(scene, 'box', '#2f6b3a', true), boxIn = makeMat(scene, 'box in', '#1f3f26');
  const lamp = makeMat(scene, 'lamp', '#ffe9a0'); lamp.emissiveColor = new Color3(.8, .7, .35);
  part(MeshBuilder.CreateBox('frame', { width: .34, height: .3, depth: 1.2 }, scene), root, 0, .62, 0, red);
  part(MeshBuilder.CreateBox('tank', { width: .4, height: .26, depth: .5 }, scene), root, 0, .88, .3, red);
  part(MeshBuilder.CreateBox('seat', { width: .36, height: .12, depth: .7 }, scene), root, 0, .82, -.35, dark);
  const fork = part(MeshBuilder.CreateCylinder('fork', { height: .85, diameter: .06, tessellation: 8 }, scene), root, 0, .58, .85, steel); fork.rotation.x = .35;
  const bar = part(MeshBuilder.CreateCylinder('bar', { height: .72, diameter: .045, tessellation: 8 }, scene), root, 0, 1.05, .72, dark); bar.rotation.z = Math.PI / 2;
  part(MeshBuilder.CreateSphere('lamp', { diameter: .2, segments: 8 }, scene), root, 0, .95, .92, lamp);
  part(MeshBuilder.CreateBox('rack', { width: 1.2, height: .05, depth: .9 }, scene), root, 0, .66, -.9, steel);
  for (const sx of [-1, 1]) {
    const x = sx * .62, z = -.9;
    part(MeshBuilder.CreateBox('b bottom', { width: .5, height: .04, depth: .82 }, scene), root, x, .7, z, boxIn);
    part(MeshBuilder.CreateBox('b outer', { width: .04, height: .55, depth: .82 }, scene), root, x + sx * .23, .97, z, box);
    part(MeshBuilder.CreateBox('b inner', { width: .04, height: .55, depth: .82 }, scene), root, x - sx * .23, .97, z, boxIn);
    part(MeshBuilder.CreateBox('b front', { width: .5, height: .55, depth: .04 }, scene), root, x, .97, z + .39, box);
    part(MeshBuilder.CreateBox('b back', { width: .5, height: .55, depth: .04 }, scene), root, x, .97, z - .39, box);
    part(MeshBuilder.CreateBox('b rim', { width: .06, height: .05, depth: .86 }, scene), root, x + sx * .23, 1.26, z, steel);
  }
  const wheel = (z: number) => {
    const pv = new TransformNode('wheel', scene); pv.parent = root; pv.position.set(0, .36, z);
    const t = part(MeshBuilder.CreateCylinder('tire', { height: .14, diameter: .72, tessellation: 16 }, scene), pv, 0, 0, 0, dark);
    t.rotation.z = Math.PI / 2;
    const h = part(MeshBuilder.CreateCylinder('hub', { height: .17, diameter: .3, tessellation: 10 }, scene), pv, 0, 0, 0, steel);
    h.rotation.z = Math.PI / 2;
    const sp = part(MeshBuilder.CreateBox('spoke', { width: .17, height: .62, depth: .04 }, scene), pv, 0, 0, 0, steel);
    sp.rotation.x = .3;
    return pv;
  };
  const wheelF = wheel(.9), wheelB = wheel(-.75);
  const load: InstancedMesh[] = [];
  for (let i = 0; i < 8; i++) {
    const side = i % 2 ? 1 : -1, r = Math.floor(i / 2), m = bunchSrc.createInstance('load');
    m.parent = root; m.isPickable = false;
    m.position.set(side * .62 + (r >= 2 ? .07 : -.07), 1.02 + (r >= 2 ? .06 : 0), -.9 + (r % 2 - .5) * .4);
    m.rotation.y = i * 1.3; m.scaling.setAll(.85); m.setEnabled(false); load.push(m);
  }
  return { root, wheelF, wheelB, load };
};

const toolMats = (scene: Scene) => ({
  wood: makeMat(scene, 'wood', '#6b4a2a'), dark: makeMat(scene, 'grip', '#2d2116'), steel: makeMat(scene, 'steel2', '#b8bec0', true),
});
type ToolMats = ReturnType<typeof toolMats>;

// Jojos: galah panjang dengan sabit melengkung (pelepah & buah tinggi).
const makeJojos = (scene: Scene, parent: TransformNode, m: ToolMats) => {
  const n = new TransformNode('jojos', scene); n.parent = parent;
  part(MeshBuilder.CreateCylinder('pole', { height: 3.4, diameter: .055, tessellation: 8 }, scene), n, 0, 1.3, 0, m.wood);
  part(MeshBuilder.CreateCylinder('grip', { height: .4, diameter: .07, tessellation: 8 }, scene), n, 0, .1, 0, m.dark);
  part(MeshBuilder.CreateCylinder('socket', { height: .16, diameter: .08, tessellation: 8 }, scene), n, 0, 3.0, 0, m.steel);
  const b1 = part(MeshBuilder.CreateBox('blade1', { width: .3, height: .06, depth: .09 }, scene), n, .12, 3.1, 0, m.steel); b1.rotation.z = -.35;
  const b2 = part(MeshBuilder.CreateBox('blade2', { width: .26, height: .05, depth: .08 }, scene), n, .33, 3.26, 0, m.steel); b2.rotation.z = -.95;
  const b3 = part(MeshBuilder.CreateBox('blade3', { width: .2, height: .04, depth: .07 }, scene), n, .44, 3.45, 0, m.steel); b3.rotation.z = -1.5;
  n.setEnabled(false); return n;
};
// Dodos: pahat pendek bergagang kayu untuk memotong tandan buah.
const makeDodos = (scene: Scene, parent: TransformNode, m: ToolMats) => {
  const n = new TransformNode('dodos', scene); n.parent = parent;
  part(MeshBuilder.CreateCylinder('handle', { height: .95, diameter: .055, tessellation: 8 }, scene), n, 0, .35, 0, m.wood);
  part(MeshBuilder.CreateCylinder('grip', { height: .32, diameter: .07, tessellation: 8 }, scene), n, 0, .06, 0, m.dark);
  part(MeshBuilder.CreateCylinder('socket', { height: .14, diameter: .075, tessellation: 8 }, scene), n, 0, .88, 0, m.steel);
  part(MeshBuilder.CreateBox('chisel', { width: .12, height: .42, depth: .025 }, scene), n, 0, 1.12, 0, m.steel);
  part(MeshBuilder.CreateCylinder('tip', { height: .06, diameterTop: .12, diameterBottom: .0, tessellation: 4 }, scene), n, 0, 1.36, 0, m.steel);
  n.setEnabled(false); return n;
};

// Karakter orang-orang kebon: proporsi manusia, sendi lutut & siku, topi caping, sarung tangan, bot.
const buildPlayer = (scene: Scene) => {
  const root = new TransformNode('player', scene);
  const shirt = makeMat(scene, 'shirt', '#46604a'), pants = makeMat(scene, 'pants', '#3d3a33'), skin = makeMat(scene, 'skin', '#b9825a'),
    straw = makeMat(scene, 'straw', '#d8b868'), boot = makeMat(scene, 'boot', '#25301f'), glove = makeMat(scene, 'glove', '#d9a93b'),
    scarf = makeMat(scene, 'scarf', '#a8281c'), dark = makeMat(scene, 'eye', '#15100c'), belt = makeMat(scene, 'belt', '#2a1d12');
  const tm = toolMats(scene);
  const torso = part(capsule(scene, .74, .2), root, 0, 1.28, 0, shirt); torso.scaling.set(1, 1, .66);
  part(MeshBuilder.CreateCylinder('belt', { height: .08, diameter: .42, tessellation: 12 }, scene), root, 0, .98, 0, belt).scaling.z = .7;
  part(MeshBuilder.CreateCylinder('neck', { height: .12, diameter: .11, tessellation: 8 }, scene), root, 0, 1.62, 0, skin);
  part(MeshBuilder.CreateTorus('scarf', { diameter: .17, thickness: .06, tessellation: 12 }, scene), root, 0, 1.6, 0, scarf);
  const head = part(MeshBuilder.CreateSphere('head', { diameter: .26, segments: 12 }, scene), root, 0, 1.76, 0, skin); head.scaling.set(.95, 1.15, 1);
  part(MeshBuilder.CreateSphere('nose', { diameter: .045, segments: 6 }, scene), root, 0, 1.745, .13, skin);
  for (const sx of [-1, 1]) {
    part(MeshBuilder.CreateSphere('eye', { diameter: .025, segments: 5 }, scene), root, sx * .05, 1.785, .118, dark);
    part(MeshBuilder.CreateSphere('ear', { diameter: .05, segments: 6 }, scene), root, sx * .125, 1.76, 0, skin);
  }
  part(MeshBuilder.CreateCylinder('hat', { height: .2, diameterTop: .06, diameterBottom: .78, tessellation: 18 }, scene), root, 0, 1.95, 0, straw);
  part(MeshBuilder.CreateCylinder('hat band', { height: .04, diameter: .27, tessellation: 12 }, scene), root, 0, 1.86, 0, belt);

  const leg = (x: number) => {
    const thigh = new TransformNode('thigh', scene); thigh.parent = root; thigh.position.set(x, .95, 0);
    part(capsule(scene, .5, .085), thigh, 0, -.22, 0, pants);
    const knee = new TransformNode('knee', scene); knee.parent = thigh; knee.position.y = -.46;
    part(capsule(scene, .46, .07), knee, 0, -.2, 0, pants);
    part(MeshBuilder.CreateCylinder('boot', { height: .32, diameterTop: .17, diameterBottom: .15, tessellation: 10 }, scene), knee, 0, -.3, 0, boot);
    part(MeshBuilder.CreateBox('foot', { width: .14, height: .1, depth: .3 }, scene), knee, 0, -.44, .06, boot);
    return { thigh, knee };
  };
  const arm = (x: number) => {
    const shoulder = new TransformNode('shoulder', scene); shoulder.parent = root; shoulder.position.set(x, 1.5, 0);
    part(MeshBuilder.CreateSphere('shoulder', { diameter: .16, segments: 8 }, scene), shoulder, 0, 0, 0, shirt);
    part(capsule(scene, .34, .06), shoulder, 0, -.15, 0, shirt);
    const elbow = new TransformNode('elbow', scene); elbow.parent = shoulder; elbow.position.y = -.3;
    part(capsule(scene, .32, .052), elbow, 0, -.14, 0, shirt);
    const hand = new TransformNode('hand', scene); hand.parent = elbow; hand.position.y = -.31;
    part(MeshBuilder.CreateSphere('glove', { diameter: .12, segments: 8 }, scene), hand, 0, 0, 0, glove);
    return { shoulder, elbow, hand };
  };
  const lL = leg(-.1), lR = leg(.1), aL = arm(-.27), aR = arm(.27);
  const jojos = makeJojos(scene, aR.hand, tm), dodos = makeDodos(scene, aR.hand, tm);
  return { root, thighL: lL.thigh, kneeL: lL.knee, thighR: lR.thigh, kneeR: lR.knee, armL: aL.shoulder, elbowL: aL.elbow, armR: aR.shoulder, elbowR: aR.elbow, jojos, dodos };
};

// Lengan & senjata sudut pandang orang pertama (kamera di muka).
const buildViewModel = (scene: Scene) => {
  const root = new TransformNode('viewmodel', scene);
  const sleeve = makeMat(scene, 'vm sleeve', '#46604a'), glove = makeMat(scene, 'vm glove', '#d9a93b');
  const hand = new TransformNode('vm hand', scene); hand.parent = root; hand.position.set(.3, -.34, .62);
  part(MeshBuilder.CreateSphere('vm fist', { diameter: .13, segments: 8 }, scene), hand, 0, 0, 0, glove);
  part(MeshBuilder.CreateCylinder('vm forearm', { height: .6, diameterTop: .1, diameterBottom: .13, tessellation: 10 }, scene), hand, 0, -.34, 0, sleeve);
  const tm = toolMats(scene);
  const jojos = makeJojos(scene, hand, tm), dodos = makeDodos(scene, hand, tm);
  root.setEnabled(false);
  return { root, hand, jojos, dodos };
};

const WeaponIcon = ({ w }: { w: Weapon }) => w === 'jojos'
  ? <svg viewBox="0 0 64 64" aria-hidden="true"><line x1="12" y1="58" x2="42" y2="12" stroke="#9a6b35" strokeWidth="4.5" strokeLinecap="round" /><rect x="39" y="12" width="7" height="6" rx="1.5" transform="rotate(33 42 15)" fill="#8d9490" /><path d="M43 13 Q60 8 58 28 Q54 16 41 19 Z" fill="#dfe5e2" stroke="#6f7774" strokeWidth="1.5" strokeLinejoin="round" /></svg>
  : <svg viewBox="0 0 64 64" aria-hidden="true"><line x1="16" y1="56" x2="38" y2="26" stroke="#9a6b35" strokeWidth="5" strokeLinecap="round" /><rect x="33" y="22" width="9" height="6" rx="1.5" transform="rotate(36 37 25)" fill="#8d9490" /><path d="M36 25 L46 10 L53 14 L47 31 Z" fill="#dfe5e2" stroke="#6f7774" strokeWidth="1.5" strokeLinejoin="round" /></svg>;
const FruitIcon = () => <svg viewBox="0 0 64 64" aria-hidden="true"><ellipse cx="28" cy="38" rx="15" ry="19" fill="#e8691c" stroke="#7a2a0e" strokeWidth="2" /><circle cx="22" cy="30" r="4" fill="#f59a2c" /><circle cx="33" cy="36" r="4" fill="#a82a12" /><circle cx="24" cy="44" r="4" fill="#f59a2c" /><circle cx="34" cy="48" r="3.5" fill="#d4481a" /><line x1="56" y1="8" x2="32" y2="34" stroke="#cfd6d2" strokeWidth="3.5" strokeLinecap="round" /><path d="M32 34 L36 28 L38 32 Z" fill="#cfd6d2" /></svg>;


export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reset = useRef<() => void>(() => {});
  const play = useRef<() => void>(() => {});
  const shiftTarget = useRef(MENU_SHIFT);
  const [phase, setPhase] = useState<'menu'|'transition'|'loading'|'story'|'travel'|'field'>('menu');
  const joy = useRef({ x: 0, y: 0 });
  const joyBase = useRef<HTMLDivElement>(null);
  const joyKnob = useRef<HTMLDivElement>(null);
  const weaponRef = useRef<Weapon>('dodos');
  const act = useRef<(k: 'cut' | 'spear') => void>(() => {});
  const enter = useRef<() => void>(() => {});
  const applyTool = useRef<() => void>(() => {});
  const [weapon, setWeaponState] = useState<Weapon>('dodos');
  const [stats, setStats] = useState({ carry: 0, loaded: 0, fronds: 0, total: 20 });
  const [hint, setHint] = useState('');
  const [storyIdx, setStoryIdx] = useState(0);
  const [loadLabel, setLoadLabel] = useState('MEMUAT DUNIA SAWIT');
  const look = useRef({ yaw: 0, pitch: 0 });
  const camMode = useRef<'fps' | 'tps'>('fps');
  const cross = useRef<HTMLDivElement>(null);
  const applyView = useRef<() => void>(() => {});
  const lookId = useRef<number | null>(null);
  const lookLast = useRef({ x: 0, y: 0 });
  const [camState, setCamState] = useState<'fps' | 'tps'>('fps');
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
    if (!hint) return;
    const t = setTimeout(() => setHint(''), 3200);
    return () => clearTimeout(t);
  }, [hint]);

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

    /* ------------------------------ kebon & gameplay ------------------------------ */
    const FC = new Vector3(600, 0, 0);
    const tmat = makeTerrainMat(scene);
    buildTerrain(scene, 'lobby terrain', 0, 0, 130, 3, tmat);
    buildTerrain(scene, 'field terrain', FIELD_C.x, FIELD_C.z, 130, 3, tmat);
    const bgSpots: TreeSpot[] = [];
    for (let i = 0; i < 46; i++) {
      const a = i / 46 * 6.283 + rand() * .3, d = 34 + rand() * 40;
      const x = FC.x + Math.cos(a) * d, z = FC.z + 14 + Math.sin(a) * d;
      if (Math.abs(x - FC.x) < 22 && z > FC.z + 2 && z < FC.z + 42) continue;
      bgSpots.push({ x, z, hero: false });
    }
    buildPalms(scene, rand, bgSpots);
    buildBrondolan(scene, rand, bgSpots);
    const field = buildField(scene, rand, FC);
    const bike = buildBike(scene, field.bunchSrc);
    const pl = buildPlayer(scene);
    const vm = buildViewModel(scene);
    pl.root.setEnabled(false);
    const PARK = new Vector3(FC.x - 5, 0, FC.z + 2);
    const placeBike = (z: number) => {
      bike.root.position.set(PARK.x, H(PARK.x, z), z);
      bike.root.rotation.x = -Math.atan2(H(PARK.x, z + 1) - H(PARK.x, z - 1), 2);
    };
    placeBike(PARK.z - 46);
    const camTarget = new TransformNode('cam target', scene);

    type Fall = { n: InstancedMesh; v: Vector3; spin: Vector3; kind: 'frond' | 'bunch'; landed: boolean; life: number };
    const falls: Fall[] = [];
    const fallen: InstancedMesh[] = [];
    const g = {
      mode: 'off' as 'off' | 'arrive' | 'play', t: 0, arriveT: 0, face: 0, walk: 0, carry: 0, loaded: 0, fronds: 0,
      y: 0, pos: new Vector3(), toolOn: '' as string, hot: false,
      swing: null as null | { t: number; kind: 'cut' | 'spear'; weapon: Weapon; done: boolean },
    };
    const keys: Record<string, boolean> = {};
    const sync = () => setStats({ carry: g.carry, loaded: g.loaded, fronds: g.fronds, total: field.palms.length });
    const IDLE: Record<Weapon, number> = { jojos: .5, dodos: 1.1 };
    const IDLE_V: Record<Weapon, number> = { jojos: 1.1, dodos: .95 };
    const isFps = () => camMode.current === 'fps';
    // Di kamera muka, target harus ada di depan crosshair.
    const inCone = (x: number, z: number) => {
      if (!isFps()) return true;
      const dx = x - g.pos.x, dz = z - g.pos.z, d = Math.hypot(dx, dz);
      return d < .01 || (dx * Math.sin(look.current.yaw) + dz * Math.cos(look.current.yaw)) / d > .4;
    };
    const nearestPalm = (range: number, ok: (p: Palm) => boolean) => {
      let best: Palm | null = null, bd = range;
      for (const p of field.palms) {
        const d = Math.hypot(p.pos.x - g.pos.x, p.pos.z - g.pos.z);
        if (ok(p) && d < bd && inCone(p.pos.x, p.pos.z)) { bd = d; best = p; }
      }
      return best;
    };
    const nearestFallen = (range: number) => {
      let best = -1, bd = range;
      fallen.forEach((n, i) => {
        const d = Math.hypot(n.position.x - g.pos.x, n.position.z - g.pos.z);
        if (d < bd && inCone(n.position.x, n.position.z)) { bd = d; best = i; }
      });
      return best;
    };
    const detach = (n: InstancedMesh, kind: 'frond' | 'bunch', ox: number, oz: number) => {
      n.computeWorldMatrix(true);
      const p = n.getAbsolutePosition().clone();
      n.parent = null; n.position.copyFrom(p);
      const out = new Vector3(ox, 0, oz); if (out.length() > .01) out.normalize();
      falls.push({ n, kind, landed: false, life: 0, v: out.scale(kind === 'frond' ? 1.6 : .8).add(new Vector3(0, 1.5, 0)), spin: new Vector3(rand() * 3, rand() * 2, rand() * 3 - 1.5) });
    };
    const faceTo = (x: number, z: number) => { if (!isFps()) g.face = Math.atan2(x - g.pos.x, z - g.pos.z); };

    act.current = (kind) => {
      if (g.mode !== 'play' || g.swing) return;
      const w = weaponRef.current;
      if (kind === 'spear') { const i = nearestFallen(3); if (i >= 0) faceTo(fallen[i].position.x, fallen[i].position.z); }
      else {
        const p = w === 'dodos' ? nearestPalm(3.6, q => !!q.bunch) : nearestPalm(4.4, q => q.fronds.length > 0);
        if (p) faceTo(p.pos.x, p.pos.z);
      }
      g.swing = { t: 0, kind, weapon: w, done: false };
    };
    const applyHit = (kind: 'cut' | 'spear', w: Weapon) => {
      if (kind === 'spear') {
        const i = nearestFallen(3);
        if (i < 0) { setHint('Arahkan crosshair ke buah yang jatuh.'); return; }
        fallen[i].setEnabled(false); fallen.splice(i, 1); g.carry++; sync(); setHint('Buah diambil! Bawa ke motor.'); return;
      }
      if (w === 'dodos') {
        const p = nearestPalm(3.6, q => !!q.bunch);
        if (!p) { setHint('Arahkan crosshair ke pohon yang ada buahnya.'); return; }
        detach(p.bunch!, 'bunch', p.pos.x - g.pos.x, p.pos.z - g.pos.z); p.bunch = null; setHint('Buah jatuh! Ambil buahnya.');
      } else {
        const p = nearestPalm(4.4, q => q.fronds.length > 0);
        if (!p) { setHint('Arahkan crosshair ke pohon yang masih punya pelepah.'); return; }
        detach(p.fronds.pop()!, 'frond', p.pos.x - g.pos.x, p.pos.z - g.pos.z); g.fronds++; sync();
      }
    };

    applyTool.current = () => {
      const on = g.mode === 'play' ? weaponRef.current : '';
      const fps = isFps(), key = on + (fps ? 'v' : 't');
      if (key === g.toolOn) return;
      g.toolOn = key;
      pl.jojos.setEnabled(on === 'jojos' && !fps); pl.dodos.setEnabled(on === 'dodos' && !fps);
      vm.jojos.setEnabled(on === 'jojos' && fps); vm.dodos.setEnabled(on === 'dodos' && fps);
    };
    applyView.current = () => {
      const fps = isFps() && g.mode === 'play';
      camera.minZ = fps ? .05 : .5;
      pl.root.setEnabled(g.mode === 'arrive' || (g.mode === 'play' && !fps));
      vm.root.setEnabled(fps);
      g.toolOn = ''; applyTool.current();
    };

    enter.current = () => {
      g.mode = 'arrive'; g.arriveT = 0; g.t = 0; g.swing = null;
      look.current = { yaw: 0, pitch: 0 };
      placeBike(PARK.z - 46);
      pl.root.parent = bike.root; pl.root.position.set(0, .08, -.35); pl.root.rotation.set(0, 0, 0);
      pl.thighL.rotation.x = pl.thighR.rotation.x = -1.2; pl.kneeL.rotation.x = pl.kneeR.rotation.x = 1.3;
      pl.armL.rotation.x = pl.armR.rotation.x = -1.0; pl.elbowL.rotation.x = pl.elbowR.rotation.x = -.3;
      applyView.current();
      camTarget.position.set(PARK.x, bike.root.position.y + 1.1, PARK.z - 46);
      camera.lockedTarget = camTarget;
      camera.alpha = -Math.PI / 2; camera.beta = 1.08; camera.radius = 10;
      sync();
    };

    const onKey = (e: KeyboardEvent, down: boolean) => {
      const k = e.key.toLowerCase();
      keys[k] = down;
      if (!down) return;
      if (k === 'j' || k === ' ') act.current('cut');
      else if (k === 'k') act.current('spear');
      else if (k === 'v') { camMode.current = isFps() ? 'tps' : 'fps'; setCamState(camMode.current); applyView.current(); }
      else if (k === '1') { weaponRef.current = 'jojos'; setWeaponState('jojos'); applyTool.current(); }
      else if (k === '2') { weaponRef.current = 'dodos'; setWeaponState('dodos'); applyTool.current(); }
    };
    const kd = (e: KeyboardEvent) => onKey(e, true), ku = (e: KeyboardEvent) => onKey(e, false);
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
    const cleanupGame = () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };

    scene.onBeforeRenderObservable.add(() => {
      if (g.mode === 'off') return;
      const dt = Math.min(.05, engine.getDeltaTime() / 1000);
      g.t += dt;
      for (const p of field.palms) { p.crown.rotation.z = Math.sin(g.t * .9 + p.phase) * .025; p.crown.rotation.x = Math.cos(g.t * .7 + p.phase) * .02; }

      // Buah / pelepah yang jatuh, mendarat di permukaan tanah bergelombang.
      for (let i = falls.length - 1; i >= 0; i--) {
        const f = falls[i];
        if (!f.landed) {
          f.v.y -= 16 * dt; f.n.position.addInPlace(f.v.scale(dt)); f.n.rotation.addInPlace(f.spin.scale(dt));
          const gy = H(f.n.position.x, f.n.position.z) + (f.kind === 'bunch' ? .3 : .85);
          if (f.n.position.y <= gy) {
            f.n.position.y = gy; f.landed = true;
            if (f.kind === 'bunch') { fallen.push(f.n); f.n.rotation.set(0, f.n.rotation.y, 1.2); } else f.n.rotation.z = .5;
          }
        } else if (f.kind === 'frond') {
          f.life += dt;
          if (f.life > 6) { f.n.setEnabled(false); falls.splice(i, 1); }
        } else falls.splice(i, 1);
      }

      if (g.mode === 'arrive') {
        const remain = PARK.z - bike.root.position.z;
        if (remain > .05) {
          const sp = Math.max(2.5, Math.min(13, remain * 2.2)), step = Math.min(remain, sp * dt);
          placeBike(bike.root.position.z + step);
          bike.wheelF.rotation.x += step / .36; bike.wheelB.rotation.x += step / .36;
        } else {
          g.arriveT += dt;
          if (g.arriveT > .8) {
            pl.root.parent = null; g.pos.set(PARK.x + 1.9, 0, PARK.z); g.y = H(g.pos.x, g.pos.z); g.face = 0;
            pl.root.position.set(g.pos.x, g.y, g.pos.z); pl.root.rotation.set(0, 0, 0);
            for (const j of [pl.thighL, pl.thighR, pl.kneeL, pl.kneeR, pl.armL, pl.elbowL]) j.rotation.x = 0;
            look.current = { yaw: 0, pitch: 0 };
            g.mode = 'play'; applyView.current();
            setHint('Motor sudah diparkir. Seret layar untuk melihat, arahkan crosshair ke pohon!');
          }
        }
        const tp = bike.root.position;
        camTarget.position.set(tp.x, tp.y + 1.1, tp.z);
        return;
      }

      // ---- mode main ----
      const L = look.current, fps = isFps(), K = keys;
      if (K['arrowleft']) L.yaw -= 1.8 * dt;
      if (K['arrowright']) L.yaw += 1.8 * dt;
      if (K['arrowup']) L.pitch = Math.min(1.2, L.pitch + 1.2 * dt);
      if (K['arrowdown']) L.pitch = Math.max(-1.2, L.pitch - 1.2 * dt);
      const sy = Math.sin(L.yaw), cy = Math.cos(L.yaw);
      let jx = joy.current.x, jy = joy.current.y;
      if (!jx && !jy) { jx = (K['d'] ? 1 : 0) - (K['a'] ? 1 : 0); jy = (K['w'] ? 1 : 0) - (K['s'] ? 1 : 0); }
      const mag = Math.min(1, Math.hypot(jx, jy)), moving = mag > .12;
      const mvx = sy * jy + cy * jx, mvz = cy * jy - sy * jx, ml = Math.hypot(mvx, mvz) || 1;
      if (moving) {
        const sp = 4.2 * mag;
        g.pos.x += mvx / ml * sp * dt; g.pos.z += mvz / ml * sp * dt;
        g.walk += sp * dt * 2.3;
      }
      // Tabrakan: batang sawit, motor, batas kebon.
      for (const p of field.palms) {
        const dx = g.pos.x - p.pos.x, dz = g.pos.z - p.pos.z, d = Math.hypot(dx, dz);
        if (d < .9 && d > .001) { g.pos.x = p.pos.x + dx / d * .9; g.pos.z = p.pos.z + dz / d * .9; }
      }
      { const dx = g.pos.x - PARK.x, dz = g.pos.z - PARK.z, d = Math.hypot(dx, dz);
        if (d < 1.6 && d > .001) { g.pos.x = PARK.x + dx / d * 1.6; g.pos.z = PARK.z + dz / d * 1.6; } }
      g.pos.x = Math.max(FC.x - 22, Math.min(FC.x + 22, g.pos.x));
      g.pos.z = Math.max(FC.z - 10, Math.min(FC.z + 40, g.pos.z));
      g.y += (H(g.pos.x, g.pos.z) - g.y) * Math.min(1, dt * 15);

      if (fps) g.face = L.yaw;
      else if (moving && !g.swing) {
        let da = Math.atan2(mvx, mvz) - g.face; da = Math.atan2(Math.sin(da), Math.cos(da));
        g.face += da * Math.min(1, dt * 12);
      }

      // Muat buah ke motor kalau dekat.
      if (g.carry > 0 && Math.hypot(g.pos.x - PARK.x, g.pos.z - PARK.z) < 3.6) {
        g.loaded += g.carry; g.carry = 0;
        bike.load.forEach((m, i) => m.setEnabled(i < g.loaded)); sync();
        setHint(g.loaded >= field.palms.length ? 'Semua buah sudah dimuat. Panen selesai! 🎉' : 'Buah dimuat ke box motor.');
      }

      // Crosshair menyala kalau ada target dalam jangkauan.
      if (fps) {
        const w0 = weaponRef.current;
        const hot = nearestFallen(3) >= 0 || !!(w0 === 'dodos' ? nearestPalm(3.6, q => !!q.bunch) : nearestPalm(4.4, q => q.fronds.length > 0));
        if (hot !== g.hot) { g.hot = hot; cross.current?.classList.toggle('hot', hot); }
      }

      // Ayunan senjata.
      const w = g.swing ? g.swing.weapon : weaponRef.current;
      let u = 0, k = 0;
      if (g.swing) {
        const s = g.swing, dur = .6; s.t += dt; u = Math.min(1, s.t / dur); k = Math.sin(Math.PI * u);
        if (!s.done && u >= .5) { s.done = true; applyHit(s.kind, s.weapon); }
        if (s.t >= dur) g.swing = null;
      }
      const sw = Math.sin(g.walk), mv = moving ? 1 : 0;

      if (fps) {
        // Kamera di muka + goyangan jalan, lengan & senjata di depan mata.
        const head = g.y + 1.62 + Math.abs(Math.sin(g.walk)) * .045 * mv - .02 * mv + Math.sin(g.t * 1.6) * .004;
        camTarget.position.set(g.pos.x + Math.cos(g.walk) * .02 * mv * cy, head, g.pos.z - Math.cos(g.walk) * .02 * mv * sy);
        camera.radius = .02; camera.alpha = -Math.PI / 2 - L.yaw; camera.beta = Math.PI / 2 + L.pitch;
        vm.root.position.set(camTarget.position.x, head, camTarget.position.z);
        vm.root.rotation.set(-L.pitch, L.yaw, 0);
        let rx = IDLE_V[w], hx = .3, hy = -.34, hz = .62;
        if (g.swing) {
          const s = g.swing;
          if (s.kind === 'spear') { hz += .55 * k; hy += .06 * k; rx -= .1 * k; }
          else if (w === 'dodos') { rx += u < .3 ? -.5 * Math.sin(Math.PI * u / .3) : 1.5 * Math.sin(Math.PI * (u - .3) / .7); hy -= .1 * k; hz += .16 * k; hx -= .06 * k; }
          else { rx -= .65 * k; hy += .24 * k; hz += .08 * k; }
        }
        vm.hand.position.set(hx + sw * .014 * mv, hy + Math.abs(Math.cos(g.walk)) * .018 * mv + Math.sin(g.t * 1.6) * .004, hz);
        vm.hand.rotation.x = rx;
      } else {
        // Orang ketiga: badan, langkah kaki berlutut, ayunan tangan.
        pl.root.position.set(g.pos.x, g.y + Math.abs(sw) * .04 * mv, g.pos.z);
        pl.root.rotation.y = g.face;
        const a = sw * .7;
        pl.thighL.rotation.x = mv ? a : pl.thighL.rotation.x * .8;
        pl.thighR.rotation.x = mv ? -a : pl.thighR.rotation.x * .8;
        pl.kneeL.rotation.x = mv ? Math.max(0, -Math.cos(g.walk)) * .9 : pl.kneeL.rotation.x * .8;
        pl.kneeR.rotation.x = mv ? Math.max(0, Math.cos(g.walk)) * .9 : pl.kneeR.rotation.x * .8;
        pl.armL.rotation.x = mv ? -a * .6 : pl.armL.rotation.x * .8;
        pl.elbowL.rotation.x = mv ? -.3 : pl.elbowL.rotation.x * .8;
        let armX = -.5 + mv * sw * .15, elbowX = -.5, tilt = IDLE[w];
        if (g.swing) {
          armX = -.5 - (g.swing.kind === 'cut' && w === 'jojos' ? .6 : 1.0) * k; elbowX = -.5 - .4 * k;
          tilt = IDLE[w] + (g.swing.kind === 'spear' ? .5 : w === 'dodos' ? 1.1 : -.3) * k;
        }
        pl.armR.rotation.x = armX; pl.elbowR.rotation.x = elbowX;
        pl.jojos.rotation.x = tilt - armX - elbowX; pl.dodos.rotation.x = tilt - armX - elbowX;
        // Kamera orang ketiga di belakang pemain, tidak menembus bukit.
        camTarget.position.x += (g.pos.x - camTarget.position.x) * Math.min(1, dt * 8);
        camTarget.position.z += (g.pos.z - camTarget.position.z) * Math.min(1, dt * 8);
        camTarget.position.y = g.y + 1.5;
        const a2 = -Math.PI / 2 - L.yaw, r = 6.5, t = camTarget.position;
        let b = Math.max(.35, Math.min(1.5, 1.2 - L.pitch * .8));
        for (let i = 0; i < 5; i++) {
          const cx = t.x + r * Math.cos(a2) * Math.sin(b), cz = t.z + r * Math.sin(a2) * Math.sin(b), cyv = t.y + r * Math.cos(b);
          if (cyv < H(cx, cz) + .7 && b > .35) b -= .12; else break;
        }
        camera.radius = r; camera.alpha = a2; camera.beta = b;
      }
      applyTool.current();
    });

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
    return ()=>{observer.disconnect();window.removeEventListener('resize',resize);window.removeEventListener('orientationchange',resize);viewport?.removeEventListener('resize',resize);cleanupGame();scene.dispose();engine.dispose();};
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
    fullscreen(); setLoadLabel('MEMUAT DUNIA SAWIT'); setNotice(''); setProgress(0); setPhase('transition'); play.current();
    startTimer.current=setTimeout(()=>{
      setPhase('loading'); let n=0;
      timer.current=setInterval(()=>{
        n=Math.min(100,n+5); setProgress(n);
        if(n===100){if(timer.current) clearInterval(timer.current);setStoryIdx(0);setPhase('story');}
      },100);
    },1250);
  };

  const travel=()=>{
    if(timer.current) clearInterval(timer.current);
    setLoadLabel('BERANGKAT KE KEBON'); setProgress(0); setPhase('travel'); let n=0;
    timer.current=setInterval(()=>{
      n=Math.min(100,n+4); setProgress(n);
      if(n>=100){if(timer.current) clearInterval(timer.current);enter.current();setPhase('field');}
    },90);
  };
  const nextStory=()=>{ if(storyIdx<STORY.length-1) setStoryIdx(storyIdx+1); else travel(); };
  useEffect(()=>{
    if(phase!=='story') return;
    const t=setTimeout(nextStory,3600);
    return ()=>clearTimeout(t);
  });

  const pickWeapon=(w: Weapon)=>{ weaponRef.current=w; setWeaponState(w); applyTool.current(); };
  const moveJoy=(e: React.PointerEvent)=>{
    const b=joyBase.current; if(!b) return;
    const r=b.getBoundingClientRect(), R=r.width/2, lim=R*.7;
    let dx=e.clientX-(r.left+R), dy=e.clientY-(r.top+R);
    const m=Math.hypot(dx,dy); if(m>lim){dx*=lim/m;dy*=lim/m;}
    joy.current={x:dx/lim,y:-dy/lim};
    if(joyKnob.current) joyKnob.current.style.transform=`translate(${dx}px,${dy}px)`;
  };
  const endJoy=()=>{ joy.current={x:0,y:0}; if(joyKnob.current) joyKnob.current.style.transform='translate(0,0)'; };
  const press=(fn:()=>void)=>(e: React.PointerEvent)=>{ e.preventDefault(); fn(); };
  const toggleCam=()=>{ const m=camMode.current==='fps'?'tps':'fps'; camMode.current=m; setCamState(m); applyView.current(); };
  const onLookDown=(e: React.PointerEvent)=>{ if(lookId.current!==null) return; lookId.current=e.pointerId; e.currentTarget.setPointerCapture(e.pointerId); lookLast.current={x:e.clientX,y:e.clientY}; };
  const onLookMove=(e: React.PointerEvent)=>{
    if(e.pointerId!==lookId.current) return;
    const dx=e.clientX-lookLast.current.x, dy=e.clientY-lookLast.current.y;
    lookLast.current={x:e.clientX,y:e.clientY};
    look.current.yaw+=dx*.0055; look.current.pitch=Math.max(-1.2,Math.min(1.2,look.current.pitch-dy*.004));
  };
  const onLookUp=(e: React.PointerEvent)=>{ if(e.pointerId===lookId.current) lookId.current=null; };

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
    {(phase==='loading'||phase==='travel') && <section className="loading-ui"><span>{loadLabel}</span><div className="track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><i style={{width:progress+'%'}} /></div><b>{progress}%</b></section>}
    {phase==='story' && <section className="story" onClick={nextStory}>
      <div className="story-card" key={storyIdx}><i aria-hidden="true">{STORY[storyIdx].icon}</i><p>{STORY[storyIdx].text}</p></div>
      <div className="story-dots">{STORY.map((_,i)=><b key={i} className={i<=storyIdx?'on':''} />)}</div>
      <small>Ketuk untuk lanjut</small>
      <button className="story-skip" onClick={e=>{e.stopPropagation();travel();}}>Lewati ›</button>
    </section>}
    {phase==='field' && <>
      <div className="look" onPointerDown={onLookDown} onPointerMove={onLookMove} onPointerUp={onLookUp} onPointerCancel={onLookUp} />
      {camState==='fps' && <div className="cross" ref={cross} aria-hidden="true"><i /><i /></div>}
      <div className="hud"><b>🌴 Buah di motor {stats.loaded}/{stats.total}</b><span>Dipanggul {stats.carry} · Pelepah {stats.fronds}</span></div>
      <button className="exit" onClick={()=>location.reload()} aria-label="Keluar">✕</button>
      <button className="cam" onPointerDown={press(toggleCam)} aria-label="Ganti kamera">{camState==='fps'?'👁':'🎥'}</button>
      {hint && <p className="hint" role="status">{hint}</p>}
      <div className="joy" ref={joyBase} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);moveJoy(e);}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) moveJoy(e);}} onPointerUp={endJoy} onPointerCancel={endJoy}><div className="knob" ref={joyKnob} /></div>
      <div className="hotbar">
        {(['jojos','dodos'] as Weapon[]).map((w,i)=><button key={w} className={'slot'+(weapon===w?' on':'')} onPointerDown={press(()=>pickWeapon(w))} aria-label={w}><small>{i+1}</small><WeaponIcon w={w} /></button>)}
      </div>
      <div className="actions">
        <button className="act main" onPointerDown={press(()=>act.current('cut'))} aria-label={weapon==='dodos'?'Dodos buah':'Jojos pelepah'}><WeaponIcon w={weapon} /></button>
        <button className="act" onPointerDown={press(()=>act.current('spear'))} aria-label="Ambil buah"><FruitIcon /></button>
      </div>
    </>}
    <div className="rotate" role="alert"><i className="rotate-icon" aria-hidden="true" /><strong>Putar perangkat</strong><p>Gunakan mode landscape untuk bermain.</p><button onClick={fullscreen}>Aktifkan landscape &amp; fullscreen</button></div>
  </main>;
}
