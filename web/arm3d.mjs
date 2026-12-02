// The SO-101 in 3D (three.js): printed links, STS3215 servo bodies, a gripper with a moving jaw, a table with a
// cube and a target pad for the pick-and-place lesson, and a trail of the gripper tip.
//
// The geometry is the one guest/lessons/so101.py computes with (ik/fk), so what a lesson asks for is where the
// tip is drawn. Angles: 0 degrees = servo step 2048. Robot coordinates (cm): x forward, y left, z up; three.js
// is Y-up, so a robot point (x, y, z) is drawn at (x, z, -y).
//
// It renders only when something changed (a joint, the camera, the cube), so it leaves the CPU to the emulated
// Linux the rest of the time.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export const GEOM = { H: 11.66, S: 3.04, L1: 11.6, L2: 13.5, L3: 15.94 };  // so101.py: H, S, L1, L2, L3 (the URDF's)
export const CUBE_AT = [14.1, 14.1], PLACE_AT = [14.1, -14.1];             // 06_pick_and_place.py: CUBE, PLACE
const CUBE = 2.4;                                                          // cube edge, cm
const ROLL_AT = 6.1, JAW_FROM = 3.5;                                       // along the gripper, from the wrist axis (URDF: roll 6.1 cm)
const JAW_LEN = GEOM.L3 - ROLL_AT - JAW_FROM;                              // jaws end at the tip
const CONTACT_DEG = 29;                                                    // jaw opening that touches the cube
const rad = (d) => (d * Math.PI) / 180;
const robot = (x, y, z) => new THREE.Vector3(x, z, -y);

/**
 * opts.showcase: for the landing page. A transparent background (the page shows through), no table props (cube,
 * pad, grid, axes), no zoom or pan (the page scrolls), and the camera in front of the arm.
 */
export function createArm3D(container, opts = {}) {
  const show = !!opts.showcase;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: show, powerPreference: show ? "high-performance" : "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  if (!show) {
    scene.background = new THREE.Color(0x0b0f14);
    scene.fog = new THREE.Fog(0x0b0f14, 120, 260);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  const camera = new THREE.PerspectiveCamera(38, 1, 1, 600);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI / 2 - 0.04;
  controls.minDistance = 22; controls.maxDistance = 170;
  // from the robot's front-right, so it faces the viewer and what it draws on the plane in front of it is readable
  const resetCamera = () => {
    if (show) {   // opts.zoom < 1 moves the camera closer (a small panel)
      const k = opts.zoom || 1;
      controls.target.set(6, 17, 0);
      camera.position.set(6 + 72 * k, 17 + 23 * k, 66 * k);
    }
    else { camera.position.set(66, 34, 34); controls.target.set(8, 12, 0); }
    controls.update(); dirty = true;
  };
  if (show) {
    Object.assign(controls, { enableZoom: false, enablePan: false, enableDamping: true, rotateSpeed: 0.5 });
    controls.minPolarAngle = 0.9; controls.maxPolarAngle = 1.45; controls.minAzimuthAngle = -0.2; controls.maxAzimuthAngle = 1.6;
  }

  // light: a key light with soft shadows, a cool rim, and the room environment for reflections
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x16181c, 0.55));
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(28, 62, 30);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 10, far: 160 });
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 5;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x7aa7ff, 0.8);
  rim.position.set(-40, 25, -35);
  scene.add(rim);

  // materials
  const printed = new THREE.MeshStandardMaterial({ color: 0xf1eee6, roughness: 0.62 });
  const printedDark = new THREE.MeshStandardMaterial({ color: 0x2c3038, roughness: 0.7 });
  const servoMat = new THREE.MeshStandardMaterial({ color: 0x17191d, roughness: 0.42, metalness: 0.1 });
  const hornMat = new THREE.MeshStandardMaterial({ color: 0xc6cad1, roughness: 0.28, metalness: 0.92 });
  const padMat = new THREE.MeshStandardMaterial({ color: 0x1f6feb, roughness: 0.5, emissive: 0x0b2a5c, emissiveIntensity: 0.6 });
  const tipMat = new THREE.MeshStandardMaterial({ color: 0x58a6ff, emissive: 0x58a6ff, emissiveIntensity: 1.2 });

  const box = (w, h, d, mat, r = 0.35) => {
    const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(r, w / 2, h / 2, d / 2) - 0.001), mat);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  };
  const cyl = (r, h, mat, seg = 32) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  };
  const at = (obj, x, y, z) => { obj.position.set(x, y, z); return obj; };
  // an STS3215 (about 4.5 x 3.5 x 2.5 cm) with its output horn on +Z (pitch joints) or +Y (pan, roll)
  function servo(hornAxis = "z") {
    const g = new THREE.Group();
    const body = box(4.5, 3.5, 2.5, servoMat, 0.25);
    const horn = cyl(1.05, 0.35, hornMat);
    const screw = cyl(0.25, 0.4, servoMat, 12);
    if (hornAxis === "z") { horn.rotation.x = Math.PI / 2; horn.position.z = 1.42; screw.rotation.x = Math.PI / 2; screw.position.z = 1.55; }
    else { body.rotation.z = Math.PI / 2; horn.position.y = 2.42; screw.position.y = 2.55; }
    g.add(body, horn, screw);
    return g;
  }
  // a printed link of length len along +Y with a dark lightening slot
  function link(len, w = 2.9, d = 3.0) {
    const g = new THREE.Group();
    g.add(at(box(w, len, d, printed, 0.7), 0, len / 2, 0));
    if (len > 6) {
      g.add(at(box(w * 0.42, len - 5.2, d + 0.06, printedDark, 0.35), 0, len / 2, 0));
    }
    return g;
  }

  // ---- table, reach ring, cube and target pad ----
  const table = new THREE.Mesh(new THREE.CircleGeometry(130, 64), new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.92 }));
  table.rotation.x = -Math.PI / 2; table.receiveShadow = true;
  scene.add(table);
  const grid = new THREE.GridHelper(160, 32, 0x3b4452, 0x2b323c);
  grid.position.y = 0.02; grid.material.transparent = true; grid.material.opacity = 0.55;
  scene.add(grid);
  const reach = GEOM.L1 + GEOM.L2 + GEOM.L3;
  const ring = new THREE.Mesh(new THREE.RingGeometry(reach - 0.25, reach + 0.25, 128),
    new THREE.MeshBasicMaterial({ color: 0x58a6ff, transparent: true, opacity: 0.18 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.04;
  scene.add(ring);
  // axes: x forward (red), y left (green)
  for (const [dir, color] of [[robot(1, 0, 0), 0xf85149], [robot(0, 1, 0), 0x3fb950]]) {
    scene.add(new THREE.ArrowHelper(dir, robot(0, 0, 0.05), 9, color, 1.4, 0.9));
  }
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 0.15, 48), padMat);
  pad.position.copy(robot(...PLACE_AT, 0.08)); pad.receiveShadow = true;
  scene.add(pad);
  const cube = box(CUBE, CUBE, CUBE, new THREE.MeshStandardMaterial({ color: 0xf0883e, roughness: 0.45 }), 0.25);
  scene.add(cube);
  if (show) {
    for (const o of [table, grid, pad, cube]) o.visible = false;
    const catcher = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.ShadowMaterial({ opacity: 0.38 }));
    catcher.rotation.x = -Math.PI / 2; catcher.receiveShadow = true;
    scene.add(catcher);
  }
  if (show) scene.children.filter((o) => o.type === "ArrowHelper").forEach((o) => { o.visible = false; });
  const cubeState = { held: false, falling: 0, onTarget: false };
  function resetScene() {
    scene.attach(cube);
    cube.position.copy(robot(...CUBE_AT, CUBE / 2)); cube.rotation.set(0, 0, 0);
    Object.assign(cubeState, { held: false, falling: 0, onTarget: false });
    padMat.color.set(0x1f6feb); padMat.emissive.set(0x0b2a5c);
    dirty = true;
  }

  // ---- the arm ----
  const { H, S, L1, L2 } = GEOM;
  const base = new THREE.Group();
  base.add(at(box(12, 1.2, 10, printed, 0.5), 1, 0.6, 0));                // base plate
  base.add(at(box(7.2, 5.2, 6.4, printed, 0.8), 0, 3.6, 0));              // housing of the pan servo
  base.add(at(box(3, 0.6, 10.4, printedDark, 0.25), 5.4, 0.9, 0));        // clamp tab
  scene.add(base);

  const pan = new THREE.Group(); scene.add(pan);
  pan.add(at(cyl(3.7, 1.0, hornMat, 48), 0, 6.7, 0));                     // turntable
  pan.add(at(box(5.2 + S, H - 7.4, 4.6, printed, 0.6), S / 2 - 0.6, 7.2 + (H - 7.4) / 2, 0));   // shoulder bracket
  pan.add(at(servo("z"), S - 0.9, H, 0));

  const shoulder = at(new THREE.Group(), S, H, 0); pan.add(shoulder);           // the shoulder axis is S in front of the pan axis
  shoulder.add(link(L1));
  shoulder.add(at(servo("z"), 0, L1, -0.1));

  const elbow = at(new THREE.Group(), 0, L1, 0); shoulder.add(elbow);
  elbow.add(link(L2, 2.6, 2.7));
  elbow.add(at(servo("z"), 0, L2, 0.1));

  const wrist = at(new THREE.Group(), 0, L2, 0); elbow.add(wrist);
  wrist.add(at(box(2.6, ROLL_AT - 0.6, 2.8, printed, 0.5), 0, (ROLL_AT - 0.6) / 2, 0));
  const rollServo = servo("y"); rollServo.position.set(0, ROLL_AT - 2.6, 0); rollServo.scale.setScalar(0.8);
  wrist.add(rollServo);

  const roll = at(new THREE.Group(), 0, ROLL_AT, 0); wrist.add(roll);
  roll.add(at(box(4.6, JAW_FROM, 2.8, printed, 0.5), 0.3, JAW_FROM / 2, 0));        // palm
  roll.add(at(box(2.2, 3.3, 2.4, servoMat, 0.25), 3.3, 1.5, 0));                   // gripper servo
  roll.add(at(box(0.7, JAW_LEN, 2.2, printed, 0.3), -0.7, JAW_FROM + JAW_LEN / 2, 0));   // fixed jaw
  const jaw = at(new THREE.Group(), 0.7, JAW_FROM, 0); roll.add(jaw);
  jaw.add(at(box(0.7, JAW_LEN, 2.2, printed, 0.3), 0, JAW_LEN / 2, 0));                 // moving jaw
  const tip = at(new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 12), tipMat), 0, GEOM.L3 - ROLL_AT, 0);
  roll.add(tip);
  const grasp = at(new THREE.Object3D(), 0, GEOM.L3 - ROLL_AT - 1.0, 0); roll.add(grasp);

  // ---- the tip's trail ----
  const MAX_TRAIL = 1800;
  const trailPos = new Float32Array(MAX_TRAIL * 3), trailCol = new Float32Array(MAX_TRAIL * 3);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute("position", new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute("color", new THREE.BufferAttribute(trailCol, 3));
  const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 }));
  trail.frustumCulled = false;
  scene.add(trail);
  let trailN = 0, trailMode = "fade", hue0 = 0;
  const lastTip = new THREE.Vector3(Infinity, 0, 0);
  const cOld = new THREE.Color(0x2f6fd0), cNew = new THREE.Color(0xa5f3ff), cTmp = new THREE.Color();
  function addTrail(p) {
    if (trailMode === "off") { lastTip.set(Infinity, 0, 0); return; }
    if (p.distanceTo(lastTip) < 0.15) return;
    lastTip.copy(p);
    if (trailN === MAX_TRAIL) { trailPos.copyWithin(0, 3); trailCol.copyWithin(0, 3); trailN--; hue0++; }
    trailPos.set([p.x, p.y, p.z], trailN * 3);
    trailN++;
    if (trailMode === "rainbow") {          // each point keeps its own colour: the hue walks along the path
      cTmp.setHSL(((hue0 + trailN) * 0.006) % 1, 0.95, 0.6);
      trailCol.set([cTmp.r, cTmp.g, cTmp.b], (trailN - 1) * 3);
    } else for (let k = 0; k < trailN; k++) {
      cTmp.copy(cOld).lerp(cNew, Math.pow(k / Math.max(1, trailN - 1), 2.2));
      trailCol.set([cTmp.r, cTmp.g, cTmp.b], k * 3);
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.color.needsUpdate = true;
    trailGeo.setDrawRange(0, trailN);
  }
  function clearTrail() { trailN = 0; hue0 = 0; lastTip.set(Infinity, 0, 0); trailGeo.setDrawRange(0, 0); dirty = true; }

  // ---- a point cloud of voxels (lesson 10: where the tip can reach), coloured blue -> yellow by a 0..255 level ----
  let cloud = null;
  const cLow = new THREE.Color(0x1f4fff), cMid = new THREE.Color(0xff3d7f), cHigh = new THREE.Color(0xffe14d);
  function clearCloud() {
    if (!cloud) return;
    scene.remove(cloud); cloud.geometry.dispose(); cloud.material.dispose(); cloud = null; dirty = true;
  }
  /** voxels: bytes ix, iy, iz, level per voxel; a voxel's centre is origin + (i + 0.5) * vox, robot coordinates. */
  function setCloud({ vox, origin, voxels }) {
    clearCloud();
    const n = Math.floor(voxels.length / 4), pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) {
      const [ix, iy, iz, level] = voxels.subarray(k * 4, k * 4 + 4), s = level / 255;
      const p = robot(origin[0] + (ix + 0.5) * vox, origin[1] + (iy + 0.5) * vox, origin[2] + (iz + 0.5) * vox);
      pos.set([p.x, p.y, p.z], k * 3);
      if (s < 0.5) cTmp.copy(cLow).lerp(cMid, s * 2); else cTmp.copy(cMid).lerp(cHigh, s * 2 - 1);
      col.set([cTmp.r, cTmp.g, cTmp.b], k * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    cloud = new THREE.Points(geo, new THREE.PointsMaterial({ size: vox * 0.6, vertexColors: true }));
    scene.add(cloud);
    dirty = true;
  }

  // ---- target balls (lesson 10: touch them): idle (dim), next (yellow, pulsing), hit (green), miss (red) ----
  const BALL = { idle: [0x58a6ff, 0.16], next: [0xffd33d, 1], hit: [0x3fb950, 1], miss: [0xf85149, 1] };
  let balls = [];
  function setTargets(points) {
    for (const b of balls) { scene.remove(b); b.material.dispose(); }
    balls = points.map(([x, y, z]) => {
      const b = new THREE.Mesh(ballGeo, new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.3 }));
      b.position.copy(robot(x, y, z));
      scene.add(b);
      return b;
    });
    balls.forEach((_, k) => markTarget(k, "idle"));
    dirty = true;
  }
  const ballGeo = new THREE.SphereGeometry(1.3, 24, 16);
  function markTarget(k, state) {
    const b = balls[k], [color, opacity] = BALL[state] || BALL.idle;
    if (!b) return;
    b.userData.state = state;
    b.material.color.set(color); b.material.emissive.set(color); b.material.emissiveIntensity = state === "idle" ? 0.15 : 0.6;
    b.material.opacity = opacity;
    b.scale.setScalar(state === "idle" ? 0.5 : 1);
    dirty = true;
  }

  // ---- pose: target (from the bus) and shown (eased toward it) ----
  const target = [0, 0, 0, 0, 0, 0], shown = [0, 0, 0, 0, 0, 0];
  function apply(q) {
    pan.rotation.y = rad(q[0]);
    shoulder.rotation.z = -rad(q[1]);
    elbow.rotation.z = -rad(90 + q[2]);
    wrist.rotation.z = -rad(q[3]);
    roll.rotation.y = rad(q[4]);
    const opening = Math.max(0, Math.min(80, q[5]));
    jaw.rotation.z = -rad(cubeState.held ? Math.max(opening, CONTACT_DEG) : opening);
  }

  // the cube: picked up when the jaws close on it, dropped (and it falls) when they open
  const v = new THREE.Vector3(), cubeWorld = new THREE.Vector3();
  let lastOpening = 0;
  function updateCube(dt) {
    const opening = shown[5], before = lastOpening;
    lastOpening = opening;
    grasp.getWorldPosition(v);
    cube.getWorldPosition(cubeWorld);
    // closing onto the cube: the opening is in the window now, or went through it since the last frame (a slow
    // computer, or a fast program, can skip it in one frame)
    const closing = opening < CONTACT_DEG + 3 && (opening > CONTACT_DEG - 12 || before >= CONTACT_DEG + 3);
    if (!cubeState.held && !cubeState.falling && closing && v.distanceTo(cubeWorld) < 3.0) {   // the open jaws' gap reaches ~2 cm past the tip
      grasp.attach(cube); cubeState.held = true; return true;
    }
    if (cubeState.held && opening > CONTACT_DEG + 5) {
      scene.attach(cube); cubeState.held = false; cubeState.falling = 0.001; return true;
    }
    if (cubeState.falling) {
      cubeState.falling += dt;
      const floor = CUBE / 2;
      cube.position.y = Math.max(floor, cube.position.y - 9.8 * 100 * cubeState.falling * dt);   // cm/s^2
      cube.rotation.x *= 0.8; cube.rotation.z *= 0.8;
      if (cube.position.y <= floor + 1e-3) {
        cube.position.y = floor; cube.rotation.set(0, cube.rotation.y, 0); cubeState.falling = 0;
        cubeState.onTarget = Math.hypot(cube.position.x - pad.position.x, cube.position.z - pad.position.z) < 2.8;
        padMat.color.set(cubeState.onTarget ? 0x2ea043 : 0x1f6feb);
        padMat.emissive.set(cubeState.onTarget ? 0x0f3d1a : 0x0b2a5c);
      }
      return true;
    }
    return false;
  }

  // ---- loop ----
  let dirty = true, last = performance.now();
  controls.addEventListener("change", () => { dirty = true; });
  new ResizeObserver(() => {
    const w = container.clientWidth, h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = "100%"; renderer.domElement.style.height = "100%";
    camera.aspect = w / h; camera.updateProjectionMatrix();
    dirty = true;
  }).observe(container);

  const tipWorld = new THREE.Vector3(), ray = new THREE.Raycaster();
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    let moved = false;
    const k = 1 - Math.exp(-dt * 25);
    for (let i = 0; i < 6; i++) {
      const d = target[i] - shown[i];
      if (Math.abs(d) > 0.01) { shown[i] += d * k; moved = true; } else if (d) { shown[i] = target[i]; moved = true; }
    }
    if (moved) apply(shown);
    if (moved || cubeState.falling) {
      scene.updateMatrixWorld();
      if (updateCube(dt)) apply(shown);
      tip.getWorldPosition(tipWorld);
      addTrail(tipWorld);
      dirty = true;
    }
    for (const b of balls) {
      if (b.userData.state === "next") { b.scale.setScalar(1 + 0.25 * Math.sin(now / 120)); dirty = true; }
    }
    if (show && controls.update()) dirty = true;           // damping keeps easing after a drag
    if (dirty) { renderer.render(scene, camera); dirty = false; }
    requestAnimationFrame(frame);
  }

  resetCamera();
  resetScene();
  apply(shown);
  requestAnimationFrame(frame);

  return {
    /** The six joint angles in degrees (shoulder_pan .. gripper). */
    setJoints(deg) { for (let i = 0; i < 6; i++) target[i] = deg[i]; },
    clearTrail, resetScene, resetCamera, setCloud, clearCloud,
    /** Target balls at [[x, y, z], ...] cm (robot coordinates); [] removes them. markTarget(k, "idle|next|hit|miss"). */
    setTargets, markTarget,
    /** Where the pointer (normalised device coordinates, -1..1) meets the upright plane x = planeX cm: robot (x, y, z). */
    pointOnPlane(ndcX, ndcY, planeX) {
      ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(1, 0, 0), -planeX), new THREE.Vector3());
      return p ? { x: p.x, y: -p.z, z: p.y } : null;
    },
    /** Where the pointer meets the level plane at height z cm (the table: 0): robot (x, y, z). */
    pointOnFloor(ndcX, ndcY, z = 0) {
      ray.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);
      const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -z), new THREE.Vector3());
      return p ? { x: p.x, y: -p.z, z } : null;
    },
    /**
     * Camera presets (scene x = robot x, scene y = up, scene z = -robot y): "work" (closer, the table in front),
     * "top" (from above, robot forward = screen up, like the printed mat), "front" (facing the robot), "side" (its right).
     */
    setView(name) {
      const V = { work: [[54, 42, 40], [12, 7, 0]], top: [[13.95, 92, 0], [14, 0, 0]], front: [[80, 18, 0], [10, 12, 0]], side: [[14, 20, 78], [12, 10, 0]] }[name];
      if (!V) return resetCamera();
      camera.position.set(...V[0]); controls.target.set(...V[1]); controls.update(); dirty = true;
    },
    renderer,
    /** The view as a PNG data URL (drawn now: the canvas keeps no copy of the last frame). */
    snapshot() { renderer.render(scene, camera); return renderer.domElement.toDataURL("image/png"); },
    /** "fade" (blue, older points darker), "rainbow" (each new point its own hue), or "off" (no new points). */
    setTrailMode(mode) { trailMode = ["rainbow", "off"].includes(mode) ? mode : "fade"; },
    /** The gripper tip in robot coordinates (cm), and the cube: for the page and the tests. */
    get state() {
      return {
        tip: { x: tipWorld.x, y: -tipWorld.z, z: tipWorld.y }, trail: trailN, cloud: cloud ? cloud.geometry.attributes.position.count : 0,
        targets: balls.map((b) => b.userData.state),
        cube: { x: cube.getWorldPosition(v).x, y: -v.z, z: v.y, held: cubeState.held, onTarget: cubeState.onTarget },
      };
    },
  };
}
