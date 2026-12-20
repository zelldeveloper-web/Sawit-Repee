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
  // Batang realistis: tekstur bekas pelepah dengan shading 3D, pola spiral phyllotaxy.
  const tt = new DynamicTexture('trunk tex', { width: 256, height: 512 }, scene, true);
  const c = ctx2d(tt);
  // Warna dasar batang tua: abu kecokelatan, bervariasi.
  c.fillStyle = '#4d3b2a'; c.fillRect(0, 0, 256, 512);
  // Retakan vertikal halus.
  c.strokeStyle = '#332218'; c.lineWidth = .7; c.globalAlpha = .35;
  for (let i = 0; i < 55; i++) {
    const bx = 12 + Math.random() * 232, by = Math.random() * 512;
    c.beginPath(); c.moveTo(bx, by); c.bezierCurveTo(bx + (Math.random() - .5) * 18, by + 30, bx + (Math.random() - .5) * 14, by + 70, bx + (Math.random() - .5) * 8, by + 110); c.stroke();
  }
  c.globalAlpha = 1;
  // Bekas pelepah: bentuk belah ketupat, tersusun spiral (8 jalur).
  const spirals = 8, perRow = 8;
  for (let row = 0; row < 22; row++) {
    const y = 12 + row * 23.3;
    const off = (row * 37) % perRow;
    for (let col = 0; col < perRow; col++) {
      const x = 10 + col * 32 + (row % 2) * 16;
      // Bayangan bawah (cekungan) — warna gelap.
      c.fillStyle = '#2a1a0e'; c.beginPath();
      c.ellipse(x, y + 5, 14, 7.5, -.08, 0, Math.PI * 2); c.fill();
      // Area tengah — warna batang terekspos.
      c.fillStyle = '#7a6040'; c.beginPath();
      c.ellipse(x, y, 12.5, 6.5, -.05, 0, Math.PI * 2); c.fill();
      // Sorotan atas (tonjolan) — warna terang.
      c.fillStyle = '#9e845c'; c.beginPath();
      c.ellipse(x, y - 4.5, 10, 4.8, -.03, Math.PI * .85, Math.PI * 2.15); c.fill();
      // Tepi bekas pelepah — garis gelap.
      c.strokeStyle = '#1f130a'; c.lineWidth = 1.3;
      c.beginPath(); c.ellipse(x, y, 12.5, 6.5, -.05, 0, Math.PI * 2); c.stroke();
      // Garis tengah horizontal bekas pelepah.
      c.strokeStyle = '#5c3d24'; c.lineWidth = .8;
      c.beginPath(); c.ellipse(x, y - 1, 10, 2.5, 0, 0, Math.PI * 2); c.stroke();
    }
  }
  // Lumut & noda di beberapa titik.
  c.fillStyle = '#4a6b2e'; c.globalAlpha = .18;
  for (let i = 0; i < 30; i++) { c.beginPath(); c.ellipse(40 + Math.random() * 176, Math.random() * 512, 6 + Math.random() * 18, 3 + Math.random() * 8, Math.random() * 3, 0, Math.PI * 2); c.fill(); }
  c.globalAlpha = 1;
  tt.update(); tt.wrapU = 1; tt.wrapV = 1; tt.anisotropicFilteringLevel = 8;
  const trunkMat = new StandardMaterial('trunk mat', scene);
  trunkMat.diffuseTexture = tt; trunkMat.specularColor = new Color3(.04, .03, .02); trunkMat.specularPower = 4;
  const trunk = MeshBuilder.CreateCylinder('trunk', { height: 1, diameterBottom: .88, diameterTop: .56, tessellation: 16 }, scene);
  trunk.bakeTransformIntoVertices(Matrix.Translation(0, .5, 0));
  trunk.material = trunkMat;

  // Pelepah realistis: tekstur anak daun menyirip kanan-kiri, midrib tegas.
  const ft = new DynamicTexture('frond tex', { width: 512, height: 256 }, scene, true);
  const fc = ctx2d(ft);
  fc.clearRect(0, 0, 512, 256);
  // Midrib (ibu tulang daun) — cokelat kekuningan.
  fc.strokeStyle = '#a08040'; fc.lineWidth = 9; fc.lineCap = 'round';
  fc.beginPath(); fc.moveTo(0, 128); fc.quadraticCurveTo(240, 126, 512, 124); fc.stroke();
  fc.strokeStyle = '#c8a858'; fc.lineWidth = 4.5;
  fc.beginPath(); fc.moveTo(0, 128); fc.quadraticCurveTo(240, 127, 512, 125); fc.stroke();
  // Anak daun kiri & kanan — gradasi hijau natural.
  const greens = ['#3d6b1e', '#4f8a28', '#366018', '#5d9e30', '#2d5014', '#68a838', '#447a20', '#3a5e1a'];
  fc.lineWidth = 2.5; fc.lineCap = 'round';
  for (let i = 0; i < 48; i++) {
    const t = (i + .5) / 48, bx = t * 512, mx = t < .45 ? t * 1.55 : 1 - (1 - t) * .7;
    const baseY = 128 - Math.sin(t * .7) * 3;
    for (const side of [-1, 1]) {
      const len = 44 + (1 - Math.abs(t - .5) * 2) * 22;
      const cx = bx + 18 * side, cy = baseY + side * len * .55, ex = bx, ey = baseY + side * len;
      fc.strokeStyle = greens[Math.floor(t * greens.length)];
      fc.globalAlpha = .7 + t * .2;
      fc.beginPath(); fc.moveTo(bx, baseY); fc.quadraticCurveTo(cx, cy, ex, ey); fc.stroke();
    }
  }
  fc.globalAlpha = 1;
  ft.hasAlpha = true; ft.update(); ft.anisotropicFilteringLevel = 8;
  const frondMat = new StandardMaterial('frond mat', scene);
  frondMat.diffuseTexture = ft; frondMat.useAlphaFromDiffuseTexture = true;
  frondMat.transparencyMode = Material.MATERIAL_ALPHATEST; frondMat.alphaCutOff = .35;
  frondMat.backFaceCulling = false; frondMat.twoSidedLighting = true; frondMat.specularColor = new Color3(.06, .1, .04); frondMat.specularPower = 12;

  // Mesh pelepah: pita V dengan midrib alami, ujung meruncing.
  const frond = new Mesh('frond', scene);
  {
    const N = 16, L = 4.6;
    const positions: number[] = [], uvs: number[] = [], indices: number[] = [], normals: number[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, x = L * t;
      // Kurva alami: naik lalu melengkung turun.
      const y = 1.8 * t - 2.8 * t * t;
      // Lebar daun: melebar lalu menyempit ke ujung.
      const w = 1.25 * Math.pow(Math.sin(Math.PI * Math.min(1, t * .92 + .04)), .55);
      const drop = .45 * w;
      // Tiga baris vertex: tepi kiri, midrib (tengah), tepi kanan.
      positions.push(x, y - drop, -w, x, y + .08, 0, x, y - drop, w);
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

  // Tunas pusat (spear) — beberapa lapis, seperti jantung sawit.
  const spear = new Mesh('spear', scene);
  {
    const layers = [{ h: 1.8, r: .22, y: .9 }, { h: 1.4, r: .18, y: .7 }, { h: 1.0, r: .13, y: .5 }];
    const parts: Mesh[] = [];
    layers.forEach((l, i) => {
      const cyl = MeshBuilder.CreateCylinder('sp' + i, { height: l.h, diameterTop: 0, diameterBottom: l.r, tessellation: 9 }, scene);
      cyl.position.y = l.y; cyl.material = makeMat(scene, 'spM' + i, i === 0 ? '#6a8a2e' : i === 1 ? '#8aaa38' : '#aacc44');
      parts.push(cyl);
    });
    const merged = Mesh.MergeMeshes(parts, true, true)!;
    merged.name = 'spear src'; merged.bakeCurrentTransformIntoVertices();
    // Copy data ke spear target.
    const vd = new VertexData();
    vd.positions = merged.getVerticesData(VertexBuffer.PositionKind)!;
    vd.indices = merged.getIndices()!;
    vd.normals = merged.getVerticesData(VertexBuffer.NormalKind)!;
    vd.applyToMesh(spear);
    merged.dispose();
  }
  spear.material = makeMat(scene, 'spear main', '#8aaa38');

  // Umbi mahkota: bola berserabut dengan warna gelap.
  const bulb = MeshBuilder.CreateSphere('crown bulb', { diameter: 1.2, segments: 12 }, scene);
  bulb.scaling.set(1.05, .7, 1.05);
  bulb.material = makeMat(scene, 'bulb', '#332218');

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

// Brondolan realistis: buah lepas dengan gradasi warna natural (hitam, merah tua, oranye).
const buildBrondolan = (scene: Scene, rand: () => number, spots: TreeSpot[]) => {
  const shades = ['#2a1508', '#8b2a0e', '#c54418', '#e06a20', '#f09030'].map((hex, i) => makeMat(scene, 'brondolan' + i, hex, true));
  const src = shades.map((m, i) => {
    const s = MeshBuilder.CreateSphere('brondolan' + i, { diameter: .46, segments: 8 }, scene);
    s.material = m; return s;
  });
  const lists: Matrix[][] = shades.map(() => []);
  const drop = (x: number, z: number) => {
    const k = rand(), idx = k < .3 ? 0 : k < .55 ? 1 : k < .75 ? 2 : k < .9 ? 3 : 4;
    const s = .78 + rand() * .35;
    const q = Quaternion.RotationYawPitchRoll(rand() * 6.28, (rand() - .5) * 1.4, (rand() - .5) * 1.4);
    lists[idx].push(Matrix.Compose(new Vector3(.82 * s, 1.15 * s, .82 * s), q, new Vector3(x, .16 + H(x, z), z)));
  };
  for (const s of spots) {
    const n = s.hero ? 15 : 4 + Math.floor(rand() * 5);
    for (let i = 0; i < n; i++) {
      const a = rand() * 6.28, r = 1.0 + rand() * 2.6;
      drop(s.x + Math.cos(a) * r, s.z + Math.sin(a) * r);
    }
  }
  for (let i = 0; i < 14; i++) {
    const a = rand() * 6.28, r = 2.2 + rand() * 5.5;
    drop(Math.cos(a) * r, Math.sin(a) * r);
  }
  src.forEach((m, i) => addThin(m, lists[i]));
};

/* --------------------------------- tandan --------------------------------- */
const buildBunch = (scene: Scene, rand: () => number, parent: Mesh) => {
  const shades = ['#1f0804', '#5c1308', '#8b1e0a', '#b83812', '#d4551a', '#e87820', '#f5a030'].map((hex, i) => makeMat(scene, 'fruit' + i, hex, true));
  const fruitSrc = shades.map((m, i) => {
    const s = MeshBuilder.CreateSphere('fruit' + i, { diameter: .38, segments: 10 }, scene);
    s.material = m; s.parent = parent; return s;
  });
  const fruitM: Matrix[][] = shades.map(() => []);
  const C = new Vector3(0, 1.05, 0), A = new Vector3(.88, 1.05, .88);
  const normalAt = (n: Vector3) => new Vector3(n.x / A.x, n.y / A.y, n.z / A.z).normalize();

  const OUT = 210;
  for (let i = 0; i < OUT; i++) {
    const n = fib(i, OUT);
    const p = C.add(new Vector3(n.x * A.x, n.y * A.y, n.z * A.z).scale(.98));
    const heightTone = clamp01((n.y + 1) / 2);
    const angleTone = .5 + .5 * Math.sin(Math.atan2(n.z, n.x) * 1.9 + n.y * 2.8 + 1.6);
    const tone = heightTone * .55 + angleTone * .45;
    let idx = 1 + Math.min(5, Math.floor((.7 * tone + .3 * rand()) * 6));
    if (n.y > .8) idx = Math.max(1, idx - 2);
    if (n.y < -.5) idx = Math.min(6, idx + 2);
    const s = .9 + rand() * .22;
    fruitM[idx].push(Matrix.Compose(new Vector3(.8 * s, 1.35 * s, .8 * s), alignUp(normalAt(n)), p));
  }
  const IN = 90;
  for (let i = 0; i < IN; i++) {
    const n = fib(i, IN);
    const p = C.add(new Vector3(n.x * A.x, n.y * A.y, n.z * A.z).scale(.7));
    fruitM[0].push(Matrix.Compose(new Vector3(.88, 1.25, .88), alignUp(normalAt(n)), p));
  }
  const MID = 55;
  for (let i = 0; i < MID; i++) {
    const n = fib(i + .5, MID);
    const p = C.add(new Vector3(n.x * A.x, n.y * A.y, n.z * A.z).scale(.83));
    fruitM[1].push(Matrix.Compose(new Vector3(.85, 1.28, .85), alignUp(normalAt(n)), p));
  }
  fruitSrc.forEach((m, i) => addThin(m, fruitM[i]));

  const thorn = MeshBuilder.CreateCylinder('thorn', { height: .65, diameterTop: 0, diameterBottom: .06, tessellation: 6 }, scene);
  thorn.bakeTransformIntoVertices(Matrix.Translation(0, .32, 0));
  thorn.material = makeMat(scene, 'thorn', '#1f0a04'); thorn.parent = parent;
  const thornM: Matrix[] = [];
  const TH = 120;
  for (let i = 0; i < TH; i++) {
    const n = fib(i + .37, TH);
    const p = C.add(new Vector3(n.x * A.x, n.y * A.y, n.z * A.z).scale(.88));
    const dir = normalAt(n).add(new Vector3(rand() - .5, rand() - .5, rand() - .5).scale(.45)).normalize();
    const st = .75 + rand() * .6;
    thornM.push(Matrix.Compose(new Vector3(.9, st, .9), alignUp(dir), p));
  }
  addThin(thorn, thornM);

  const core = MeshBuilder.CreateSphere('bunch core', { diameter: 1.5, segments: 10 }, scene);
  core.scaling.set(1.15, 1.4, 1.15); core.position.copyFrom(C); core.material = makeMat(scene, 'core', '#2a0e06'); core.parent = parent;
  const stalk = MeshBuilder.CreateCylinder('stalk', { height: .7, diameter: .3, tessellation: 10 }, scene);
  stalk.parent = parent; stalk.position.set(0, 2.35, 0); stalk.material = makeMat(scene, 'stem', '#5a4a2a');
  const ring = MeshBuilder.CreateTorus('ring', { diameter: .38, thickness: .05, tessellation: 12 }, scene);
  ring.parent = parent; ring.position.set(0, 2.3, 0); ring.material = makeMat(scene, 'ring', '#3a2a14');
};

/* ------------------------------ tanah bergelombang ------------------------------ */
const ss = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const wave = (x: number, z: number) =>
  1.5 * Math.sin(x * .05 + 1.3) * Math.cos(z * .045 - .4) + .9 * Math.sin(x * .12 + z * .1 + 2) +
  .5 * Math.sin(x * .27 + .7) * Math.sin(z * .23 + 1.9) + .18 * Math.sin(x * .7 + z * .6);
const FIELD_C = new Vector3(600, 0, 75);
// Tinggi tanah di (x,z). Area lobby (dekat 0,0) tetap rata, kebon & sekelilingnya bergelombang.
const H = (x: number, z: number) => {
  const r = Math.hypot(x, z);
  const a = ss(10, 30, r) * (1 - ss(90, 130, r));
  const b = 1 - ss(100, 140, Math.hypot(x - FIELD_C.x, z - FIELD_C.z));
  return Math.max(a, b) * (wave(x, z) + 3.2) * .55;
};
const hash2 = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const vnoise = (x: number, y: number) => {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return lerp(lerp(hash2(xi, yi), hash2(xi + 1, yi), u), lerp(hash2(xi, yi + 1), hash2(xi + 1, yi + 1), u), v);
};
const grassAmount = (x: number, z: number, y: number) =>
  clamp01(.3 + 1.1 * (vnoise(x * .035, z * .035) - .5) + .2 * (vnoise(x * .4, z * .4) - .5) - y * .05);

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
  // Helai rumput pendek-pendek yang rapat.
  c.lineCap = 'round';
  for (let i = 0; i < 4200; i++) {
    const x = r() * size, y = r() * size, len = 3 + r() * 7, lean = (r() - .5) * 5, tone = r();
    c.globalAlpha = .5 + r() * .4; c.lineWidth = .9 + r() * .8;
    c.strokeStyle = tone < .3 ? '#f4f0dc' : tone < .65 ? '#fffbe8' : '#7c7560';
    for (const dx of [-size, 0, size]) {
      c.beginPath(); c.moveTo(x + dx, y); c.quadraticCurveTo(x + dx + lean * .3, y - len * .6, x + dx + lean, y - len); c.stroke();
    }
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
    pos.push(x, y, z); uv.push(x / 5, z / 5);
    const n2 = vnoise(x * .4, z * .4), n3 = vnoise(x * .09 + 9, z * .09);
    const slope = (Math.abs(H(x + 1.5, z) - H(x - 1.5, z)) + Math.abs(H(x, z + 1.5) - H(x, z - 1.5))) / 3;
    const grassAmt = grassAmount(x, z, y);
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

// Rumpun rumput pendek 3D (dua bidang silang) yang disebar rapat di atas tanah berumput.
const makeTuftSource = (scene: Scene, name: string, tones: string[], seed: number) => {
  const tex = new DynamicTexture(name + ' tex', { width: 128, height: 128 }, scene, true);
  const c = ctx2d(tex), r = makeRng(seed);
  c.clearRect(0, 0, 128, 128); c.lineCap = 'round';
  for (let i = 0; i < 52; i++) {
    const bx = 12 + r() * 104, h = 38 + r() * 80, lean = (r() - .5) * 44;
    c.strokeStyle = tones[Math.floor(r() * tones.length)]; c.lineWidth = 2.2 + r() * 2.6;
    c.beginPath(); c.moveTo(bx, 128); c.quadraticCurveTo(bx + lean * .3, 128 - h * .55, bx + lean, 128 - h); c.stroke();
  }
  tex.hasAlpha = true; tex.update(); tex.anisotropicFilteringLevel = 4;
  const mat = new StandardMaterial(name + ' mat', scene);
  mat.diffuseTexture = tex; mat.useAlphaFromDiffuseTexture = true;
  mat.transparencyMode = Material.MATERIAL_ALPHATEST; mat.alphaCutOff = .38;
  mat.backFaceCulling = false; mat.specularColor = Color3.Black(); mat.emissiveColor = new Color3(.1, .12, .05);
  const w = .62, h = .4;
  const pos = [-w / 2, 0, 0, w / 2, 0, 0, w / 2, h, 0, -w / 2, h, 0, 0, 0, -w / 2, 0, 0, w / 2, 0, h, w / 2, 0, h, -w / 2];
  const vd = new VertexData();
  vd.positions = pos; vd.indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
  vd.normals = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0];
  vd.uvs = [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1];
  const m = new Mesh(name, scene);
  vd.applyToMesh(m); m.material = mat; m.isPickable = false;
  return m;
};
const scatterGrass = (scene: Scene, rand: () => number, x0: number, x1: number, z0: number, z1: number, count: number) => {
  const A = makeTuftSource(scene, 'tuft green', ['#3f7a1c', '#5e9a2a', '#2f6416', '#7aae3a'], 11);
  const B = makeTuftSource(scene, 'tuft dry', ['#9aa23a', '#b8b04a', '#78822c', '#c9b95a'], 13);
  const ma: Matrix[] = [], mb: Matrix[] = [];
  for (let tries = 0; tries < count * 3 && ma.length + mb.length < count; tries++) {
    const x = lerp(x0, x1, rand()), z = lerp(z0, z1, rand()), y = H(x, z), g = grassAmount(x, z, y);
    if (g < .38 + rand() * .12) continue;
    const s = .7 + rand() * .9;
    const m = Matrix.Compose(new Vector3(s, s * (.8 + rand() * .5), s), Quaternion.RotationYawPitchRoll(rand() * 6.28, 0, 0), new Vector3(x, y - .02, z));
    (g > .62 || rand() < .6 ? ma : mb).push(m);
  }
  addThin(A, ma); addThin(B, mb);
};

/* ------------------------------ kebon (gameplay) ------------------------------ */
type Weapon = 'dodos' | 'egrek' | 'cucuk';
type Palm = {
  pos: Vector3; root: TransformNode; crown: TransformNode; scale: number; h: number;
  fronds: InstancedMesh[]; bunch: InstancedMesh | null; opened: boolean; phase: number; vis: boolean; sway: boolean;
};

const STORY = [
  { icon: '🐓', text: 'Subuh. Ayam berkokok, mata masih berat… tapi sawit tidak menunggu.' },
  { icon: '🍚', text: 'Bangun tidur, cuci muka, lalu sarapan nasi hangat.' },
  { icon: '🧹', text: 'Beres-beres rumah sebentar sebelum berangkat.' },
  { icon: '🥾', text: 'Pakai sepatu bot, topi caping, dan sarung tangan.' },
  { icon: '🎒', text: 'Bawa dodos, egrek, cucuk, bekal, dan air minum.' },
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

// Tandan sawit detail: buah bergradasi merah-oranye, inti gelap, duri runcing, dan tangkai. Satu mesh gabungan (ringan untuk 200 pohon).
const makeBunchMesh = (scene: Scene, rand: () => number) => {
  const A = new Vector3(.26, .35, .26), list: Mesh[] = [];
  const core = MeshBuilder.CreateSphere('core', { diameter: .44, segments: 8 }, scene);
  core.scaling.set(1.15, 1.55, 1.15); paintMesh(core, .2, .06, .04); list.push(core);
  const normalAt = (n: Vector3) => new Vector3(n.x / A.x, n.y / A.y, n.z / A.z).normalize();
  // Buah: 2 lapis — luar 96, dalam 38 — dengan warna gradasi alami.
  const ring = (count: number, k: number, dia: number, baseTone: number, spread: number) => {
    for (let i = 0; i < count; i++) {
      const n = fib(i + baseTone * .3, count), f = MeshBuilder.CreateSphere('fruit', { diameter: dia, segments: 5 }, scene);
      f.position.set(n.x * A.x * k, n.y * A.y * k, n.z * A.z * k);
      f.scaling.set(1, 1.35, 1); f.rotationQuaternion = alignUp(normalAt(n));
      const tone = clamp01(baseTone + .45 * Math.sin(Math.atan2(n.z, n.x) * 1.9 + n.y * 3.0 + 1.6) + spread * rand());
      const r = lerp(.28, .96, tone), g = lerp(.05, .44, tone * tone), b = lerp(.03, .11, tone * .7);
      paintMesh(f, r, g, b); list.push(f);
    }
  };
  ring(96, 1.02, .17, .35, .25);
  ring(38, .73, .19, .08, .08);
  // Duri runcing di sela buah.
  for (let i = 0; i < 44; i++) {
    const n = fib(i + .7, 44), dir = normalAt(n).add(new Vector3(rand() - .5, rand() - .5, rand() - .5).scale(.3)).normalize();
    const t = MeshBuilder.CreateCylinder('thorn', { height: .28, diameterTop: 0, diameterBottom: .032, tessellation: 4 }, scene);
    t.position.set(n.x * A.x + dir.x * .12, n.y * A.y + dir.y * .12, n.z * A.z + dir.z * .12);
    t.rotationQuaternion = alignUp(dir); paintMesh(t, .14, .06, .03); list.push(t);
  }
  const stem = MeshBuilder.CreateCylinder('stem', { height: .2, diameter: .08, tessellation: 6 }, scene);
  stem.position.y = .48; paintMesh(stem, .38, .34, .18); list.push(stem);
  const m = Mesh.MergeMeshes(list, true, true)!;
  m.name = 'bunch src';
  const mat = new StandardMaterial('bunch mat', scene);
  mat.diffuseColor = Color3.White(); mat.specularColor = new Color3(.3, .2, .12); mat.specularPower = 28;
  m.material = mat; m.isVisible = false; m.isPickable = false;
  return m;
};

// 200 pohon dengan tinggi beragam: pendek (dodos), sedang, dan tinggi (egrek).
const buildField = (scene: Scene, rand: () => number, c: Vector3) => {
  const P = makePalmParts(scene);
  [P.trunk, P.frond, P.spear, P.bulb].forEach(m => { m.isVisible = false; m.isPickable = false; });
  const bunchSrc = makeBunchMesh(scene, rand);
  const palms: Palm[] = [];
  const NF = 9;
  let bunchTotal = 0;
  for (let row = 0; row < 20; row++) for (let col = 0; col < 10; col++) {
    const x = c.x + (col - 4.5) * 6.5 + (rand() - .5) * .9, z = c.z + 9 + row * 7 + (rand() - .5) * .9;
    const gy = H(x, z), k = rand();
    const h = k < .35 ? 2.6 + rand() * 1.3 : k < .7 ? 4.3 + rand() * 1.5 : 6.2 + rand() * 2.3;
    const s = .7 + h * .07, w = .7 + h * .035;
    const root = new TransformNode('palm', scene); root.position.set(x, gy, z);
    const tr = P.trunk.createInstance('trunk'); tr.parent = root; tr.scaling.set(w, h, w); tr.rotation.y = rand() * 6.28; tr.isPickable = false;
    const crown = new TransformNode('crown', scene); crown.parent = root; crown.position.y = h; crown.scaling.setAll(s);
    const sp = P.spear.createInstance('spear'); sp.parent = crown; sp.position.y = -.05; sp.isPickable = false;
    const bl = P.bulb.createInstance('bulb'); bl.parent = crown; bl.position.set(0, -.1, 0); bl.scaling.set(1.25, .75, 1.25); bl.isPickable = false;
    const fronds: InstancedMesh[] = [];
    for (let i = 0; i < NF; i++) {
      const f = i / (NF - 1), fr = P.frond.createInstance('frond');
      fr.parent = crown; fr.isPickable = false;
      fr.rotation.set(0, i * 2.39996 + rand() * .3, lerp(1.0, -.15, f) + (rand() - .5) * .2);
      fr.scaling.setAll(lerp(.85, 1.05, f) + rand() * .12);
      fronds.push(fr);
    }
    let bn: InstancedMesh | null = null;
    if (rand() < .72) {
      bn = bunchSrc.createInstance('bunch'); bn.parent = crown; bn.isPickable = false;
      const a = rand() * 6.28; bn.position.set(Math.cos(a) * .6, -.9, Math.sin(a) * .6); bn.rotation.y = rand() * 6.28; bn.scaling.setAll(1.1);
      bunchTotal++;
    }
    palms.push({ pos: new Vector3(x, gy, z), root, crown, scale: s, h, fronds, bunch: bn, opened: false, phase: rand() * 6.28, vis: true, sway: false });
  }
  return { palms, bunchSrc, bunchTotal };
};

// Mesh dari daftar segi-empat datar (untuk bilah dodos).
const flatMesh = (scene: Scene, quads: number[][][]) => {
  const pos: number[] = [], idx: number[] = [], nor: number[] = [];
  quads.forEach((q, i) => { q.forEach(p => pos.push(p[0], p[1], p[2])); const b = i * 4; idx.push(b, b + 1, b + 2, b, b + 2, b + 3); });
  VertexData.ComputeNormals(pos, idx, nor);
  const vd = new VertexData(); vd.positions = pos; vd.indices = idx; vd.normals = nor;
  const m = new Mesh('flat', scene); vd.applyToMesh(m); return m;
};

// Motor roda tiga dengan bak kerangka besi (keranjang) seperti di foto.
const buildBike = (scene: Scene, bunchSrc: Mesh) => {
  const root = new TransformNode('bike', scene);
  const black = makeMat(scene, 'bike black', '#181818', true), metal = makeMat(scene, 'bike metal', '#3a3e40', true),
    steel = makeMat(scene, 'bike steel', '#a8aeb4', true), red = makeMat(scene, 'bike red', '#c43020', true),
    rubber = makeMat(scene, 'rubber', '#111111'), cageM = makeMat(scene, 'cage', '#1a1c20', true),
    brown = makeMat(scene, 'bike brown', '#3a2818');
  const lamp = makeMat(scene, 'lamp', '#fff8d0'); lamp.emissiveColor = new Color3(.9, .82, .5);
  // Rangka utama: pipa baja kotak.
  part(MeshBuilder.CreateBox('beam', { width: .36, height: .18, depth: 2.2 }, scene), root, 0, .54, .08, black);
  // Mesin: lebih detail.
  part(MeshBuilder.CreateBox('engine block', { width: .52, height: .44, depth: .52 }, scene), root, 0, .48, .15, metal);
  part(MeshBuilder.CreateCylinder('cyl head', { height: .32, diameter: .28, tessellation: 12 }, scene), root, 0, .8, .2, metal);
  // Knalpot.
  part(MeshBuilder.CreateCylinder('exhaust', { height: 1.4, diameter: .06, tessellation: 8 }, scene), root, .25, .5, -.3, steel);
  // Tangki bensin.
  part(MeshBuilder.CreateBox('tank', { width: .38, height: .24, depth: .54 }, scene), root, 0, 1.0, .5, black);
  // Jok: lebih tebal, bertekstur.
  part(MeshBuilder.CreateBox('seat', { width: .42, height: .14, depth: .66 }, scene), root, 0, .9, -.08, brown);
  // Gardan belakang + as roda.
  part(MeshBuilder.CreateBox('axle', { width: 1.9, height: .12, depth: .14 }, scene), root, 0, .44, -1.12, steel);
  part(MeshBuilder.CreateBox('diff', { width: .32, height: .26, depth: .32 }, scene), root, 0, .48, -1.12, metal);
  // Spakbor belakang.
  for (const sx of [-1, 1]) {
    const fb = MeshBuilder.CreateBox('rear fender', { width: .04, height: .3, depth: .5 }, scene);
    part(fb, root, sx * .75, .55, -.95, black);
  }

  // Bak kerangka besi: struktur lebih rapat & nyata seperti motor langsir.
  const cl: Mesh[] = [], X = .78, Z0 = -.15, Z1 = -2.05, Y0 = .74, HT = .78;
  const bar = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const b = MeshBuilder.CreateBox('bar', { width: w, height: h, depth: d }, scene); b.position.set(x, y, z); cl.push(b);
  };
  const zc = (Z0 + Z1) / 2, len = Z0 - Z1;
  // Rangka bawah bak.
  bar(2 * X, .06, len, 0, Y0, zc);
  // Tiang vertikal di keempat sudut.
  for (const sx of [-1, 1]) for (const zz of [Z0, Z1]) bar(.06, HT, .06, sx * X, Y0 + HT / 2, zz);
  // Rel horizontal samping (3 tingkat).
  for (const yy of [.16, .42, HT]) {
    for (const sx of [-1, 1]) bar(.045, .045, len, sx * X, Y0 + yy, zc);
    bar(2 * X, .045, .045, 0, Y0 + yy, Z1);
    bar(2 * X, .045, .045, 0, Y0 + yy, Z0);
  }
  // Jeruji vertikal samping (lebih rapat).
  for (let i = 1; i < 10; i++) {
    const z = lerp(Z0, Z1, i / 10);
    for (const sx of [-1, 1]) bar(.035, HT, .035, sx * X, Y0 + HT / 2, z);
  }
  // Jeruji belakang.
  for (let i = 1; i < 8; i++) {
    const x = lerp(-X, X, i / 8);
    bar(.035, HT, .035, x, Y0 + HT / 2, Z1);
    bar(.035, HT, .035, x, Y0 + HT / 2, Z0);
  }
  // Palang diagonal di sisi untuk kekuatan.
  for (const sx of [-1, 1]) {
    const dg = MeshBuilder.CreateBox('diag', { width: .03, height: .03, depth: Math.hypot(len, HT) * .95 }, scene);
    dg.position.set(sx * X, Y0 + HT / 2, zc);
    dg.rotation.x = Math.atan2(HT, len);
    cl.push(dg);
  }
  const cage = Mesh.MergeMeshes(cl, true, true)!; cage.parent = root; cage.material = cageM; cage.isPickable = false;

  // Roda dengan tapak offroad (lebih detail).
  const wheel = (parent: TransformNode, x: number, y: number, z: number, R: number, wd: number) => {
    const pv = new TransformNode('wheel', scene); pv.parent = parent; pv.position.set(x, y, z);
    const list: Mesh[] = [];
    // Ban utama.
    const tire = MeshBuilder.CreateCylinder('tire', { height: wd, diameter: R * 2, tessellation: 22 }, scene);
    tire.rotation.z = Math.PI / 2; list.push(tire);
    // Tapak: knob lebih besar dan rapat.
    for (let i = 0; i < 22; i++) {
      const a = i / 22 * Math.PI * 2;
      for (let s = -1; s <= 1; s += 2) {
        const k = MeshBuilder.CreateBox('knob', { width: wd * .42, height: .08, depth: .12 }, scene);
        k.position.set(0, Math.cos(a) * (R + .03), Math.sin(a) * (R + .03) + s * wd * .22);
        k.rotation.x = a; list.push(k);
      }
    }
    const tm = Mesh.MergeMeshes(list, true, true)!; tm.parent = pv; tm.material = rubber; tm.isPickable = false;
    // Velg (hub).
    const hub = part(MeshBuilder.CreateCylinder('hub', { height: wd + .02, diameter: R * .85, tessellation: 14 }, scene), pv, 0, 0, 0, steel);
    hub.rotation.z = Math.PI / 2;
    // Baut velg.
    for (let i = 0; i < 6; i++) {
      const b = i / 6 * Math.PI * 2;
      part(MeshBuilder.CreateCylinder('bolt', { height: .03, diameter: .025, tessellation: 6 }, scene), pv, Math.cos(b) * R * .5, Math.sin(b) * R * .5, 0, steel);
    }
    return pv;
  };
  const wheelBL = wheel(root, -.9, .44, -1.12, .44, .28), wheelBR = wheel(root, .9, .44, -1.12, .44, .28);

  // Roda depan + garpu + shockbreaker merah + lampu + stang.
  const steer = new TransformNode('steer', scene); steer.parent = root; steer.position.set(0, 0, 1.05);
  const wheelF = wheel(steer, 0, .42, .3, .42, .26);
  for (const sx of [-1, 1]) {
    const f = part(MeshBuilder.CreateCylinder('fork', { height: .95, diameter: .055, tessellation: 10 }, scene), steer, sx * .16, .62, .18, steel);
    f.rotation.x = .28;
    const sp = part(MeshBuilder.CreateCylinder('shock', { height: .4, diameter: .085, tessellation: 10 }, scene), steer, sx * .16, .74, .14, red);
    sp.rotation.x = .28;
  }
  // Spakbor depan.
  part(MeshBuilder.CreateBox('fender', { width: .32, height: .05, depth: .66 }, scene), steer, 0, .82, .34, black);
  // Stang.
  const hb = part(MeshBuilder.CreateCylinder('bar', { height: .95, diameter: .035, tessellation: 10 }, scene), steer, 0, 1.18, -.06, black);
  hb.rotation.z = Math.PI / 2;
  // Grip stang.
  for (const sx of [-1, 1]) {
    part(MeshBuilder.CreateCylinder('grip', { height: .12, diameter: .045, tessellation: 8 }, scene), steer, sx * .42, 1.18, -.06, brown);
  }
  // Lampu depan + rumah.
  part(MeshBuilder.CreateBox('lamp house', { width: .34, height: .32, depth: .14 }, scene), steer, 0, 1.02, .22, black);
  const lampMesh = part(MeshBuilder.CreateSphere('lamp', { diameter: .28, segments: 12 }, scene), steer, 0, 1.02, .32, lamp);
  lampMesh.scaling.z = .55;
  // Kaca spion.
  for (const sx of [-1, 1]) {
    const mirrorStem = MeshBuilder.CreateCylinder('mirror stem', { height: .2, diameter: .02, tessellation: 6 }, scene);
    part(mirrorStem, steer, sx * .22, 1.24, -.06, steel);
    const mirrorGlass = MeshBuilder.CreateBox('mirror', { width: .08, height: .06, depth: .01 }, scene);
    part(mirrorGlass, steer, sx * .3, 1.3, -.1, steel);
  }

  // Muatan tandan di bak.
  const load: InstancedMesh[] = [];
  for (let i = 0; i < 40; i++) {
    const col = i % 4, row = Math.floor(i / 4) % 5, layer = Math.floor(i / 20), m = bunchSrc.createInstance('load');
    m.parent = root; m.isPickable = false;
    m.position.set(-.52 + col * .35 + (layer ? .12 : 0), Y0 + .44 + layer * .4, -.48 - row * .34);
    m.rotation.set(0, i * 1.7, (i % 3 - 1) * .65); m.scaling.setAll(.78); m.setEnabled(false); load.push(m);
  }
  return { root, steer, wheelF, wheelBL, wheelBR, load };
};

const toolMats = (scene: Scene) => ({
  pole: makeMat(scene, 'pole', '#2c3744', true), black: makeMat(scene, 'pole black', '#171717'), grip: makeMat(scene, 'grip', '#2d2116'),
  steel: (() => { const m = makeMat(scene, 'steel2', '#cfd7de', true); m.backFaceCulling = false; m.twoSidedLighting = true; return m; })(),
});
type ToolMats = ReturnType<typeof toolMats>;

// Dodos sawit realistis: bilah lebar trapesium melebar ke ujung tajam, gagang pipa ±140 cm, grip kayu.
const makeDodos = (scene: Scene, parent: TransformNode, m: ToolMats) => {
  const n = new TransformNode('dodos', scene); n.parent = parent;
  // Gagang pipa baja.
  part(MeshBuilder.CreateCylinder('pipe', { height: 1.25, diameter: .034, tessellation: 10 }, scene), n, 0, .52, 0, m.pole);
  // Grip kayu di pangkal.
  part(MeshBuilder.CreateCylinder('grip', { height: .34, diameter: .048, tessellation: 10 }, scene), n, 0, .02, 0, m.grip);
  // Soket penyambung gagang-bilah.
  part(MeshBuilder.CreateCylinder('socket', { height: .12, diameterTop: .055, diameterBottom: .036, tessellation: 10 }, scene), n, 0, 1.16, 0, m.pole);
  // Bilah dodos: trapesium melebar ke ujung, dengan bevel tajam.
  const a = .018, b = .065, L = .28, t = .006, y0 = 1.2;
  const blade = flatMesh(scene, [
    [[-a, y0, t], [a, y0, t], [b, y0 + L, t], [-b, y0 + L, t]],
    [[a, y0, -t], [-a, y0, -t], [-b, y0 + L, -t], [b, y0 + L, -t]],
    [[-a, y0, -t], [-a, y0, t], [-b, y0 + L, t], [-b, y0 + L, -t]],
    [[a, y0, t], [a, y0, -t], [b, y0 + L, -t], [b, y0 + L, t]],
    [[-b, y0 + L, t], [b, y0 + L, t], [b, y0 + L, -t], [-b, y0 + L, -t]],
  ]);
  blade.parent = n; blade.material = m.steel; blade.isPickable = false;
  // Ujung tajam miring (bevel).
  const bevel = flatMesh(scene, [
    [[-b, y0 + L, t], [b, y0 + L, t], [b * .7, y0 + L - .04, 0], [-b * .7, y0 + L - .04, 0]],
    [[b, y0 + L, -t], [-b, y0 + L, -t], [-b * .7, y0 + L - .04, 0], [b * .7, y0 + L - .04, 0]],
  ]);
  bevel.parent = n; bevel.material = m.steel; bevel.isPickable = false;
  n.setEnabled(false); return n;
};
// Egrek realistis: galah hitam sangat panjang (±6m), sambungan aluminium, sabit melengkung tajam di ujung.
const makeEgrek = (scene: Scene, parent: TransformNode, m: ToolMats) => {
  const n = new TransformNode('egrek', scene); n.parent = parent;
  const L = 6.2;
  // Galah utama (hitam, seperti pipa besi).
  part(MeshBuilder.CreateCylinder('pole', { height: L + .5, diameter: .038, tessellation: 10 }, scene), n, 0, (L - .5) / 2, 0, m.black);
  // Grip karet di pangkal.
  part(MeshBuilder.CreateCylinder('grip', { height: .38, diameter: .052, tessellation: 10 }, scene), n, 0, .06, 0, m.grip);
  // Collar aluminium (sambungan).
  part(MeshBuilder.CreateCylinder('collar', { height: .32, diameterTop: .065, diameterBottom: .048, tessellation: 10 }, scene), n, 0, L + .12, 0, m.steel);
  // Knob di ujung collar.
  part(MeshBuilder.CreateSphere('knob', { diameter: .1, segments: 8 }, scene), n, 0, L + .34, 0, m.steel);
  // Sabit melengkung: bentuk kait tajam.
  const path: Vector3[] = [], R = .26, cx = .22, cy = L + .38;
  for (let a = 190; a >= -75; a -= 10) {
    const r = a * Math.PI / 180;
    path.push(new Vector3(cx + R * Math.cos(r), cy + R * Math.sin(r), 0));
  }
  const sickle = MeshBuilder.CreateTube('sickle', {
    path,
    radiusFunction: (i: number) => .035 * (1 - i / path.length) + .005,
    tessellation: 8,
  }, scene);
  sickle.scaling.z = .3; sickle.parent = n; sickle.material = m.steel; sickle.isPickable = false;
  // Mata sabit bagian dalam (lebih tipis, tajam).
  const innerPath: Vector3[] = [];
  for (let a = 190; a >= -75; a -= 10) {
    const r = a * Math.PI / 180;
    innerPath.push(new Vector3(cx + (R - .02) * Math.cos(r), cy + (R - .02) * Math.sin(r), 0));
  }
  const innerBlade = MeshBuilder.CreateTube('inner blade', {
    path: innerPath,
    radiusFunction: (i: number) => .018 * (1 - i / innerPath.length) + .003,
    tessellation: 5,
  }, scene);
  innerBlade.scaling.z = .2; innerBlade.parent = n; innerBlade.material = m.steel; innerBlade.isPickable = false;
  n.setEnabled(false); return n;
};
// Cucuk / jojos realistis: gagang T kayu, batang besi panjang, ujung runcing untuk mencucuk brondolan.
const makeCucuk = (scene: Scene, parent: TransformNode, m: ToolMats, bunchSrc: Mesh) => {
  const n = new TransformNode('cucuk', scene); n.parent = parent;
  // Gagang T: pipa horizontal sebagai pegangan.
  const bar = part(MeshBuilder.CreateCylinder('t bar', { height: .34, diameter: .038, tessellation: 10 }, scene), n, 0, 0, 0, m.steel);
  bar.rotation.z = Math.PI / 2;
  // Grip di kedua ujung gagang T.
  for (const sx of [-1, 1]) {
    part(MeshBuilder.CreateCylinder('t grip', { height: .08, diameter: .048, tessellation: 8 }, scene), n, sx * .15, 0, 0, m.grip);
  }
  // Batang utama.
  part(MeshBuilder.CreateCylinder('shaft', { height: 1.05, diameter: .022, tessellation: 8 }, scene), n, 0, .52, 0, m.steel);
  // Mata runcing: 3 lapis makin lancip.
  part(MeshBuilder.CreateCylinder('tip base', { height: .14, diameterTop: .026, diameterBottom: .022, tessellation: 8 }, scene), n, 0, 1.12, 0, m.steel);
  part(MeshBuilder.CreateCylinder('tip mid', { height: .12, diameterTop: .014, diameterBottom: .026, tessellation: 8 }, scene), n, 0, 1.23, 0, m.black);
  part(MeshBuilder.CreateCylinder('tip sharp', { height: .08, diameterTop: 0, diameterBottom: .014, tessellation: 6 }, scene), n, 0, 1.32, 0, m.black);
  // Tandan yang ditusuk (opsional, hanya muncul saat membawa).
  const carry = bunchSrc.createInstance('carry'); carry.parent = n; carry.position.y = .98; carry.scaling.setAll(.88);
  carry.isPickable = false; carry.setEnabled(false);
  n.setEnabled(false); return { n, carry };
};

// Karakter orang kebon realistis: proporsi manusia, sendi lutut & siku, topi caping lebar, sarung tangan, bot karet.
const buildPlayer = (scene: Scene, bunchSrc: Mesh) => {
  const root = new TransformNode('player', scene);
  const shirt = makeMat(scene, 'shirt', '#4a5e48'), pants = makeMat(scene, 'pants', '#3a3830'), skin = makeMat(scene, 'skin', '#c49565'),
    straw = makeMat(scene, 'straw', '#e8c878'), boot = makeMat(scene, 'boot', '#1a2216'), glove = makeMat(scene, 'glove', '#e0b048'),
    scarf = makeMat(scene, 'scarf', '#b82818'), dark = makeMat(scene, 'eye', '#0a0806'), belt = makeMat(scene, 'belt', '#2a1a0e'),
    white = makeMat(scene, 'eye white', '#fafaf5'), mouth = makeMat(scene, 'mouth', '#8b5a4a');
  const tm = toolMats(scene);
  // Badan: lebih berisi.
  const torso = part(capsule(scene, .78, .22), root, 0, 1.3, 0, shirt); torso.scaling.set(1, 1, .68);
  part(MeshBuilder.CreateCylinder('belt', { height: .09, diameter: .44, tessellation: 14 }, scene), root, 0, .98, 0, belt).scaling.z = .72;
  // Leher & syal.
  part(MeshBuilder.CreateCylinder('neck', { height: .14, diameter: .12, tessellation: 10 }, scene), root, 0, 1.65, 0, skin);
  part(MeshBuilder.CreateTorus('scarf', { diameter: .18, thickness: .065, tessellation: 14 }, scene), root, 0, 1.62, 0, scarf);
  // Kepala: lebih detail, dengan alis, pupil, mulut.
  const head = part(MeshBuilder.CreateSphere('head', { diameter: .28, segments: 14 }, scene), root, 0, 1.8, 0, skin);
  head.scaling.set(.92, 1.12, 1);
  // Hidung.
  part(MeshBuilder.CreateSphere('nose', { diameter: .05, segments: 8 }, scene), root, 0, 1.79, .14, skin);
  // Mata: putih + pupil.
  for (const sx of [-1, 1]) {
    part(MeshBuilder.CreateSphere('eyeW', { diameter: .04, segments: 8 }, scene), root, sx * .055, 1.83, .125, white);
    part(MeshBuilder.CreateSphere('pupil', { diameter: .022, segments: 6 }, scene), root, sx * .06, 1.825, .14, dark);
    // Telinga.
    part(MeshBuilder.CreateSphere('ear', { diameter: .055, segments: 8 }, scene), root, sx * .13, 1.81, 0, skin);
  }
  // Alis.
  for (const sx of [-1, 1]) {
    const brow = MeshBuilder.CreateBox('brow', { width: .05, height: .008, depth: .012 }, scene);
    part(brow, root, sx * .06, 1.855, .13, dark);
  }
  // Mulut.
  part(MeshBuilder.CreateBox('mouth', { width: .06, height: .006, depth: .01 }, scene), root, 0, 1.76, .14, mouth);
  // Topi caping: lebih lebar & runcing, seperti asli.
  const hat = part(MeshBuilder.CreateCylinder('hat cone', { height: .22, diameterTop: .04, diameterBottom: .9, tessellation: 22 }, scene), root, 0, 2.02, 0, straw);
  // Anyaman caping: garis-garis.
  const hatRim = part(MeshBuilder.CreateTorus('hat brim', { diameter: .92, thickness: .025, tessellation: 22 }, scene), root, 0, 1.91, 0, straw);
  part(MeshBuilder.CreateCylinder('hat band', { height: .04, diameter: .29, tessellation: 14 }, scene), root, 0, 1.89, 0, belt);
  // Kaki kiri & kanan.
  const leg = (x: number) => {
    const thigh = new TransformNode('thigh', scene); thigh.parent = root; thigh.position.set(x, .96, 0);
    part(capsule(scene, .52, .09), thigh, 0, -.23, 0, pants);
    const knee = new TransformNode('knee', scene); knee.parent = thigh; knee.position.y = -.48;
    part(capsule(scene, .48, .075), knee, 0, -.21, 0, pants);
    // Boot karet: tinggi, mengkilap.
    const bootMesh = part(MeshBuilder.CreateCylinder('boot', { height: .36, diameterTop: .18, diameterBottom: .16, tessellation: 12 }, scene), knee, 0, -.32, 0, boot);
    const foot = part(MeshBuilder.CreateBox('foot', { width: .15, height: .1, depth: .32 }, scene), knee, 0, -.46, .07, boot);
    // Sol boot.
    const sole = MeshBuilder.CreateBox('sole', { width: .16, height: .03, depth: .34 }, scene);
    part(sole, knee, 0, -.51, .07, makeMat(scene, 'sole', '#0a0a06'));
    return { thigh, knee };
  };
  // Lengan.
  const arm = (x: number) => {
    const shoulder = new TransformNode('shoulder', scene); shoulder.parent = root; shoulder.position.set(x, 1.52, 0);
    part(MeshBuilder.CreateSphere('shoulder', { diameter: .18, segments: 10 }, scene), shoulder, 0, 0, 0, shirt);
    part(capsule(scene, .36, .065), shoulder, 0, -.16, 0, shirt);
    const elbow = new TransformNode('elbow', scene); elbow.parent = shoulder; elbow.position.y = -.32;
    part(capsule(scene, .34, .055), elbow, 0, -.15, 0, shirt);
    const hand = new TransformNode('hand', scene); hand.parent = elbow; hand.position.y = -.33;
    // Sarung tangan: lebih jelas.
    part(MeshBuilder.CreateSphere('glove', { diameter: .13, segments: 10 }, scene), hand, 0, 0, 0, glove);
    // Jempol (kecil).
    part(MeshBuilder.CreateCylinder('thumb', { height: .06, diameter: .025, tessellation: 6 }, scene), hand, .06, .03, .02, glove);
    return { shoulder, elbow, hand };
  };
  const lL = leg(-.11), lR = leg(.11), aL = arm(-.28), aR = arm(.28);
  const dodos = makeDodos(scene, aR.hand, tm), egrek = makeEgrek(scene, aR.hand, tm), cu = makeCucuk(scene, aR.hand, tm, bunchSrc);
  return { root, thighL: lL.thigh, kneeL: lL.knee, thighR: lR.thigh, kneeR: lR.knee, armL: aL.shoulder, elbowL: aL.elbow, armR: aR.shoulder, elbowR: aR.elbow, dodos, egrek, cucuk: cu.n, carry: cu.carry };
};

// Lengan & senjata sudut pandang orang pertama (kamera di muka), tangan kiri ikut memegang galah.
const buildViewModel = (scene: Scene, bunchSrc: Mesh) => {
  const root = new TransformNode('viewmodel', scene);
  const sleeve = makeMat(scene, 'vm sleeve', '#46604a'), glove = makeMat(scene, 'vm glove', '#d9a93b');
  const hand = new TransformNode('vm hand', scene); hand.parent = root; hand.position.set(.3, -.34, .62);
  part(MeshBuilder.CreateSphere('vm fist', { diameter: .13, segments: 8 }, scene), hand, 0, 0, 0, glove);
  part(MeshBuilder.CreateCylinder('vm forearm', { height: .6, diameterTop: .1, diameterBottom: .13, tessellation: 10 }, scene), hand, 0, -.34, 0, sleeve);
  const left = new TransformNode('vm left', scene); left.parent = root;
  part(MeshBuilder.CreateSphere('vm fist L', { diameter: .13, segments: 8 }, scene), left, 0, 0, 0, glove);
  const lf = part(MeshBuilder.CreateCylinder('vm forearm L', { height: .6, diameterTop: .13, diameterBottom: .1, tessellation: 10 }, scene), left, 0, 0, .3, sleeve);
  lf.rotation.x = Math.PI / 2;
  const tm = toolMats(scene);
  const dodos = makeDodos(scene, hand, tm), egrek = makeEgrek(scene, hand, tm), cu = makeCucuk(scene, hand, tm, bunchSrc);
  root.setEnabled(false); left.setEnabled(false);
  return { root, hand, left, dodos, egrek, cucuk: cu.n, carry: cu.carry };
};

const WeaponIcon = ({ w }: { w: Weapon }) => w === 'egrek'
  ? <svg viewBox="0 0 64 64" aria-hidden="true"><line x1="12" y1="60" x2="40" y2="17" stroke="#222" strokeWidth="4.5" strokeLinecap="round" /><line x1="38.5" y1="19.5" x2="41.5" y2="14.5" stroke="#b9c0c4" strokeWidth="6" strokeLinecap="round" /><path d="M42 13 C46 1 62 4 60 21 C58 12 51 9 45 16 Z" fill="#dfe7ee" stroke="#6f7774" strokeWidth="1.5" strokeLinejoin="round" /></svg>
  : w === 'cucuk'
  ? <svg viewBox="0 0 64 64" aria-hidden="true"><line x1="13.5" y1="17" x2="26.5" y2="7" stroke="#cfd6d2" strokeWidth="4" strokeLinecap="round" /><line x1="20" y1="12" x2="53" y2="55" stroke="#b9c0c4" strokeWidth="3" strokeLinecap="round" /><path d="M51 53 L58 63 L55 52 Z" fill="#222" /></svg>
  : <svg viewBox="0 0 64 64" aria-hidden="true"><line x1="54" y1="6" x2="25" y2="44" stroke="#394656" strokeWidth="4" strokeLinecap="round" /><polygon points="23.4,42.7 26.6,45.3 16.7,63.8 7.3,56.2" fill="#dfe7ee" stroke="#5b6a78" strokeWidth="1.6" strokeLinejoin="round" /></svg>;
const FruitIcon = () => <svg viewBox="0 0 64 64" aria-hidden="true"><ellipse cx="28" cy="38" rx="15" ry="19" fill="#e8691c" stroke="#7a2a0e" strokeWidth="2" /><circle cx="22" cy="30" r="4" fill="#f59a2c" /><circle cx="33" cy="36" r="4" fill="#a82a12" /><circle cx="24" cy="44" r="4" fill="#f59a2c" /><circle cx="34" cy="48" r="3.5" fill="#d4481a" /><line x1="56" y1="8" x2="32" y2="34" stroke="#cfd6d2" strokeWidth="3.5" strokeLinecap="round" /><path d="M32 34 L36 28 L38 32 Z" fill="#cfd6d2" /></svg>;
const TrikeIcon = () => <svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="12" cy="47" r="8" fill="none" stroke="#e8e4d2" strokeWidth="4" /><circle cx="50" cy="47" r="8" fill="none" stroke="#e8e4d2" strokeWidth="4" /><path d="M12 47 L19 30 L33 30 L38 44" fill="none" stroke="#e8e4d2" strokeWidth="3.5" strokeLinejoin="round" /><rect x="33" y="24" width="26" height="15" fill="none" stroke="#cfd6d2" strokeWidth="2.5" /><path d="M40 24 V39 M46 24 V39 M52 24 V39 M33 31 H59" stroke="#cfd6d2" strokeWidth="1.6" /></svg>;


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
  const act = useRef<(k: string) => void>(() => {});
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
    buildTerrain(scene, 'field terrain', FIELD_C.x, FIELD_C.z, 140, 3, tmat);
    const bgSpots: TreeSpot[] = [];
    for (let i = 0; i < 90; i++) {
      const x = FC.x + (rand() - .5) * 190, z = FIELD_C.z + (rand() - .5) * 270;
      if (Math.abs(x - FC.x) < 42 && z > FC.z - 8 && z < FC.z + 160) continue;
      bgSpots.push({ x, z, hero: false });
    }
    buildPalms(scene, rand, bgSpots);
    buildBrondolan(scene, rand, bgSpots);
    const field = buildField(scene, rand, FC);
    scatterGrass(scene, rand, FC.x - 40, FC.x + 40, FC.z - 14, FC.z + 162, 4200);
    const bike = buildBike(scene, field.bunchSrc);
    const pl = buildPlayer(scene, field.bunchSrc);
    const vm = buildViewModel(scene, field.bunchSrc);
    pl.root.setEnabled(false);
    const PARK = new Vector3(FC.x - 5, 0, FC.z + 2);
    const camTarget = new TransformNode('cam target', scene);
    const BX0 = FC.x - 36, BX1 = FC.x + 36, BZ0 = FC.z - 12, BZ1 = FC.z + 158;

    type Swing = {
      t: number; dur: number; kind: 'frond' | 'bunch' | 'spear'; weapon: Weapon; done: boolean;
      palm: Palm | null; frond: InstancedMesh | null; fruit: InstancedMesh | null; z0: number; tp: number;
      a: number; h: number; p: number;
    };
    type Fall = { n: InstancedMesh; v: Vector3; spin: Vector3; kind: 'frond' | 'bunch'; landed: boolean; life: number };
    const falls: Fall[] = [];
    const fallen: InstancedMesh[] = [];
    const g = {
      mode: 'off' as 'off' | 'arrive' | 'play', riding: false, t: 0, arriveT: 0, face: 0, walk: 0, carry: 0, loaded: 0, fronds: 0,
      y: 0, pos: new Vector3(), toolOn: '' as string, hot: false, swing: null as Swing | null,
      lastCut: 'dodos' as Weapon, speed: 0, steer: 0, bikeYaw: 0, pitchView: 0,
    };
    const keys: Record<string, boolean> = {};
    const bp = bike.root.position;
    const sync = () => setStats({ carry: g.carry, loaded: g.loaded, fronds: g.fronds, total: field.bunchTotal });
    const isFps = () => camMode.current === 'fps';
    const angDiff = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const REACH: Record<Weapon, number> = { dodos: 3.3, egrek: 4.8, cucuk: 3 };
    const DODOS_MAX_H = 4.0;

    // Pose motor mengikuti kontur tanah (kemiringan depan-belakang & kiri-kanan).
    const poseBike = () => {
      const sy = Math.sin(g.bikeYaw), cy = Math.cos(g.bikeYaw), f = 1.4, w = .8;
      const hf = H(bp.x + sy * f, bp.z + cy * f), hb = H(bp.x - sy * f, bp.z - cy * f);
      const hr = H(bp.x + cy * w, bp.z - sy * w), hl = H(bp.x - cy * w, bp.z + sy * w);
      bp.y = (hf + hb + hr + hl) / 4;
      bike.root.rotation.set(-Math.atan2(hf - hb, 2 * f), g.bikeYaw, Math.atan2(hr - hl, 2 * w));
    };
    const setBike = (x: number, z: number, yaw: number) => { bp.x = x; bp.z = z; g.bikeYaw = yaw; poseBike(); };
    setBike(PARK.x, PARK.z - 46, 0);

    const inCone = (x: number, z: number) => {
      if (!isFps()) return true;
      const dx = x - g.pos.x, dz = z - g.pos.z, d = Math.hypot(dx, dz);
      return d < .01 || (dx * Math.sin(look.current.yaw) + dz * Math.cos(look.current.yaw)) / d > .4;
    };
    const nearestPalm = (range: number, ok: (p: Palm) => boolean) => {
      let best: Palm | null = null, bd = range;
      for (const p of field.palms) {
        const d = Math.hypot(p.pos.x - g.pos.x, p.pos.z - g.pos.z);
        if (d < bd && ok(p) && inCone(p.pos.x, p.pos.z)) { bd = d; best = p; }
      }      return best;
    };
    const nearestFallen = (range: number) => {
      let best = -1, bd = range;
      fallen.forEach((n, i) => {
        const d = Math.hypot(n.position.x - g.pos.x, n.position.z - g.pos.z);
        if (d < bd && inCone(n.position.x, n.position.z)) { bd = d; best = i; }
      });
      return best;
    };
    const canCut = (w: Weapon) => (p: Palm) => (p.fronds.length > 0 || !!p.bunch) && (w === 'egrek' || p.h <= DODOS_MAX_H);
    const detach = (n: InstancedMesh, kind: 'frond' | 'bunch', p: Palm) => {
      n.computeWorldMatrix(true);
      const wp = n.getAbsolutePosition().clone();
      n.parent = null; n.position.copyFrom(wp); n.scaling.scaleInPlace(p.scale);
      const out = new Vector3(p.pos.x - g.pos.x, 0, p.pos.z - g.pos.z); if (out.length() > .01) out.normalize();
      falls.push({ n, kind, landed: false, life: 0, v: out.scale(kind === 'frond' ? 1.4 : .6).add(new Vector3(0, kind === 'frond' ? 0 : .5, 0)), spin: new Vector3(rand() * 2, rand() * 2, rand() * 2 - 1) });
    };
    const faceTo = (x: number, z: number) => { if (!isFps()) g.face = Math.atan2(x - g.pos.x, z - g.pos.z); };

    const selectWeapon = (w: Weapon, quiet = false) => {
      if (g.carry > 0 && w !== 'cucuk') { if (!quiet) setHint('Tanganmu penuh: antar buah ke motor dulu.'); return false; }
      weaponRef.current = w; setWeaponState(w); if (w !== 'cucuk') g.lastCut = w; applyTool.current(); return true;
    };

    const startSwing = (kind: 'cut' | 'spear') => {
      const eye = g.y + 1.62;
      if (kind === 'spear') {
        if (g.carry > 0) { setHint('Tanganmu penuh: antar buah ke motor dulu.'); return; }
        selectWeapon('cucuk', true);
        const i = nearestFallen(REACH.cucuk);
        if (i < 0) { setHint('Arahkan crosshair ke buah yang sudah jatuh.'); return; }
        const fr = fallen[i]; faceTo(fr.position.x, fr.position.z);
        const d = Math.hypot(fr.position.x - g.pos.x, fr.position.z - g.pos.z);
        g.swing = { t: 0, dur: 1.0, kind: 'spear', weapon: 'cucuk', done: false, palm: null, frond: null, fruit: fr, z0: 0, tp: Math.max(-.9, Math.atan2(fr.position.y - eye, d)), a: .3, h: .3, p: .55 };
        return;
      }
      if (g.carry > 0) { setHint('Tanganmu penuh: antar buah ke motor dulu.'); return; }
      if (weaponRef.current === 'cucuk') selectWeapon(g.lastCut, true);
      const w = weaponRef.current, ok = canCut(w);
      const p = nearestPalm(REACH[w], ok);
      if (!p) {
        if (w === 'dodos' && nearestPalm(REACH.egrek, canCut('egrek'))) setHint('Pohon terlalu tinggi untuk dodos. Pakai egrek (2).');
        else setHint('Arahkan crosshair ke pohon sawit.');
        return;
      }
      faceTo(p.pos.x, p.pos.z);
      const kindS: 'frond' | 'bunch' = (!p.opened && p.fronds.length > 0) || !p.bunch ? 'frond' : 'bunch';
      const crownY = p.pos.y + p.h, ty = kindS === 'bunch' ? crownY - .9 * p.scale : crownY + .2;
      const d = Math.hypot(p.pos.x - g.pos.x, p.pos.z - g.pos.z);
      const fr = kindS === 'frond' ? p.fronds[p.fronds.length - 1] : null;
      g.swing = {
        t: 0, kind: kindS, weapon: w, done: false, palm: p, frond: fr, fruit: null, z0: fr ? fr.rotation.z : 0,
        tp: Math.max(-.2, Math.min(1.35, Math.atan2(ty - eye, d))),
        dur: kindS === 'frond' ? 1.7 : 1.3, a: .3, h: .5, p: kindS === 'frond' ? .85 : .7,
      };
    };
    const applyHit = (s: Swing) => {
      if (s.kind === 'spear') {
        const i = s.fruit ? fallen.indexOf(s.fruit) : -1;
        if (i < 0) return;
        fallen[i].setEnabled(false); fallen.splice(i, 1); g.carry = 1; sync();
        setHint('Buah dicucuk. Bawa ke motor!');
      } else if (s.palm && s.kind === 'frond' && s.frond) {
        s.palm.fronds.pop(); s.palm.opened = true; detach(s.frond, 'frond', s.palm); g.fronds++; sync();
        setHint(s.palm.bunch ? 'Pelepah jatuh. Sekarang turunkan buahnya.' : 'Pelepah jatuh.');
      } else if (s.palm && s.palm.bunch) {
        detach(s.palm.bunch, 'bunch', s.palm); s.palm.bunch = null; setHint('Buah turun! Cucuk buahnya.');
      }
    };

    const toggleRide = () => {
      if (!g.riding) {
        if (Math.hypot(g.pos.x - bp.x, g.pos.z - bp.z) > 3.8) { setHint('Dekati motor dulu.'); return; }
        g.riding = true; g.speed = 0; g.steer = 0; g.swing = null;
        pl.root.parent = bike.root; pl.root.position.set(0, .0, -.05); pl.root.rotation.set(0, 0, 0);
        pl.thighL.rotation.x = pl.thighR.rotation.x = -1.2; pl.kneeL.rotation.x = pl.kneeR.rotation.x = 1.3;
        pl.armL.rotation.x = pl.armR.rotation.x = -1.0; pl.elbowL.rotation.x = pl.elbowR.rotation.x = -.2;
        look.current.yaw = g.bikeYaw; look.current.pitch = 0;
        setHint('Naik motor. Joystick: maju/mundur & belok.');
      } else {
        if (Math.abs(g.speed) > 1.5) { setHint('Pelankan dulu motornya.'); return; }
        g.riding = false; g.speed = 0;
        pl.root.parent = null;
        const lx = -Math.cos(g.bikeYaw), lz = Math.sin(g.bikeYaw);
        g.pos.set(Math.max(BX0, Math.min(BX1, bp.x + lx * 2.1)), 0, Math.max(BZ0, Math.min(BZ1, bp.z + lz * 2.1)));
        g.y = H(g.pos.x, g.pos.z);
        for (const j of [pl.thighL, pl.thighR, pl.kneeL, pl.kneeR, pl.armL, pl.elbowL]) j.rotation.x = 0;
        setHint('Turun dari motor.');
      }
      applyView.current();
    };

    act.current = (k: string) => {
      if (g.mode !== 'play') return;
      if (k === 'ride') { if (!g.swing) toggleRide(); return; }
      if (k === 'w1' || k === 'w2' || k === 'w3') { if (!g.riding && !g.swing) selectWeapon((['dodos', 'egrek', 'cucuk'] as Weapon[])[+k[1] - 1]); return; }
      if (g.swing || g.riding) return;
      startSwing(k === 'spear' ? 'spear' : 'cut');
    };

    applyTool.current = () => {
      const on = g.mode === 'play' ? weaponRef.current : '';
      const fps = isFps() && !g.riding, tps = !isFps() && !g.riding;
      const key = on + (fps ? 'v' : tps ? 't' : 'r') + (g.carry > 0 ? 'c' : '');
      if (key === g.toolOn) return;
      g.toolOn = key;
      for (const w of ['dodos', 'egrek', 'cucuk'] as Weapon[]) { pl[w].setEnabled(on === w && tps); vm[w].setEnabled(on === w && fps); }
      const car = on === 'cucuk' && g.carry > 0;
      pl.carry.setEnabled(car && tps); vm.carry.setEnabled(car && fps);
      vm.left.setEnabled(fps && (on === 'dodos' || on === 'egrek'));
    };
    applyView.current = () => {
      const fps = isFps();
      camera.minZ = fps ? .05 : .5;
      pl.root.setEnabled(g.mode === 'arrive' || (g.mode === 'play' && !fps));
      vm.root.setEnabled(g.mode === 'play' && fps && !g.riding);
      g.toolOn = ''; applyTool.current();
    };

    enter.current = () => {
      g.mode = 'arrive'; g.arriveT = 0; g.t = 0; g.swing = null; g.riding = false;
      look.current = { yaw: 0, pitch: 0 };
      setBike(PARK.x, PARK.z - 46, 0);
      pl.root.parent = bike.root; pl.root.position.set(0, 0, -.05); pl.root.rotation.set(0, 0, 0);
      pl.thighL.rotation.x = pl.thighR.rotation.x = -1.2; pl.kneeL.rotation.x = pl.kneeR.rotation.x = 1.3;
      pl.armL.rotation.x = pl.armR.rotation.x = -1.0; pl.elbowL.rotation.x = pl.elbowR.rotation.x = -.2;
      applyView.current();
      camTarget.position.set(bp.x, bp.y + 1.1, bp.z);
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
      else if (k === 'e') act.current('ride');
      else if (k === 'v') { camMode.current = isFps() ? 'tps' : 'fps'; setCamState(camMode.current); applyView.current(); }
      else if (k === '1' || k === '2' || k === '3') act.current('w' + k);
    };
    const kd = (e: KeyboardEvent) => onKey(e, true), ku = (e: KeyboardEvent) => onKey(e, false);
    window.addEventListener('keydown', kd); window.addEventListener('keyup', ku);
    const cleanupGame = () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku); };

    // Posisi kamera orang ketiga di belakang target, tidak menembus bukit.
    const tpsCamera = (t: Vector3, yaw: number, pitch: number, r: number) => {
      const a = -Math.PI / 2 - yaw;
      let b = Math.max(.35, Math.min(1.5, 1.2 - pitch * .8));
      for (let i = 0; i < 5; i++) {
        const cx = t.x + r * Math.cos(a) * Math.sin(b), cz = t.z + r * Math.sin(a) * Math.sin(b), cyv = t.y + r * Math.cos(b);
        if (cyv < H(cx, cz) + .7 && b > .35) b -= .12; else break;
      }
      camera.radius = r; camera.alpha = a; camera.beta = b;
    };

    scene.onBeforeRenderObservable.add(() => {
      if (g.mode === 'off') return;
      const dt = Math.min(.05, engine.getDeltaTime() / 1000);
      g.t += dt;

      // Culling jarak + goyang pelan hanya untuk pohon di sekitar pemain (200 pohon tetap ringan).
      const rp = g.mode === 'arrive' || g.riding ? bp : g.pos;
      for (const p of field.palms) {
        const d = Math.hypot(p.pos.x - rp.x, p.pos.z - rp.z), vis = d < 125;
        if (vis !== p.vis) { p.vis = vis; p.root.setEnabled(vis); }
        if (d < 32) { p.sway = true; p.crown.rotation.z = Math.sin(g.t * .9 + p.phase) * .025; p.crown.rotation.x = Math.cos(g.t * .7 + p.phase) * .02; }
        else if (p.sway) { p.sway = false; p.crown.rotation.set(0, 0, 0); }
      }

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
          if (f.life > 8) { f.n.setEnabled(false); falls.splice(i, 1); }
        } else falls.splice(i, 1);
      }

      if (g.mode === 'arrive') {
        const remain = PARK.z - bp.z;
        if (remain > .05) {
          const sp = Math.max(2.5, Math.min(13, remain * 2.2)), step = Math.min(remain, sp * dt);
          setBike(PARK.x, bp.z + step, 0);
          bike.wheelF.rotation.x += step / .4; bike.wheelBL.rotation.x += step / .42; bike.wheelBR.rotation.x += step / .42;
        } else {
          g.arriveT += dt;
          if (g.arriveT > .8) {
            pl.root.parent = null; g.pos.set(PARK.x + 2.3, 0, PARK.z); g.y = H(g.pos.x, g.pos.z); g.face = 0;
            pl.root.position.set(g.pos.x, g.y, g.pos.z); pl.root.rotation.set(0, 0, 0);
            for (const j of [pl.thighL, pl.thighR, pl.kneeL, pl.kneeR, pl.armL, pl.elbowL]) j.rotation.x = 0;
            look.current = { yaw: 0, pitch: 0 };
            g.mode = 'play'; applyView.current();
            setHint('Seret layar untuk melihat. Pohon pendek: dodos. Pohon tinggi: egrek.');
          }
        }
        camTarget.position.set(bp.x, bp.y + 1.1, bp.z);
        return;
      }

      // ---- mode main ----
      const L = look.current, fps = isFps(), K = keys;
      if (K['arrowleft']) L.yaw -= 1.8 * dt;
      if (K['arrowright']) L.yaw += 1.8 * dt;
      if (K['arrowup']) L.pitch = Math.min(1.2, L.pitch + 1.2 * dt);
      if (K['arrowdown']) L.pitch = Math.max(-1.2, L.pitch - 1.2 * dt);
      let jx = joy.current.x, jy = joy.current.y;
      if (!jx && !jy) { jx = (K['d'] ? 1 : 0) - (K['a'] ? 1 : 0); jy = (K['w'] ? 1 : 0) - (K['s'] ? 1 : 0); }

      if (g.riding) {
        // ---- naik motor: gas/rem pakai joystick atas-bawah, belok kiri-kanan ----
        const thr = Math.max(-1, Math.min(1, jy)), target = thr > 0 ? thr * 9.5 : thr * 3;
        g.speed += (target - g.speed) * Math.min(1, dt * (Math.abs(target) > Math.abs(g.speed) ? 1.5 : 2.6));
        g.steer += (Math.max(-1, Math.min(1, jx)) - g.steer) * Math.min(1, dt * 6);
        g.bikeYaw += g.steer * 1.5 * clamp01(Math.abs(g.speed) / 3) * (g.speed < 0 ? -1 : 1) * dt;
        const step = g.speed * dt;
        bp.x += Math.sin(g.bikeYaw) * step; bp.z += Math.cos(g.bikeYaw) * step;
        for (const p of field.palms) {
          const dx = bp.x - p.pos.x, dz = bp.z - p.pos.z, d = Math.hypot(dx, dz);
          if (d < 1.5 && d > .001) { bp.x = p.pos.x + dx / d * 1.5; bp.z = p.pos.z + dz / d * 1.5; g.speed *= .6; }
        }
        bp.x = Math.max(BX0, Math.min(BX1, bp.x)); bp.z = Math.max(BZ0, Math.min(BZ1, bp.z));
        poseBike();
        bike.wheelF.rotation.x += step / .4; bike.wheelBL.rotation.x += step / .42; bike.wheelBR.rotation.x += step / .42;
        bike.steer.rotation.y = g.steer * .4;
        L.yaw += angDiff(g.bikeYaw - L.yaw) * Math.min(1, dt * 2.2);
        g.pos.set(bp.x, 0, bp.z);
        if (fps) {
          const sy = Math.sin(g.bikeYaw), cy = Math.cos(g.bikeYaw);
          camTarget.position.set(bp.x - sy * .05, bp.y + 1.65 + Math.sin(g.t * 9) * .006 * Math.abs(g.speed) * .2, bp.z - cy * .05);
          camera.radius = .02; camera.alpha = -Math.PI / 2 - L.yaw; camera.beta = Math.PI / 2 + L.pitch;
        } else {
          camTarget.position.x += (bp.x - camTarget.position.x) * Math.min(1, dt * 8);
          camTarget.position.z += (bp.z - camTarget.position.z) * Math.min(1, dt * 8);
          camTarget.position.y = bp.y + 1.6;
          tpsCamera(camTarget.position, L.yaw, L.pitch, 8);
        }
        applyTool.current();
        return;
      }

      const sy = Math.sin(L.yaw), cy = Math.cos(L.yaw);
      const mag = Math.min(1, Math.hypot(jx, jy)), moving = mag > .12 && !g.swing;
      const mvx = sy * jy + cy * jx, mvz = cy * jy - sy * jx, ml = Math.hypot(mvx, mvz) || 1;
      if (moving) {
        const sp = 4.2 * mag;
        g.pos.x += mvx / ml * sp * dt; g.pos.z += mvz / ml * sp * dt;
        g.walk += sp * dt * 2.3;
      }
      for (const p of field.palms) {
        const dx = g.pos.x - p.pos.x, dz = g.pos.z - p.pos.z, d = Math.hypot(dx, dz);
        if (d < .9 && d > .001) { g.pos.x = p.pos.x + dx / d * .9; g.pos.z = p.pos.z + dz / d * .9; }
      }
      { const dx = g.pos.x - bp.x, dz = g.pos.z - bp.z, d = Math.hypot(dx, dz);
        if (d < 1.9 && d > .001) { g.pos.x = bp.x + dx / d * 1.9; g.pos.z = bp.z + dz / d * 1.9; } }
      g.pos.x = Math.max(BX0, Math.min(BX1, g.pos.x));
      g.pos.z = Math.max(BZ0, Math.min(BZ1, g.pos.z));
      g.y += (H(g.pos.x, g.pos.z) - g.y) * Math.min(1, dt * 15);

      if (fps) g.face = L.yaw;
      else if (moving) g.face += angDiff(Math.atan2(mvx, mvz) - g.face) * Math.min(1, dt * 12);

      // Buah dimuat ke bak motor kalau dibawa mendekat.
      if (g.carry > 0 && Math.hypot(g.pos.x - bp.x, g.pos.z - bp.z) < 3.9) {
        g.carry = 0; g.loaded++;
        bike.load.forEach((m, i) => m.setEnabled(i < g.loaded)); sync();
        setHint(g.loaded >= field.bunchTotal ? 'Semua buah sudah dimuat. Panen selesai! 🎉' : 'Buah masuk ke bak motor.');
      }

      // Crosshair menyala kalau ada target.
      if (fps) {
        const w0 = weaponRef.current;
        const hot = g.carry === 0 && (w0 === 'cucuk' ? nearestFallen(REACH.cucuk) >= 0 : !!nearestPalm(REACH[w0], canCut(w0)));
        if (hot !== g.hot) { g.hot = hot; cross.current?.classList.toggle('hot', hot); }
      }

      // ---- ayunan: jangkau → kait → tarik ke bawah → jatuh ----
      const w = g.swing ? g.swing.weapon : weaponRef.current;
      let reach = 0, pull = 0, hook = 0, raise = 0, thrust = 0, pitchAssist = 0;
      if (g.swing) {
        const s = g.swing; s.t += dt;
        const u = Math.min(1, s.t / s.dur);
        if (s.kind === 'spear') {
          raise = ss(0, .3, u) * (1 - ss(.55, .7, u)); thrust = ss(.3, .55, u) * (1 - ss(.62, .92, u));
          pitchAssist = ss(0, .3, u) * (1 - ss(.7, 1, u));
        } else {
          reach = ss(0, s.a, u) * (1 - ss(s.p, 1, u)); pull = ss(s.h, s.p, u) * (1 - ss(s.p, 1, u));
          hook = ss(s.a, s.h, u) * (1 - ss(s.h, s.h + .05, u));
          pitchAssist = ss(0, s.a, u) * (1 - ss(s.p, 1, u));
          if (s.kind === 'frond' && s.frond && !s.done) s.frond.rotation.z = s.z0 - 1.1 * ss(s.h, s.p, u);
          if (s.kind === 'bunch' && s.palm?.bunch && !s.done) s.palm.bunch.position.y = -.9 - .14 * ss(s.h, s.p, u) + Math.sin(u * 60) * .01 * hook;
        }
        if (!s.done && u >= s.p + (s.kind === 'spear' ? 0 : 0)) { s.done = true; applyHit(s); }
        if (s.t >= s.dur) g.swing = null;
      }
      const sw = Math.sin(g.walk), mv = moving ? 1 : 0;

      if (fps) {
        // Kamera di muka + goyangan jalan; saat memotong, pandangan otomatis menengadah ke mahkota.
        const head = g.y + 1.62 + Math.abs(Math.sin(g.walk)) * .045 * mv - .02 * mv + Math.sin(g.t * 1.6) * .004;
        const tp = g.swing ? g.swing.tp : 0;
        const pitch = L.pitch + (tp - L.pitch) * pitchAssist * .9;
        camTarget.position.set(g.pos.x + Math.cos(g.walk) * .02 * mv * cy, head, g.pos.z - Math.cos(g.walk) * .02 * mv * sy);
        camera.radius = .02; camera.alpha = -Math.PI / 2 - L.yaw; camera.beta = Math.PI / 2 + pitch;
        vm.root.position.set(camTarget.position.x, head, camTarget.position.z);
        vm.root.rotation.set(-pitch, L.yaw, 0);
        let rx: number, hx = .3, hy = -.34, hz = .62;
        if (w === 'cucuk') {
          rx = 2.1 - .75 * raise + .5 * thrust; hy += .12 * raise - .2 * thrust; hz += .5 * thrust; hx -= .04 * thrust;
          if (g.carry > 0) { rx = 2.0 + Math.sin(g.t * 2) * .02; hy = -.4; hz = .56; }
        } else {
          const idle = w === 'egrek' ? 1.15 : .95, up = w === 'egrek' ? .4 : .5, down = w === 'egrek' ? 1.35 : 1.3;
          rx = idle + (up - idle) * reach + (down - up) * pull;
          hy += .4 * reach - .8 * pull; hz += .12 * reach + .16 * hook - .32 * pull; hx -= .06 * pull;
        }
        vm.hand.position.set(hx + sw * .014 * mv, hy + Math.abs(Math.cos(g.walk)) * .018 * mv + Math.sin(g.t * 1.6) * .004, hz);
        vm.hand.rotation.x = rx;
        // Tangan kiri memegang galah (dodos/egrek).
        const gd = w === 'egrek' ? 1.0 : .7;
        vm.left.position.set(hx - .02, hy + Math.cos(rx) * gd, hz + Math.sin(rx) * gd);
        vm.left.lookAt(new Vector3(-.5, -.85, -.15));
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
        let armX: number, elbowX: number, tilt: number;
        if (w === 'cucuk') {
          armX = -.5 - 1.0 * raise - .5 * thrust + mv * sw * .15; elbowX = -.5 - .4 * thrust; tilt = 2.3 - .7 * raise + .6 * thrust;
        } else {
          const idleT = w === 'egrek' ? .5 : 1.1, upT = w === 'egrek' ? .22 : .75, pullT = w === 'egrek' ? .8 : .95;
          armX = -.5 - 2.1 * reach + 1.9 * pull + mv * sw * .15; elbowX = -.5 - .8 * pull;
          tilt = idleT + (upT - idleT) * reach + pullT * pull;
        }
        pl.armR.rotation.x = armX; pl.elbowR.rotation.x = elbowX;
        const rot = tilt - armX - elbowX;
        pl[w].rotation.x = rot;
        camTarget.position.x += (g.pos.x - camTarget.position.x) * Math.min(1, dt * 8);
        camTarget.position.z += (g.pos.z - camTarget.position.z) * Math.min(1, dt * 8);
        camTarget.position.y = g.y + 1.5;
        tpsCamera(camTarget.position, L.yaw, L.pitch, 6.5);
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
      <div className="hud"><b>🌴 Buah di motor {stats.loaded}/{stats.total}</b><span>Dibawa {stats.carry}/1 · Pelepah {stats.fronds}</span></div>
      <button className="exit" onClick={()=>location.reload()} aria-label="Keluar">✕</button>
      <button className="cam" onPointerDown={press(toggleCam)} aria-label="Ganti kamera">{camState==='fps'?'👁':'🎥'}</button>
      {hint && <p className="hint" role="status">{hint}</p>}
      <div className="joy" ref={joyBase} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);moveJoy(e);}} onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) moveJoy(e);}} onPointerUp={endJoy} onPointerCancel={endJoy}><div className="knob" ref={joyKnob} /></div>
      <div className="hotbar">
        {(['dodos','egrek','cucuk'] as Weapon[]).map((w,i)=><button key={w} className={'slot'+(weapon===w?' on':'')} onPointerDown={press(()=>act.current('w'+(i+1)))} aria-label={w}><small>{i+1}</small><WeaponIcon w={w} /></button>)}
      </div>
      <div className="actions">
        <button className="act sm" onPointerDown={press(()=>act.current('ride'))} aria-label="Naik atau turun motor"><TrikeIcon /></button>
        <button className="act main" onPointerDown={press(()=>act.current('cut'))} aria-label="Potong"><WeaponIcon w={weapon==='egrek'?'egrek':'dodos'} /></button>
        <button className="act" onPointerDown={press(()=>act.current('spear'))} aria-label="Cucuk buah"><FruitIcon /></button>
      </div>
    </>}
    <div className="rotate" role="alert"><i className="rotate-icon" aria-hidden="true" /><strong>Putar perangkat</strong><p>Gunakan mode landscape untuk bermain.</p><button onClick={fullscreen}>Aktifkan landscape &amp; fullscreen</button></div>
  </main>;
}