import { useEffect, useRef, useState } from 'react';
import { Engine, Scene, ArcRotateCamera, Vector3, HemisphericLight, DirectionalLight, MeshBuilder, Color3, Color4, StandardMaterial, Mesh, Animation, QuadraticEase, EasingFunction } from '@babylonjs/core';
import './menu.css';

// Seberapa jauh sawit digeser ke kanan (fraksi lebar layar), supaya pas di
// tengah ruang kosong antara judul (kiri) dan tombol menu (kanan).
const MENU_SHIFT = 0.05;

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
    scene.clearColor = new Color4(.055,.095,.075,1);
    const camera = new ArcRotateCamera('camera', -Math.PI/2.6, 1.08, 12, new Vector3(0,1,0), scene);
    camera.fov = .8;
    const light = new HemisphericLight('sky', new Vector3(0,1,0),scene);
    light.intensity = .85;
    light.groundColor = new Color3(.23,.19,.12);
    const sun = new DirectionalLight('sun',new Vector3(-1,-2,1),scene);
    sun.intensity = 1.2;
    const mat = (name: string, hex: string) => {
      const m = new StandardMaterial(name,scene);
      m.diffuseColor = Color3.FromHexString(hex); m.specularColor = new Color3(.12,.09,.06); return m;
    };
    const earth=mat('earth','#55452b'), grass=mat('grass','#58643a'), stem=mat('stem','#6e6138');
    const red=mat('red','#9d2915'), orange=mat('orange','#e26319'), gold=mat('gold','#ff9c32'), dark=mat('dark','#4d231b');
    const ground=MeshBuilder.CreateGround('soil',{width:100,height:100},scene); ground.material=earth;
    const patch=MeshBuilder.CreateDisc('grass patch',{radius:4.3,tessellation:18},scene);
    patch.rotation.x=Math.PI/2; patch.position.y=.012; patch.material=grass;
    const bunch=new Mesh('joj os sawit',scene);
    bunch.position.y=.12;
    let seed=39;
    const rand=()=>{seed=(seed*16807)%2147483647;return (seed-1)/2147483646;};
    const core=MeshBuilder.CreateSphere('bunch core',{diameter:1.65,segments:8},scene);
    core.scaling.set(1.2,.8,1); core.position.y=.85; core.material=dark; core.parent=bunch;
    for(let ring=0;ring<4;ring++){
      const count=[9,15,19,12][ring], radius=[.48,.79,.83,.48][ring];
      for(let i=0;i<count;i++){
        const a=i/count*Math.PI*2+ring*.42;
        const fruit=MeshBuilder.CreateSphere('fruit',{diameter:.39,segments:6},scene);
        fruit.parent=bunch; fruit.position.set(Math.cos(a)*radius,.36+ring*.29,Math.sin(a)*radius);
        fruit.scaling.set(.85,1.25,.85); fruit.rotation.z=(rand()-.5)*.5;
        fruit.material=[red,orange,orange,gold,dark][Math.floor(rand()*5)];
      }
    }
    const stalk=MeshBuilder.CreateCylinder('stalk',{height:.55,diameter:.24,tessellation:7},scene);
    stalk.parent=bunch; stalk.position.set(0,1.65,0); stalk.material=stem;
    // T-handle loading tool, inspired by the reference.
    const metal=mat('steel','#555b57');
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
    const initial = {alpha:camera.alpha,beta:camera.beta,radius:camera.radius};
    reset.current=()=>{
      tool.setEnabled(true);
      animateCamera(initial.alpha, initial.beta, initial.radius, 45);
    };
    play.current=()=>{
      tool.setEnabled(false);
      animateCamera(camera.alpha+.65, .8, 7, 75);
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
