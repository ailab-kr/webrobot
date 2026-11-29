// The physics lab's 3D view: the SO-101 drawn from its own URDF meshes, each link placed where the physics server
// (Genesis) says it is, plus the cube, the gripper tip's trail and target balls. Nothing here moves by itself: what is
// drawn is the simulation's state. Robot frame: cm, x forward, y left, z up (a Z-up group inside three's Y-up scene).
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const TIP = new THREE.Vector3(-0.79, -0.0218, -9.81);      // cm: the URDF's gripper_frame_joint, in gripper_link

export function createLab3D(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0f14);
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.5;
  const camera = new THREE.PerspectiveCamera(38, 1, 1, 800);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI / 2 - 0.03;
  const resetCamera = () => { camera.position.set(62, 40, 46); controls.target.set(10, 10, 0); controls.update(); dirty = true; };
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x16181c, 0.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.3);
  key.position.set(30, 70, 40); key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -50, right: 50, top: 50, bottom: -50, near: 10, far: 200 });
  scene.add(key);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(140, 64), new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.92 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const grid = new THREE.GridHelper(160, 32, 0x3b4452, 0x2b323c); grid.position.y = 0.02; scene.add(grid);

  const zup = new THREE.Group(); zup.rotation.x = -Math.PI / 2; scene.add(zup);
  const links = new Map();
  const printed = new THREE.MeshStandardMaterial({ color: 0xf1eee6, roughness: 0.6 });
  const servo = new THREE.MeshStandardMaterial({ color: 0x1b1e24, roughness: 0.45, metalness: 0.1 });
  const cubeMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xf0883e, roughness: 0.45 }));
  cubeMesh.castShadow = true; zup.add(cubeMesh);

  // the tip's trail
  const MAX = 1500, trailPos = new Float32Array(MAX * 3), trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute("position", new THREE.BufferAttribute(trailPos, 3));
  const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0x58a6ff })); trail.frustumCulled = false; zup.add(trail);
  let trailN = 0, trailOn = true; const lastTip = new THREE.Vector3(Infinity, 0, 0), tipNow = new THREE.Vector3();
  const clearTrail = () => { trailN = 0; trailGeo.setDrawRange(0, 0); lastTip.set(Infinity, 0, 0); dirty = true; };

  // target balls (lesson 10)
  let balls = [];
  const ballGeo = new THREE.SphereGeometry(1.3, 20, 14), BALL = { idle: [0x58a6ff, 0.2], next: [0xffd33d, 1], hit: [0x3fb950, 1], miss: [0xf85149, 1] };

  let dirty = true;
  controls.addEventListener("change", () => { dirty = true; });
  new ResizeObserver(() => {
    const w = container.clientWidth, h = container.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); renderer.domElement.style.width = "100%"; renderer.domElement.style.height = "100%";
    camera.aspect = w / h; camera.updateProjectionMatrix(); dirty = true;
  }).observe(container);
  (function frame() { if (dirty) { renderer.render(scene, camera); dirty = false; } requestAnimationFrame(frame); })();
  resetCamera();

  const loader = new STLLoader(), cache = new Map();
  const load = (url) => { if (!cache.has(url)) cache.set(url, loader.loadAsync(url)); return cache.get(url); };

  return {
    resetCamera, clearTrail,
    /** Build the robot from the server's hello: link -> visual meshes (URDF origins), fetched from meshBase. */
    async setRobot(hello, meshBase) {
      for (const g of links.values()) zup.remove(g);
      links.clear();
      const s = hello.cube.size; cubeMesh.scale.set(s, s, s);
      await Promise.all(Object.entries(hello.links).map(async ([name, visuals]) => {
        const g = new THREE.Group(); links.set(name, g); zup.add(g);
        for (const v of visuals) {
          const geo = await load(meshBase + v.mesh);
          const m = new THREE.Mesh(geo, /sts3215/.test(v.mesh) ? servo : printed);
          m.position.set(...v.xyz.map((x) => x * 100));
          m.rotation.set(v.rpy[0], v.rpy[1], v.rpy[2], "ZYX");     // URDF rpy: R = Rz(yaw) Ry(pitch) Rx(roll)
          m.scale.setScalar(100);                                    // the meshes are in metres, the view in cm
          m.castShadow = true; m.receiveShadow = true;
          g.add(m);
        }
      }));
      dirty = true;
    },
    /** One state message: link poses and the cube, [x, y, z (cm), qw, qx, qy, qz]. */
    update(state) {
      for (const [name, p] of Object.entries(state.links)) {
        const g = links.get(name); if (!g) continue;
        g.position.set(p[0], p[1], p[2]); g.quaternion.set(p[4], p[5], p[6], p[3]);
      }
      const c = state.cube; cubeMesh.position.set(c[0], c[1], c[2]); cubeMesh.quaternion.set(c[4], c[5], c[6], c[3]);
      const gl = links.get("gripper_link");
      if (gl) {
        tipNow.copy(TIP).applyQuaternion(gl.quaternion).add(gl.position);
        if (trailOn && tipNow.distanceTo(lastTip) > 0.15) {
          lastTip.copy(tipNow);
          if (trailN === MAX) { trailPos.copyWithin(0, 3); trailN--; }
          trailPos.set([tipNow.x, tipNow.y, tipNow.z], trailN * 3); trailN++;
          trailGeo.attributes.position.needsUpdate = true; trailGeo.setDrawRange(0, trailN);
        }
      }
      dirty = true;
    },
    setTrailMode(mode) { trailOn = mode !== "off"; },
    setTargets(points) {
      for (const b of balls) { zup.remove(b); b.material.dispose(); }
      balls = points.map(([x, y, z]) => { const b = new THREE.Mesh(ballGeo, new THREE.MeshStandardMaterial({ transparent: true })); b.position.set(x, y, z); zup.add(b); return b; });
      balls.forEach((_, k) => this.markTarget(k, "idle"));
    },
    markTarget(k, state) {
      const b = balls[k]; if (!b) return;
      const [c, o] = BALL[state] || BALL.idle; b.material.color.set(c); b.material.emissive.set(c); b.material.emissiveIntensity = 0.5; b.material.opacity = o;
      b.scale.setScalar(state === "idle" ? 0.5 : 1); dirty = true;
    },
    /** The gripper tip, cm, robot frame. */
    get tip() { return { x: tipNow.x, y: tipNow.y, z: tipNow.z }; },
    get trail() { return trailN; },
  };
}
