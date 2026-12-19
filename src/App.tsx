import { useEffect, useRef } from 'react';
import { Engine, Scene, ArcRotateCamera, Vector3, HemisphericLight, MeshBuilder, Color3, Color4, StandardMaterial } from '@babylonjs/core';
export default function App() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!canvas.current) return;
    const engine = new Engine(canvas.current, true);
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0.08, 0.13, 0.16, 1);
    const camera = new ArcRotateCamera('camera', -Math.PI / 4, Math.PI / 3, 18, Vector3.Zero(), scene);
    camera.attachControl(canvas.current, true);
    camera.lowerRadiusLimit = 8;
    camera.upperRadiusLimit = 30;
    new HemisphericLight('light', new Vector3(0, 1, 0), scene);
    const ground = MeshBuilder.CreateGround('ground', { width: 12, height: 12 }, scene);
    const material = new StandardMaterial('groundMaterial', scene);
    material.diffuseColor = new Color3(0.28, 0.52, 0.32);
    ground.material = material;
    const player = MeshBuilder.CreateBox('player', { size: 1 }, scene);
    player.position.y = 0.5;
    engine.runRenderLoop(() => scene.render());
    const resize = () => engine.resize();
    window.addEventListener('resize', resize);
    return () => { window.removeEventListener('resize', resize); scene.dispose(); engine.dispose(); };
  }, []);
  return <main><canvas ref={canvas} aria-label="Babylon.js 3D scene" /><aside>Sawit Repee · Scene demo</aside></main>;
}
