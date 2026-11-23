import { useEffect, useRef, useState } from "react";
import { money } from "../api.js";

const STAGE_LAYOUT = {
  "New Lead": { x: -15.5, z: -4.5, color: 0x3b82f6, hex: "#3b82f6", tint: 0xdbeafe },
  Contacted: { x: -5.5, z: -10.5, color: 0x7c3aed, hex: "#7c3aed", tint: 0xede9fe },
  Qualified: { x: 5.5, z: -10.5, color: 0x0d9488, hex: "#0d9488", tint: 0xccfbf1 },
  Proposal: { x: 15.5, z: -4.5, color: 0xd97706, hex: "#d97706", tint: 0xfef3c7 },
  Won: { x: 10.5, z: 7.5, color: 0x2f6b4f, hex: "#2f6b4f", tint: 0xdcfce7 },
  Lost: { x: -10.5, z: 7.5, color: 0x78716c, hex: "#78716c", tint: 0xe7e5e4 },
};

const DEFAULT_CAMERA_POS = [0, 21, 32];
const DEFAULT_TARGET = [0, 0.5, -1.5];

export function detectWebGLSupport() {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext("experimental-webgl");
    return Boolean(gl);
  } catch {
    return false;
  }
}

function slotOffset(index, count) {
  if (count <= 1) return [0, 0];
  if (count === 2) return [index === 0 ? -1.75 : 1.75, index === 0 ? 0.3 : -0.3];
  const ringCapacity = Math.min(count, 6);
  if (index < ringCapacity) {
    const angle = (index / ringCapacity) * Math.PI * 2 - Math.PI / 2;
    const radius = count <= 3 ? 1.85 : 2.55;
    return [Math.cos(angle) * radius, Math.sin(angle) * radius];
  }
  const outerIdx = index - ringCapacity;
  const outerCount = count - ringCapacity;
  const angle = (outerIdx / Math.max(outerCount, 1)) * Math.PI * 2;
  return [Math.cos(angle) * 3.8, Math.sin(angle) * 3.8];
}

function createStageSignTexture(stage, count, totalValue, accentHex) {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 148;
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Soft shadow + card body
  ctx.fillStyle = "rgba(44, 36, 28, 0.16)";
  roundRect(ctx, 18, 18, 476, 114, 24);
  ctx.fill();

  ctx.fillStyle = "#fffdfb";
  roundRect(ctx, 14, 10, 476, 114, 24);
  ctx.fill();

  ctx.strokeStyle = "#e6d9cc";
  ctx.lineWidth = 4;
  roundRect(ctx, 14, 10, 476, 114, 24);
  ctx.stroke();

  // Accent bar
  ctx.fillStyle = accentHex;
  roundRect(ctx, 32, 30, 14, 74, 7);
  ctx.fill();

  ctx.fillStyle = "#2c241c";
  ctx.font = "700 34px 'Source Sans 3', 'Segoe UI', sans-serif";
  ctx.textBaseline = "middle";
  ctx.fillText(stage, 64, 52);

  ctx.fillStyle = "#5c4f44";
  ctx.font = "600 24px 'Source Sans 3', 'Segoe UI', sans-serif";
  const countLabel = `${count} ${count === 1 ? "deal" : "deals"}`;
  const valLabel = money(totalValue, true);
  ctx.fillText(`${countLabel} · ${valLabel}`, 64, 92);

  return canvas;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function createSkyTexture(THREE) {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "#cfe4f7");
  grad.addColorStop(0.55, "#efe6dc");
  grad.addColorStop(1, "#f6efe6");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function buildDealModel(THREE, deal, stageColor) {
  const group = new THREE.Group();
  const baseMat = (color, opts = {}) =>
    new THREE.MeshStandardMaterial({
      color,
      roughness: opts.roughness ?? 0.65,
      metalness: opts.metalness ?? 0.08,
      ...opts,
    });

  const tagMesh = (mesh) => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.dealId = deal.id;
    return mesh;
  };

  // Scale subtly by deal value ($1k -> 0.92, $80k+ -> 1.18)
  const valueScale = Math.min(1.18, Math.max(0.9, 0.9 + Math.log10(Math.max(deal.value, 500) / 500) * 0.12));
  const modelRoot = new THREE.Group();
  modelRoot.scale.setScalar(valueScale);

  const kind = deal.kind || "house";

  if (kind === "pool") {
    // Travertine deck
    const deck = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.22, 1.65), baseMat(0xeaddcf)));
    deck.position.y = 0.11;
    modelRoot.add(deck);

    // Coping rim
    const coping = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.08, 1.24), baseMat(0xf8f3ed)));
    coping.position.set(-0.08, 0.24, 0);
    modelRoot.add(coping);

    // Shimmering pool water
    const water = tagMesh(
      new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 0.09, 1.02),
        baseMat(0x0ea5e9, { roughness: 0.12, metalness: 0.2, emissive: 0x0284c7, emissiveIntensity: 0.22 }),
      ),
    );
    water.position.set(-0.08, 0.25, 0);
    modelRoot.add(water);

    // Patio umbrella
    const pole = tagMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.95, 8), baseMat(0x57534e)));
    pole.position.set(0.84, 0.65, -0.45);
    modelRoot.add(pole);

    const canopy = tagMesh(new THREE.Mesh(new THREE.ConeGeometry(0.46, 0.26, 8), baseMat(0xc25434)));
    canopy.position.set(0.84, 1.12, -0.45);
    modelRoot.add(canopy);
  } else if (kind === "turf") {
    // Timber frame
    const frame = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.2, 1.68), baseMat(0x7c583c)));
    frame.position.y = 0.1;
    modelRoot.add(frame);

    // Lush synthetic turf
    const turf = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.14, 1.48), baseMat(0x16a34a, { roughness: 0.85 })));
    turf.position.y = 0.2;
    modelRoot.add(turf);

    // Putting green stripe / stone pavers
    for (let i = -1; i <= 1; i++) {
      const paver = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.28), baseMat(0xe7dfd5)));
      paver.position.set(-0.55 + i * 0.38, 0.28, 0.36);
      modelRoot.add(paver);
    }

    // Putting flag
    const flagPole = tagMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.92, 6), baseMat(0xfafaf9)));
    flagPole.position.set(0.56, 0.68, -0.28);
    modelRoot.add(flagPole);

    const flag = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.2, 0.03), baseMat(0xea580c)));
    flag.position.set(0.72, 1.02, -0.28);
    modelRoot.add(flag);

    // Two manicured shrubs
    for (const [sx, sz] of [[-0.65, -0.42], [0.68, 0.42]]) {
      const shrub = tagMesh(new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 8), baseMat(0x15803d, { roughness: 0.8 })));
      shrub.position.set(sx, 0.42, sz);
      modelRoot.add(shrub);
    }
  } else if (kind === "van") {
    // Asphalt pad
    const pad = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 1.45), baseMat(0x44403c)));
    pad.position.y = 0.06;
    modelRoot.add(pad);

    // Van body
    const body = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.66, 0.78), baseMat(0xfffaf5, { roughness: 0.35 })));
    body.position.set(-0.14, 0.52, 0);
    modelRoot.add(body);

    // Cab nose
    const cab = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.48, 0.76), baseMat(0xf5efe6, { roughness: 0.35 })));
    cab.position.set(0.76, 0.43, 0);
    modelRoot.add(cab);

    // Windshield
    const windshield = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.25, 0.66), baseMat(0x1e293b, { roughness: 0.15, metalness: 0.5 })));
    windshield.position.set(0.84, 0.58, 0);
    modelRoot.add(windshield);

    // Colored fleet stripe
    const stripe = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.12, 0.8), baseMat(stageColor)));
    stripe.position.set(-0.14, 0.46, 0);
    modelRoot.add(stripe);

    // Roof rack
    const rack = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, 0.56), baseMat(0x78716c, { metalness: 0.5 })));
    rack.position.set(-0.15, 0.88, 0);
    modelRoot.add(rack);

    // 4 Wheels
    for (const [wx, wz] of [[-0.55, 0.41], [0.62, 0.41], [-0.55, -0.41], [0.62, -0.41]]) {
      const wheel = tagMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.1, 12), baseMat(0x1c1917)));
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(wx, 0.24, wz);
      modelRoot.add(wheel);
    }
  } else if (kind === "office") {
    // Stone plaza
    const plaza = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.16, 1.65), baseMat(0xe5ddd4)));
    plaza.position.y = 0.08;
    modelRoot.add(plaza);

    // 2-story insurance agency storefront
    const building = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(1.42, 1.28, 1.12), baseMat(0xd6b89c)));
    building.position.set(0, 0.8, 0);
    modelRoot.add(building);

    // Roof parapet
    const parapet = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.14, 1.2), baseMat(0x4b3b30)));
    parapet.position.set(0, 1.5, 0);
    modelRoot.add(parapet);

    // Awning
    const awning = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.12, 0.34), baseMat(stageColor)));
    awning.position.set(0, 0.72, 0.66);
    modelRoot.add(awning);

    // Glowing glass windows
    const glassMat = baseMat(0xfef3c7, { emissive: 0xf59e0b, emissiveIntensity: 0.35, roughness: 0.2 });
    for (const wx of [-0.38, 0, 0.38]) {
      const win = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.05), glassMat));
      win.position.set(wx, 1.12, 0.57);
      modelRoot.add(win);
    }
    const door = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.44, 0.05), baseMat(0x0f766e, { emissive: 0x14b8a6, emissiveIntensity: 0.2 })));
    door.position.set(0, 0.38, 0.57);
    modelRoot.add(door);
  } else {
    // Residential house
    const lawn = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.15, 1.65), baseMat(0x84cc16, { roughness: 0.85 })));
    lawn.position.y = 0.075;
    modelRoot.add(lawn);

    const body = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.82, 1.08), baseMat(0xfbf6ef)));
    body.position.set(0, 0.56, 0);
    modelRoot.add(body);

    const roof = tagMesh(new THREE.Mesh(new THREE.ConeGeometry(1.12, 0.62, 4), baseMat(0x9a3f24)));
    roof.rotation.y = Math.PI / 4;
    roof.position.set(0, 1.28, 0);
    modelRoot.add(roof);

    const door = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.44, 0.05), baseMat(0x573d2c)));
    door.position.set(0, 0.37, 0.55);
    modelRoot.add(door);

    const winMat = baseMat(0xfef08a, { emissive: 0xfbbf24, emissiveIntensity: 0.3 });
    for (const wx of [-0.38, 0.38]) {
      const win = tagMesh(new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.05), winMat));
      win.position.set(wx, 0.62, 0.55);
      modelRoot.add(win);
    }
  }

  // High urgency marker flag on pad corner
  if (deal.urgency === "high") {
    const pinStick = tagMesh(new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.55, 6), baseMat(0x2c241c)));
    pinStick.position.set(-0.92, 0.42, 0.68);
    modelRoot.add(pinStick);

    const pinHead = tagMesh(
      new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 10, 8),
        baseMat(0xe11d48, { emissive: 0xe11d48, emissiveIntensity: 0.45 }),
      ),
    );
    pinHead.position.set(-0.92, 0.72, 0.68);
    modelRoot.add(pinHead);
  }

  group.add(modelRoot);

  // Invisible forgiving tap/click collider cylinder
  const hitMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(1.25, 1.25, 2.2, 12),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
  );
  hitMesh.position.y = 1.05;
  hitMesh.userData.dealId = deal.id;
  group.add(hitMesh);

  // Follow-up due glow ring + beacon
  let dueRing = null;
  let dueBeacon = null;
  if (deal.followUpDue) {
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf97316,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    dueRing = new THREE.Mesh(new THREE.RingGeometry(1.18, 1.46, 32), ringMat);
    dueRing.rotation.x = -Math.PI / 2;
    dueRing.position.y = 0.05;
    dueRing.userData.dealId = deal.id;
    group.add(dueRing);

    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xfb923c,
      emissive: 0xf97316,
      emissiveIntensity: 1.15,
      roughness: 0.2,
    });
    dueBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), beaconMat);
    dueBeacon.position.set(0, 2.15, 0);
    dueBeacon.userData.dealId = deal.id;
    group.add(dueBeacon);
  }

  // Won deal trophy + celebration ring
  let wonTrophy = null;
  if (deal.stage === "Won") {
    const trophyMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xd97706,
      emissiveIntensity: 0.45,
      metalness: 0.75,
      roughness: 0.18,
    });
    wonTrophy = new THREE.Mesh(new THREE.OctahedronGeometry(0.27, 0), trophyMat);
    wonTrophy.position.set(0, 2.15, 0);
    wonTrophy.userData.dealId = deal.id;
    group.add(wonTrophy);

    const goldRing = new THREE.Mesh(
      new THREE.RingGeometry(1.12, 1.28, 32),
      new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
    );
    goldRing.rotation.x = -Math.PI / 2;
    goldRing.position.y = 0.04;
    group.add(goldRing);
  }

  // Selection ring (shown when selected or hovered)
  const selectRing = new THREE.Mesh(
    new THREE.RingGeometry(1.48, 1.68, 36),
    new THREE.MeshBasicMaterial({ color: 0x9a3f24, transparent: true, opacity: 0.92, side: THREE.DoubleSide }),
  );
  selectRing.rotation.x = -Math.PI / 2;
  selectRing.position.y = 0.06;
  selectRing.visible = false;
  group.add(selectRing);

  return {
    group,
    modelRoot,
    dueRing,
    dueBeacon,
    wonTrophy,
    selectRing,
    isWon: deal.stage === "Won",
    isDue: Boolean(deal.followUpDue),
  };
}

export default function SceneCanvas({
  deals,
  stages,
  selectedId,
  focusStage,
  resetNonce,
  dueOnly,
  onSelectDeal,
  onHoverDeal,
  onWebGLUnavailable,
}) {
  const hostRef = useRef(null);
  const mountRef = useRef(null);
  const [status, setStatus] = useState("loading");
  const handlersRef = useRef({ onSelectDeal, onHoverDeal, onWebGLUnavailable });
  handlersRef.current = { onSelectDeal, onHoverDeal, onWebGLUnavailable };

  const sceneApiRef = useRef(null);
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;
  const latestPropsRef = useRef({ deals, stages, dueOnly });
  latestPropsRef.current = { deals, stages, dueOnly };

  useEffect(() => {
    const container = hostRef.current;
    const mount = mountRef.current;
    if (!container || !mount) return undefined;

    if (!detectWebGLSupport()) {
      setStatus("unavailable");
      handlersRef.current.onWebGLUnavailable?.("WebGL is unavailable in this browser.");
      return undefined;
    }

    let disposed = false;
    let rafId = 0;
    let renderer;
    let controls;
    let scene;
    let camera;
    const disposables = [];
    const dealEntries = new Map();
    let hoveredId = null;
    let cleanupListeners = null;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reducedMotion = motionQuery.matches;
    const onMotionChange = (e) => {
      reducedMotion = e.matches;
    };
    motionQuery.addEventListener?.("change", onMotionChange);

    Promise.all([
      import("three"),
      import("three/examples/jsm/controls/OrbitControls.js"),
    ])
      .then(([THREE, { OrbitControls }]) => {
        if (disposed || !hostRef.current) return;

        const width = Math.max(container.clientWidth, 320);
        const height = Math.max(container.clientHeight, 320);

        try {
          renderer = new THREE.WebGLRenderer({
            antialias: true,
            powerPreference: "high-performance",
          });
        } catch (err) {
          setStatus("unavailable");
          handlersRef.current.onWebGLUnavailable?.(err?.message || "Could not create 3D renderer.");
          return;
        }

        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.domElement.style.display = "block";
        renderer.domElement.style.width = "100%";
        renderer.domElement.style.height = "100%";
        renderer.domElement.setAttribute("aria-label", "Interactive 3D pipeline town");
        mount.replaceChildren(renderer.domElement);

        scene = new THREE.Scene();
        const skyTex = createSkyTexture(THREE);
        disposables.push(skyTex);
        scene.background = skyTex;
        scene.fog = new THREE.FogExp2(0xf3ebe1, 0.0075);

        camera = new THREE.PerspectiveCamera(44, width / height, 0.5, 160);
        camera.position.set(...DEFAULT_CAMERA_POS);

        controls = new OrbitControls(camera, renderer.domElement);
        controls.target.set(...DEFAULT_TARGET);
        controls.enableDamping = true;
        controls.dampingFactor = 0.07;
        controls.maxPolarAngle = Math.PI * 0.46;
        controls.minPolarAngle = Math.PI * 0.12;
        controls.minDistance = 8;
        controls.maxDistance = 58;
        controls.touches = {
          ONE: THREE.TOUCH.ROTATE,
          TWO: THREE.TOUCH.DOLLY_PAN,
        };
        controls.update();

        // Camera tween state
        const tween = {
          active: false,
          goalPos: new THREE.Vector3(...DEFAULT_CAMERA_POS),
          goalTarget: new THREE.Vector3(...DEFAULT_TARGET),
        };
        controls.addEventListener("start", () => {
          tween.active = false;
        });

        // Lighting
        const hemi = new THREE.HemisphereLight(0xfffbeb, 0xc7b299, 1.05);
        scene.add(hemi);

        const sun = new THREE.DirectionalLight(0xfff7ed, 1.45);
        sun.position.set(22, 32, 18);
        sun.castShadow = true;
        sun.shadow.mapSize.set(1024, 1024);
        sun.shadow.camera.near = 4;
        sun.shadow.camera.far = 90;
        sun.shadow.camera.left = -28;
        sun.shadow.camera.right = 28;
        sun.shadow.camera.top = 24;
        sun.shadow.camera.bottom = -24;
        sun.shadow.bias = -0.0005;
        scene.add(sun);

        const fill = new THREE.DirectionalLight(0xdbeafe, 0.45);
        fill.position.set(-18, 14, -16);
        scene.add(fill);

        // Ground island platform
        const island = new THREE.Mesh(
          new THREE.CylinderGeometry(24.5, 25.5, 1.4, 48),
          new THREE.MeshStandardMaterial({ color: 0xe6dccd, roughness: 0.9 }),
        );
        island.position.y = -0.75;
        island.receiveShadow = true;
        scene.add(island);

        const meadow = new THREE.Mesh(
          new THREE.CylinderGeometry(23.6, 23.6, 0.12, 48),
          new THREE.MeshStandardMaterial({ color: 0xd9e4cf, roughness: 0.92 }),
        );
        meadow.position.y = -0.04;
        meadow.receiveShadow = true;
        scene.add(meadow);

        // Central Provefirst AI Dispatch Hub
        const hubGroup = new THREE.Group();
        const hubBase = new THREE.Mesh(
          new THREE.CylinderGeometry(2.4, 2.7, 0.4, 8),
          new THREE.MeshStandardMaterial({ color: 0xd6c7b6, roughness: 0.8 }),
        );
        hubBase.position.y = 0.2;
        hubBase.receiveShadow = true;
        hubBase.castShadow = true;
        hubGroup.add(hubBase);

        const hubTower = new THREE.Mesh(
          new THREE.CylinderGeometry(0.95, 1.25, 2.3, 8),
          new THREE.MeshStandardMaterial({ color: 0x3a2e26, roughness: 0.55 }),
        );
        hubTower.position.y = 1.5;
        hubTower.castShadow = true;
        hubGroup.add(hubTower);

        const hubRoof = new THREE.Mesh(
          new THREE.ConeGeometry(1.5, 0.9, 8),
          new THREE.MeshStandardMaterial({ color: 0x9a3f24, roughness: 0.5 }),
        );
        hubRoof.position.y = 3.05;
        hubRoof.castShadow = true;
        hubGroup.add(hubRoof);

        const hubOrb = new THREE.Mesh(
          new THREE.OctahedronGeometry(0.32, 0),
          new THREE.MeshStandardMaterial({
            color: 0xfbbf24,
            emissive: 0xf59e0b,
            emissiveIntensity: 0.8,
            roughness: 0.2,
          }),
        );
        hubOrb.position.y = 3.95;
        hubGroup.add(hubOrb);
        scene.add(hubGroup);

        // Connecting pathways from central hub to stage districts
        const roadMat = new THREE.MeshStandardMaterial({ color: 0xcfc1b0, roughness: 0.88 });
        for (const cfg of Object.values(STAGE_LAYOUT)) {
          const dist = Math.hypot(cfg.x, cfg.z);
          const road = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.05, dist), roadMat);
          road.position.set(cfg.x / 2, 0.03, cfg.z / 2);
          road.rotation.y = Math.atan2(cfg.x, cfg.z);
          road.receiveShadow = true;
          scene.add(road);
        }

        // Decorative perimeter trees
        const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4f3a, roughness: 0.9 });
        const leafMat = new THREE.MeshStandardMaterial({ color: 0x4d7c4f, roughness: 0.82 });
        const treeCoords = [
          [-20.5, -10.5], [-19.5, 3], [-16.5, 14], [0, -16.8],
          [19.5, -10.5], [20.5, 2.5], [16.5, 14], [0, 15.2],
        ];
        for (const [tx, tz] of treeCoords) {
          const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 0.9, 6), trunkMat);
          trunk.position.set(tx, 0.45, tz);
          trunk.castShadow = true;
          scene.add(trunk);
          const crown = new THREE.Mesh(new THREE.ConeGeometry(0.75, 1.8, 7), leafMat);
          crown.position.set(tx, 1.6, tz);
          crown.castShadow = true;
          scene.add(crown);
        }

        // Dynamic stage & deal layers
        const stageLayer = new THREE.Group();
        const dealLayer = new THREE.Group();
        scene.add(stageLayer);
        scene.add(dealLayer);

        function rebuildEntities(nextDeals, nextStages, isDueOnly) {
          stageLayer.clear();
          dealLayer.clear();
          dealEntries.clear();

          const stageSummaryMap = new Map((nextStages || []).map((s) => [s.stage, s]));

          // Stage district pads + signs
          for (const [stageName, cfg] of Object.entries(STAGE_LAYOUT)) {
            const info = stageSummaryMap.get(stageName) || { count: 0, value: 0 };
            const pad = new THREE.Mesh(
              new THREE.CylinderGeometry(4.45, 4.75, 0.24, 24),
              new THREE.MeshStandardMaterial({ color: cfg.tint, roughness: 0.78 }),
            );
            pad.position.set(cfg.x, 0.12, cfg.z);
            pad.receiveShadow = true;
            stageLayer.add(pad);

            const trim = new THREE.Mesh(
              new THREE.TorusGeometry(4.48, 0.09, 8, 40),
              new THREE.MeshStandardMaterial({ color: cfg.color, roughness: 0.45 }),
            );
            trim.rotation.x = Math.PI / 2;
            trim.position.set(cfg.x, 0.24, cfg.z);
            stageLayer.add(trim);

            const texCanvas = createStageSignTexture(stageName, info.count, info.value, cfg.hex);
            const tex = new THREE.CanvasTexture(texCanvas);
            tex.colorSpace = THREE.SRGBColorSpace;
            disposables.push(tex);
            const sprite = new THREE.Sprite(
              new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }),
            );
            sprite.position.set(cfg.x, cfg.z > 0 ? 2.8 : 3.55, cfg.z > 0 ? cfg.z + 2.9 : cfg.z - 2.3);
            sprite.scale.set(5.6, 1.62, 1);
            stageLayer.add(sprite);
          }

          // Group visible deals per stage
          const visibleDeals = isDueOnly
            ? (nextDeals || []).filter((d) => d.followUpDue)
            : nextDeals || [];

          const grouped = new Map();
          for (const deal of visibleDeals) {
            const arr = grouped.get(deal.stage) || [];
            arr.push(deal);
            grouped.set(deal.stage, arr);
          }

          for (const [stageName, list] of grouped.entries()) {
            const cfg = STAGE_LAYOUT[stageName] || STAGE_LAYOUT["New Lead"];
            list.forEach((deal, idx) => {
              const [ox, oz] = slotOffset(idx, list.length);
              const built = buildDealModel(THREE, deal, cfg.color);
              const wx = cfg.x + ox;
              const wz = cfg.z + oz;
              built.group.position.set(wx, 0.24, wz);
              // Face toward town center gently
              built.group.rotation.y = Math.atan2(-wx, -wz) * 0.25;
              dealLayer.add(built.group);
              dealEntries.set(deal.id, {
                ...built,
                deal,
                baseY: 0.24,
                worldPos: new THREE.Vector3(wx, 0.8, wz),
                phaseOffset: idx * 1.15,
              });
            });
          }
        }

        function focusCamera(targetVec, offsetVec) {
          if (reducedMotion) {
            controls.target.copy(targetVec);
            camera.position.copy(targetVec).add(offsetVec);
            controls.update();
            tween.active = false;
          } else {
            tween.goalTarget.copy(targetVec);
            tween.goalPos.copy(targetVec).add(offsetVec);
            tween.active = true;
          }
        }

        sceneApiRef.current = {
          rebuildEntities,
          setSelected: (id) => {
            for (const [entryId, entry] of dealEntries.entries()) {
              entry.selectRing.visible = entryId === id || entryId === hoveredId;
            }
            if (id && dealEntries.has(id)) {
              const entry = dealEntries.get(id);
              focusCamera(entry.worldPos, new THREE.Vector3(0, 7.5, 10.5));
            }
          },
          focusStage: (stageName) => {
            if (!stageName || !STAGE_LAYOUT[stageName]) return;
            const cfg = STAGE_LAYOUT[stageName];
            focusCamera(new THREE.Vector3(cfg.x, 0.6, cfg.z), new THREE.Vector3(0, 10.5, 13.5));
          },
          resetView: () => {
            tween.goalTarget.set(...DEFAULT_TARGET);
            tween.goalPos.set(...DEFAULT_CAMERA_POS);
            if (reducedMotion) {
              controls.target.copy(tween.goalTarget);
              camera.position.copy(tween.goalPos);
              controls.update();
              tween.active = false;
            } else {
              tween.active = true;
            }
          },
        };

        // Initial build
        const cur = latestPropsRef.current;
        rebuildEntities(cur.deals, cur.stages, cur.dueOnly);
        if (selectedIdRef.current) sceneApiRef.current.setSelected(selectedIdRef.current);
        setStatus("ready");

        // Raycasting for click / tap & hover
        const raycaster = new THREE.Raycaster();
        const pointer = new THREE.Vector2();
        let downPos = null;

        function hitTest(clientX, clientY) {
          const rect = renderer.domElement.getBoundingClientRect();
          pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
          pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
          raycaster.setFromCamera(pointer, camera);
          const hits = raycaster.intersectObjects(dealLayer.children, true);
          for (const hit of hits) {
            if (hit.object?.userData?.dealId) return hit.object.userData.dealId;
          }
          return null;
        }

        const onPointerDown = (e) => {
          downPos = { x: e.clientX, y: e.clientY };
        };

        const onPointerUp = (e) => {
          if (!downPos) return;
          const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
          downPos = null;
          if (dist > 8) return; // User orbited/panned
          const hitId = hitTest(e.clientX, e.clientY);
          handlersRef.current.onSelectDeal?.(hitId || null);
        };

        const onPointerMove = (e) => {
          if (e.pointerType === "touch") return;
          const hitId = hitTest(e.clientX, e.clientY);
          if (hitId !== hoveredId) {
            hoveredId = hitId;
            renderer.domElement.style.cursor = hitId ? "pointer" : "grab";
            const hoveredEntry = hitId ? dealEntries.get(hitId) : null;
            handlersRef.current.onHoverDeal?.(hoveredEntry ? hoveredEntry.deal : null);
            for (const [entryId, entry] of dealEntries.entries()) {
              entry.selectRing.visible = entryId === selectedIdRef.current || entryId === hoveredId;
            }
          }
        };

        renderer.domElement.addEventListener("pointerdown", onPointerDown);
        renderer.domElement.addEventListener("pointerup", onPointerUp);
        renderer.domElement.addEventListener("pointermove", onPointerMove);

        // Resize handling
        const handleResize = () => {
          if (!container || !renderer || !camera) return;
          const w = Math.max(container.clientWidth, 320);
          const h = Math.max(container.clientHeight, 320);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
        };
        const resizeObserver = new ResizeObserver(handleResize);
        resizeObserver.observe(container);

        // Render loop
        const startTime = performance.now();
        const animate = () => {
          if (disposed) return;
          rafId = requestAnimationFrame(animate);
          const elapsed = (performance.now() - startTime) * 0.001;

          if (!reducedMotion) {
            hubOrb.rotation.y = elapsed * 0.7;
            hubOrb.position.y = 3.95 + Math.sin(elapsed * 1.8) * 0.1;

            for (const entry of dealEntries.values()) {
              if (entry.isDue && entry.dueRing && entry.dueBeacon) {
                const pulse = 0.5 + 0.5 * Math.sin(elapsed * 3.4 + entry.phaseOffset);
                entry.dueRing.material.opacity = 0.45 + pulse * 0.5;
                const s = 0.96 + pulse * 0.12;
                entry.dueRing.scale.set(s, s, 1);
                entry.dueBeacon.position.y = 2.1 + Math.sin(elapsed * 3 + entry.phaseOffset) * 0.16;
                entry.dueBeacon.rotation.y = elapsed * 1.6;
              }
              if (entry.isWon && entry.wonTrophy) {
                entry.modelRoot.position.y = Math.sin(elapsed * 2.1 + entry.phaseOffset) * 0.08 + 0.08;
                entry.wonTrophy.rotation.y = elapsed * 1.3;
                entry.wonTrophy.position.y = 2.15 + Math.sin(elapsed * 2.1 + entry.phaseOffset) * 0.12;
              }
            }
          } else {
            for (const entry of dealEntries.values()) {
              entry.modelRoot.position.y = 0;
              if (entry.dueRing) {
                entry.dueRing.material.opacity = 0.9;
                entry.dueRing.scale.set(1, 1, 1);
              }
              if (entry.dueBeacon) entry.dueBeacon.position.y = 2.15;
              if (entry.wonTrophy) entry.wonTrophy.position.y = 2.15;
            }
          }

          if (tween.active) {
            camera.position.lerp(tween.goalPos, 0.09);
            controls.target.lerp(tween.goalTarget, 0.09);
            if (
              camera.position.distanceTo(tween.goalPos) < 0.08 &&
              controls.target.distanceTo(tween.goalTarget) < 0.08
            ) {
              camera.position.copy(tween.goalPos);
              controls.target.copy(tween.goalTarget);
              tween.active = false;
            }
          }

          controls.update();
          renderer.render(scene, camera);
        };
        animate();

        cleanupListeners = () => {
          resizeObserver.disconnect();
          renderer.domElement.removeEventListener("pointerdown", onPointerDown);
          renderer.domElement.removeEventListener("pointerup", onPointerUp);
          renderer.domElement.removeEventListener("pointermove", onPointerMove);
        };
      })
      .catch((err) => {
        if (!disposed) {
          setStatus("unavailable");
          handlersRef.current.onWebGLUnavailable?.(err?.message || "Failed to load 3D engine.");
        }
      });

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      cleanupListeners?.();
      motionQuery.removeEventListener?.("change", onMotionChange);
      sceneApiRef.current = null;
      for (const item of disposables) {
        item?.dispose?.();
      }
      controls?.dispose?.();
      renderer?.dispose?.();
    };
  }, []);

  // Sync data / filter updates without recreating the WebGL context
  useEffect(() => {
    sceneApiRef.current?.rebuildEntities?.(deals, stages, dueOnly);
  }, [deals, stages, dueOnly]);

  useEffect(() => {
    sceneApiRef.current?.setSelected?.(selectedId);
  }, [selectedId]);

  useEffect(() => {
    if (focusStage) sceneApiRef.current?.focusStage?.(focusStage);
  }, [focusStage]);

  useEffect(() => {
    if (resetNonce > 0) sceneApiRef.current?.resetView?.();
  }, [resetNonce]);

  return (
    <div className="world3d-canvas-host" ref={hostRef} data-status={status}>
      <div className="world3d-canvas-mount" ref={mountRef} />
      {status === "loading" && (
        <div className="world3d-loading">
          <span>Preparing 3D service town…</span>
        </div>
      )}
    </div>
  );
}
