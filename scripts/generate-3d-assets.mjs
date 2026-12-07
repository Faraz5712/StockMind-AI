import fs from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

// Minimal Node FileReader polyfill for Three.js GLTFExporter binary mode
globalThis.FileReader = class FileReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = buf;
      if (this.onloadend) this.onloadend();
    });
  }
  readAsDataURL(blob) {
    blob.arrayBuffer().then((buf) => {
      this.result =
        "data:" +
        (blob.type || "application/octet-stream") +
        ";base64," +
        Buffer.from(buf).toString("base64");
      if (this.onloadend) this.onloadend();
    });
  }
};

const exporter = new GLTFExporter();

function mat(color, emissive = 0x000000, emissiveIntensity = 0.6, metalness = 0.72, roughness = 0.25, opacity = 1) {
  return new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity,
    metalness,
    roughness,
    transparent: opacity < 1,
    opacity,
  });
}

function addSpinClip(root, targetNames, duration = 6) {
  const tracks = [];
  targetNames.forEach((name, idx) => {
    const dir = idx % 2 === 0 ? 1 : -1;
    const q1 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI * 0.66 * dir, 0));
    const q2 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI * 1.33 * dir, 0));
    const q3 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI * 2 * dir, 0));
    tracks.push(
      new THREE.QuaternionKeyframeTrack(
        `${name}.quaternion`,
        [0, duration * 0.33, duration * 0.66, duration],
        [0, 0, 0, 1, q1.x, q1.y, q1.z, q1.w, q2.x, q2.y, q2.z, q2.w, q3.x, q3.y, q3.z, q3.w]
      )
    );
  });
  return new THREE.AnimationClip("IdleOrbit", duration, tracks);
}

async function exportGlb(outPath, buildFn) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  root.name = "Root";
  scene.add(root);

  const clips = buildFn(root) || [];
  const arrayBuffer = await new Promise((resolve, reject) => {
    exporter.parse(
      scene,
      (res) => resolve(res),
      (err) => reject(err),
      { binary: true, animations: clips }
    );
  });
  fs.writeFileSync(outPath, Buffer.from(arrayBuffer));
  console.log(`Generated ${outPath} (${Buffer.from(arrayBuffer).byteLength} bytes)`);
}

// 1. ai-intelligence-core.glb
function buildAiCore(root) {
  const core = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.85, 2),
    mat(0x22d3ee, 0x3b82f6, 0.85, 0.85, 0.15)
  );
  core.name = "Core_Inner";
  root.add(core);

  const cage = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1.12, 1),
    mat(0x8b5cf6, 0x8b5cf6, 0.5, 0.9, 0.2, 0.45)
  );
  cage.material.wireframe = true;
  cage.name = "Core_Cage";
  root.add(cage);

  const ring1 = new THREE.Mesh(
    new THREE.TorusGeometry(1.48, 0.032, 16, 72),
    mat(0x22d3ee, 0x22d3ee, 0.9, 0.8, 0.2)
  );
  ring1.name = "Ring_Outer";
  ring1.rotation.x = Math.PI * 0.32;
  root.add(ring1);

  const ring2 = new THREE.Mesh(
    new THREE.TorusGeometry(1.75, 0.025, 16, 72),
    mat(0xa855f7, 0x8b5cf6, 0.8, 0.8, 0.2)
  );
  ring2.name = "Ring_Gimbal";
  ring2.rotation.y = Math.PI * 0.28;
  root.add(ring2);

  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const node = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      mat(0x38bdf8, 0x22d3ee, 1.1)
    );
    node.name = `Node_${i}`;
    node.position.set(Math.cos(a) * 1.48, 0, Math.sin(a) * 1.48);
    ring1.add(node);
  }
  return [addSpinClip(root, ["Core_Inner", "Core_Cage", "Ring_Outer", "Ring_Gimbal"], 8)];
}

// 2. performance-analytics.glb
function buildPerformanceAnalytics(root) {
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(1.55, 1.65, 0.14, 32),
    mat(0x131b31, 0x1e293b, 0.2, 0.8, 0.35)
  );
  base.position.y = -0.75;
  base.name = "Analytics_Base";
  root.add(base);

  const colors = [0x3b82f6, 0x8b5cf6, 0x22d3ee, 0x34d399];
  for (let i = 0; i < 4; i++) {
    const bar = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 1.0, 0.32),
      mat(colors[i], colors[i], 0.65, 0.75, 0.2)
    );
    bar.name = `Bar_${i}`;
    bar.position.set(-0.78 + i * 0.52, -0.2, 0);
    root.add(bar);
  }

  const curvePts = [
    new THREE.Vector3(-1.1, -0.35, 0.45),
    new THREE.Vector3(-0.35, 0.15, 0.45),
    new THREE.Vector3(0.35, 0.45, 0.45),
    new THREE.Vector3(1.1, 0.85, 0.45),
  ];
  const curve = new THREE.CatmullRomCurve3(curvePts);
  const tube = new THREE.Mesh(
    new THREE.TubeGeometry(curve, 32, 0.035, 10, false),
    mat(0x22d3ee, 0x22d3ee, 1.1)
  );
  tube.name = "Trend_Curve";
  root.add(tube);

  return [addSpinClip(root, ["Root"], 12)];
}

// 3. asset-distribution.glb (3 individually modeled beveled torus segments)
function buildAssetDistribution(root) {
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.45, 0.22, 24),
    mat(0x1e293b, 0x3b82f6, 0.4)
  );
  hub.rotation.x = Math.PI / 2;
  hub.name = "Donut_Hub";
  root.add(hub);

  const segColors = [0x34d399, 0x3b82f6, 0xfbbf24];
  const arc = (Math.PI * 2) / 3 - 0.18;
  for (let i = 0; i < 3; i++) {
    const seg = new THREE.Mesh(
      new THREE.TorusGeometry(1.12, 0.24, 18, 36, arc),
      mat(segColors[i], segColors[i], 0.55, 0.7, 0.25)
    );
    seg.name = `Segment_${i}`;
    seg.rotation.z = i * ((Math.PI * 2) / 3);
    root.add(seg);
  }
  return [addSpinClip(root, ["Root"], 10)];
}

// 4. quick-launch-hub.glb
function buildQuickLaunchHub(root) {
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1.25, 0.05, 14, 48),
    mat(0x22d3ee, 0x22d3ee, 0.8)
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = -0.5;
  ring.name = "Hub_Ring";
  root.add(ring);

  const bladeColors = [0x3b82f6, 0x8b5cf6, 0x22d3ee, 0xa855f7];
  for (let i = 0; i < 4; i++) {
    const ang = (i * Math.PI) / 2 + Math.PI / 4;
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.95, 0.09),
      mat(bladeColors[i], bladeColors[i], 0.6, 0.75, 0.2, 0.92)
    );
    blade.name = `Command_${i}`;
    blade.position.set(Math.cos(ang) * 0.85, 0.05, Math.sin(ang) * 0.85);
    blade.lookAt(0, 0.05, 0);
    root.add(blade);
  }
  const beacon = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.32, 0),
    mat(0x22d3ee, 0x8b5cf6, 1.0)
  );
  beacon.name = "Hub_Beacon";
  root.add(beacon);
  return [addSpinClip(root, ["Root", "Hub_Beacon"], 9)];
}

// 5. activity-timeline.glb
function buildActivityTimeline(root) {
  const spine = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.04, 2.5, 16),
    mat(0x3b82f6, 0x22d3ee, 0.8)
  );
  spine.rotation.z = Math.PI / 2;
  spine.name = "Timeline_Spine";
  root.add(spine);

  for (let i = 0; i < 5; i++) {
    const x = -1.0 + i * 0.5;
    const node = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.18, 0),
      mat(i % 2 === 0 ? 0x22d3ee : 0x8b5cf6, i % 2 === 0 ? 0x22d3ee : 0x8b5cf6, 0.75)
    );
    node.name = `Node_${i}`;
    node.position.set(x, (i % 2 === 0 ? 1 : -1) * 0.24, 0);
    root.add(node);

    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.015, 0.24, 8),
      mat(0x94a3b8, 0x3b82f6, 0.4)
    );
    stem.position.set(x, (i % 2 === 0 ? 1 : -1) * 0.12, 0);
    root.add(stem);
  }
  return [addSpinClip(root, ["Node_0", "Node_1", "Node_2", "Node_3", "Node_4"], 6)];
}

// 6. ai-insights.glb (Neural network cluster)
function buildAiInsights(root) {
  const coords = [
    [0, 0, 0],
    [-0.95, 0.55, 0.2],
    [0.95, 0.5, -0.2],
    [-0.75, -0.65, -0.35],
    [0.8, -0.6, 0.35],
    [0, 0.95, 0],
  ];
  coords.forEach(([x, y, z], i) => {
    const n = new THREE.Mesh(
      new THREE.IcosahedronGeometry(i === 0 ? 0.34 : 0.18, 1),
      mat(i === 0 ? 0x8b5cf6 : 0x22d3ee, i === 0 ? 0x8b5cf6 : 0x22d3ee, 0.85)
    );
    n.name = `Neuron_${i}`;
    n.position.set(x, y, z);
    root.add(n);

    if (i > 0) {
      const curve = new THREE.LineCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(x, y, z));
      const link = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 8, 0.02, 6, false),
        mat(0x38bdf8, 0x3b82f6, 0.65)
      );
      root.add(link);
    }
  });
  return [addSpinClip(root, ["Root"], 10)];
}

// 7. publishing-calendar.glb
function buildPublishingCalendar(root) {
  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, 1.5, 0.14),
    mat(0x141c33, 0x1e293b, 0.25, 0.75, 0.3)
  );
  slab.name = "Calendar_Slab";
  root.add(slab);

  const header = new THREE.Mesh(
    new THREE.BoxGeometry(2.1, 0.28, 0.18),
    mat(0x8b5cf6, 0x8b5cf6, 0.7)
  );
  header.position.y = 0.62;
  root.add(header);

  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      const isHighlight = (r === 1 && c === 2) || (r === 0 && c === 3);
      const cell = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.24, isHighlight ? 0.24 : 0.12),
        mat(
          isHighlight ? 0x22d3ee : 0x334155,
          isHighlight ? 0x22d3ee : 0x000000,
          isHighlight ? 0.9 : 0
        )
      );
      cell.name = `Day_${r}_${c}`;
      cell.position.set(-0.66 + c * 0.44, 0.18 - r * 0.38, 0.09);
      root.add(cell);
    }
  }
  return [addSpinClip(root, ["Root"], 11)];
}

// 8. asset-gallery.glb (3 curved holographic image frame slots)
function buildAssetGallery(root) {
  for (let i = 0; i < 3; i++) {
    const grp = new THREE.Group();
    grp.name = `GalleryFrame_${i}`;
    const ang = (i - 1) * 0.55;
    grp.position.set(Math.sin(ang) * 1.45, (i === 1 ? 0.1 : -0.05), Math.cos(ang) * 0.45 - 0.3);
    grp.rotation.y = -ang * 0.75;

    const border = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 1.15, 0.06),
      mat(0x1e293b, 0x8b5cf6, 0.35, 0.85, 0.2)
    );
    grp.add(border);

    const canvasPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.84, 1.02),
      mat(0xffffff, 0x22d3ee, 0.2, 0.1, 0.4)
    );
    canvasPlane.name = `FrameScreen_${i}`;
    canvasPlane.position.z = 0.036;
    grp.add(canvasPlane);

    root.add(grp);
  }
  return [addSpinClip(root, ["Root"], 14)];
}

// 9. marketplace-portals.glb (6 distinct dimensional portal rings)
function buildMarketplacePortals(root) {
  const portalColors = [0xef4444, 0xf97316, 0x3b82f6, 0x10b981, 0x8b5cf6, 0x22d3ee];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI * 2) / 6;
    const portal = new THREE.Mesh(
      new THREE.TorusGeometry(0.32, 0.06, 14, 32),
      mat(portalColors[i], portalColors[i], 0.8)
    );
    portal.name = `Portal_${i}`;
    portal.position.set(Math.cos(a) * 1.15, Math.sin(a) * 0.75, 0);
    portal.lookAt(0, 0, 2);
    root.add(portal);
  }
  return [addSpinClip(root, ["Root"], 10)];
}

// 10. upload-activity.glb
function buildUploadActivity(root) {
  for (let i = 0; i < 3; i++) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.55 + i * 0.35, 0.03, 12, 48),
      mat(i === 0 ? 0x22d3ee : 0x8b5cf6, i === 0 ? 0x22d3ee : 0x8b5cf6, 0.85)
    );
    ring.name = `IntakeRing_${i}`;
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.5 + i * 0.35;
    root.add(ring);
  }
  const pod = new THREE.Mesh(
    new THREE.ConeGeometry(0.32, 0.7, 6),
    mat(0x34d399, 0x22d3ee, 0.85)
  );
  pod.name = "Upload_Pod";
  pod.position.y = 0.35;
  root.add(pod);
  return [addSpinClip(root, ["Root", "Upload_Pod"], 7)];
}

// Module-specific 3D assets
function buildVectorGeometry(root) {
  const knot = new THREE.Mesh(
    new THREE.TorusKnotGeometry(0.75, 0.18, 96, 16, 2, 3),
    mat(0x22d3ee, 0x8b5cf6, 0.75, 0.85, 0.15)
  );
  knot.name = "Vector_Knot";
  root.add(knot);
  return [addSpinClip(root, ["Vector_Knot"], 9)];
}

function buildDuplicateRadar(root) {
  const dish = new THREE.Mesh(
    new THREE.TorusGeometry(1.15, 0.035, 16, 64),
    mat(0x22d3ee, 0x22d3ee, 0.9)
  );
  dish.rotation.x = Math.PI / 2;
  root.add(dish);
  const sweep = new THREE.Mesh(
    new THREE.ConeGeometry(0.85, 1.2, 4, 1, true),
    mat(0x8b5cf6, 0x8b5cf6, 0.7, 0.6, 0.3, 0.38)
  );
  sweep.name = "Radar_Sweep";
  sweep.rotation.z = Math.PI / 2;
  root.add(sweep);
  return [addSpinClip(root, ["Radar_Sweep"], 4)];
}

function buildTrendGlobe(root) {
  const globe = new THREE.Mesh(
    new THREE.SphereGeometry(0.95, 24, 18),
    mat(0x3b82f6, 0x22d3ee, 0.65, 0.8, 0.2, 0.85)
  );
  globe.material.wireframe = true;
  globe.name = "Trend_Globe";
  root.add(globe);
  const orbit = new THREE.Mesh(
    new THREE.TorusGeometry(1.28, 0.025, 12, 64),
    mat(0xa855f7, 0xa855f7, 0.9)
  );
  orbit.rotation.x = Math.PI * 0.4;
  orbit.name = "Trend_Orbit";
  root.add(orbit);
  return [addSpinClip(root, ["Trend_Globe", "Trend_Orbit"], 9)];
}

function buildScannerRig(root) {
  const frame = new THREE.Mesh(
    new THREE.TorusGeometry(1.05, 0.05, 12, 4),
    mat(0x22d3ee, 0x3b82f6, 0.8)
  );
  frame.rotation.z = Math.PI / 4;
  frame.name = "Scanner_Frame";
  root.add(frame);
  const lens = new THREE.Mesh(
    new THREE.CylinderGeometry(0.45, 0.55, 0.3, 24),
    mat(0x8b5cf6, 0x8b5cf6, 0.75)
  );
  lens.rotation.x = Math.PI / 2;
  lens.name = "Scanner_Lens";
  root.add(lens);
  return [addSpinClip(root, ["Scanner_Frame", "Scanner_Lens"], 8)];
}

function buildFinancialVault(root) {
  for (let i = 0; i < 3; i++) {
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(0.75 - i * 0.12, 0.75 - i * 0.12, 0.16, 28),
      mat(0x34d399, 0x10b981, 0.65, 0.9, 0.15)
    );
    disc.name = `Vault_${i}`;
    disc.position.y = -0.35 + i * 0.35;
    root.add(disc);
  }
  return [addSpinClip(root, ["Root"], 10)];
}

function buildMetadataStudio(root) {
  for (let i = 0; i < 3; i++) {
    const layer = new THREE.Mesh(
      new THREE.BoxGeometry(1.5 - i * 0.25, 0.14, 1.1 - i * 0.18),
      mat(i === 1 ? 0x22d3ee : 0x8b5cf6, i === 1 ? 0x22d3ee : 0x3b82f6, 0.65, 0.85, 0.2, 0.85)
    );
    layer.name = `MetaLayer_${i}`;
    layer.position.y = -0.35 + i * 0.35;
    root.add(layer);
  }
  const core = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.32, 0),
    mat(0x38bdf8, 0x22d3ee, 1.0)
  );
  core.position.y = 0.7;
  core.name = "Meta_Spark";
  root.add(core);
  return [addSpinClip(root, ["Root", "Meta_Spark"], 8)];
}

function buildKeywordNetwork(root) {
  const pts = [
    [0, 0, 0],
    [-0.95, 0.45, 0.3],
    [0.95, 0.4, -0.25],
    [0, -0.85, 0.35],
    [-0.55, -0.45, -0.65],
    [0.6, 0.75, 0.45],
  ];
  pts.forEach(([x, y, z], i) => {
    const s = new THREE.Mesh(
      new THREE.SphereGeometry(i === 0 ? 0.28 : 0.15, 16, 16),
      mat(i % 2 === 0 ? 0x22d3ee : 0x8b5cf6, i % 2 === 0 ? 0x22d3ee : 0x8b5cf6, 0.85)
    );
    s.position.set(x, y, z);
    s.name = `KwNode_${i}`;
    root.add(s);
    if (i > 0) {
      const curve = new THREE.LineCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(x, y, z));
      root.add(
        new THREE.Mesh(
          new THREE.TubeGeometry(curve, 6, 0.018, 6, false),
          mat(0x3b82f6, 0x3b82f6, 0.5)
        )
      );
    }
  });
  return [addSpinClip(root, ["Root"], 11)];
}

function buildIdeaCore(root) {
  const prism = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.72, 0),
    mat(0xfbbf24, 0xf59e0b, 0.85, 0.85, 0.15)
  );
  prism.name = "Idea_Prism";
  root.add(prism);
  const halo = new THREE.Mesh(
    new THREE.TorusGeometry(1.18, 0.03, 14, 64),
    mat(0x8b5cf6, 0xa855f7, 0.9)
  );
  halo.rotation.x = Math.PI * 0.35;
  halo.name = "Idea_Halo";
  root.add(halo);
  return [addSpinClip(root, ["Idea_Prism", "Idea_Halo"], 7)];
}

function buildExportPod(root) {
  const cube = new THREE.Mesh(
    new THREE.BoxGeometry(0.95, 0.95, 0.95),
    mat(0x3b82f6, 0x22d3ee, 0.5, 0.85, 0.2, 0.88)
  );
  cube.name = "Export_Cube";
  root.add(cube);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(1.22, 0.035, 12, 48),
    mat(0x34d399, 0x22d3ee, 0.9)
  );
  ring.rotation.x = Math.PI / 2;
  ring.name = "Export_Ring";
  root.add(ring);
  return [addSpinClip(root, ["Export_Cube", "Export_Ring"], 8)];
}

// 11. control-room.glb — Architectural 3D AI Command Center Shell
function buildControlRoom(root) {
  const floorY = -1.6;

  // Main stepped command deck floor
  const deckOuter = new THREE.Mesh(
    new THREE.CylinderGeometry(13.2, 13.8, 0.26, 48),
    mat(0x070b16, 0x0b1224, 0.25, 0.85, 0.32)
  );
  deckOuter.position.y = floorY - 0.13;
  deckOuter.name = "Room_Deck_Outer";
  root.add(deckOuter);

  const deckInner = new THREE.Mesh(
    new THREE.CylinderGeometry(7.8, 8.2, 0.14, 48),
    mat(0x0b1122, 0x111a33, 0.3, 0.88, 0.24)
  );
  deckInner.position.y = floorY + 0.04;
  deckInner.name = "Room_Deck_Inner";
  root.add(deckInner);

  // Central AI Core projector pedestal
  const corePedestal = new THREE.Mesh(
    new THREE.CylinderGeometry(1.75, 2.25, 0.34, 32),
    mat(0x111936, 0x3b82f6, 0.45, 0.9, 0.18)
  );
  corePedestal.position.y = floorY + 0.22;
  corePedestal.name = "Core_Pedestal";
  root.add(corePedestal);

  // Concentric neon floor rings
  const ringRadii = [
    { r: 2.0, tube: 0.035, color: 0x22d3ee, name: "Floor_Ring_Core" },
    { r: 5.8, tube: 0.024, color: 0x6366f1, name: "Floor_Ring_Mid" },
    { r: 9.8, tube: 0.03, color: 0x8b5cf6, name: "Floor_Ring_Outer" },
  ];
  ringRadii.forEach((cfg) => {
    const rMesh = new THREE.Mesh(
      new THREE.TorusGeometry(cfg.r, cfg.tube, 12, 84),
      mat(cfg.color, cfg.color, 1.0, 0.6, 0.2)
    );
    rMesh.rotation.x = Math.PI / 2;
    rMesh.position.y = floorY + 0.11;
    rMesh.name = cfg.name;
    root.add(rMesh);
  });

  // 8 Radial floor energy conduits
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    const beam = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.025, 7.6),
      mat(0x22d3ee, i % 2 === 0 ? 0x22d3ee : 0x8b5cf6, 0.85, 0.5, 0.3)
    );
    beam.position.set(Math.sin(ang) * 6.0, floorY + 0.1, Math.cos(ang) * 6.0);
    beam.rotation.y = ang;
    beam.name = `Floor_Conduit_${i}`;
    root.add(beam);
  }

  // 8 Angled architectural buttress pillars around outer perimeter
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const px = Math.sin(ang) * 11.4;
    const pz = Math.cos(ang) * 11.4;

    const pillarGroup = new THREE.Group();
    pillarGroup.position.set(px, floorY, pz);
    pillarGroup.rotation.y = ang;
    pillarGroup.name = `Pillar_Group_${i}`;

    const col = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 7.4, 0.92),
      mat(0x0d1428, 0x1e1b4b, 0.25, 0.88, 0.28)
    );
    col.position.set(0, 3.65, -0.35);
    col.rotation.x = 0.1;
    pillarGroup.add(col);

    const lightStrip = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 6.4, 0.08),
      mat(i % 2 === 0 ? 0x22d3ee : 0xa855f7, i % 2 === 0 ? 0x22d3ee : 0x8b5cf6, 1.25)
    );
    lightStrip.position.set(0, 3.55, 0.12);
    lightStrip.rotation.x = 0.1;
    pillarGroup.add(lightStrip);

    root.add(pillarGroup);
  }

  // Rear curved command wall monoliths (occupy back hemisphere z < 0 so front camera view stays open)
  const backAngles = [-2.55, -2.18, -1.57, -0.96, -0.59];
  backAngles.forEach((theta, idx) => {
    const wx = Math.cos(theta) * 10.6;
    const wz = Math.sin(theta) * 10.6;
    const wall = new THREE.Group();
    wall.position.set(wx, floorY + 2.35, wz);
    wall.lookAt(0, floorY + 2.35, 0);
    wall.name = `Wall_Panel_${idx}`;

    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(3.1, 4.3, 0.18),
      mat(0x090f22, 0x1e293b, 0.3, 0.82, 0.22, 0.9)
    );
    wall.add(slab);

    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 0.07, 0.24),
      mat(0x38bdf8, 0x38bdf8, 1.1)
    );
    trim.position.y = 2.15;
    wall.add(trim);

    const baseTrim = new THREE.Mesh(
      new THREE.BoxGeometry(3.2, 0.07, 0.24),
      mat(0x8b5cf6, 0x8b5cf6, 1.0)
    );
    baseTrim.position.y = -2.15;
    wall.add(baseTrim);

    root.add(wall);
  });

  // Overhead canopy halo rings
  const haloOuter = new THREE.Mesh(
    new THREE.TorusGeometry(6.8, 0.08, 14, 72),
    mat(0x3b82f6, 0x6366f1, 1.0, 0.85, 0.2)
  );
  haloOuter.rotation.x = Math.PI / 2;
  haloOuter.position.y = 4.65;
  haloOuter.name = "Ceiling_Halo_Outer";
  root.add(haloOuter);

  const haloInner = new THREE.Mesh(
    new THREE.TorusGeometry(4.2, 0.05, 12, 64),
    mat(0x22d3ee, 0x22d3ee, 1.15, 0.85, 0.2)
  );
  haloInner.rotation.x = Math.PI / 2;
  haloInner.position.y = 4.95;
  haloInner.name = "Ceiling_Halo_Inner";
  root.add(haloInner);

  // Station holographic emitter plinths matching workspace station coordinates
  const stationPlinths = [
    [-4.9, -2.5],
    [4.9, -2.5],
    [0, -5.6],
    [5.8, 1.4],
    [-5.8, 1.4],
    [3.2, -5.0],
    [-3.2, -5.0],
    [0, 3.6],
  ];
  stationPlinths.forEach(([sx, sz], idx) => {
    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.75, 0.96, 0.16, 24),
      mat(0x0f172a, 0x4f46e5, 0.45, 0.88, 0.2)
    );
    plinth.position.set(sx, floorY + 0.14, sz);
    plinth.name = `Station_Plinth_${idx}`;
    root.add(plinth);

    const plinthRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.84, 0.022, 10, 36),
      mat(idx % 2 === 0 ? 0x22d3ee : 0xa855f7, idx % 2 === 0 ? 0x22d3ee : 0xa855f7, 1.0)
    );
    plinthRing.rotation.x = Math.PI / 2;
    plinthRing.position.set(sx, floorY + 0.22, sz);
    plinthRing.name = `Station_Plinth_Ring_${idx}`;
    root.add(plinthRing);
  });

  return [addSpinClip(root, ["Ceiling_Halo_Outer", "Ceiling_Halo_Inner"], 24)];
}

async function main() {
  const dashDir = path.join(process.cwd(), "public", "models", "dashboard");
  const modDir = path.join(process.cwd(), "public", "models", "modules");

  await exportGlb(path.join(dashDir, "control-room.glb"), buildControlRoom);
  await exportGlb(path.join(dashDir, "ai-intelligence-core.glb"), buildAiCore);
  await exportGlb(path.join(dashDir, "performance-analytics.glb"), buildPerformanceAnalytics);
  await exportGlb(path.join(dashDir, "asset-distribution.glb"), buildAssetDistribution);
  await exportGlb(path.join(dashDir, "quick-launch-hub.glb"), buildQuickLaunchHub);
  await exportGlb(path.join(dashDir, "activity-timeline.glb"), buildActivityTimeline);
  await exportGlb(path.join(dashDir, "ai-insights.glb"), buildAiInsights);
  await exportGlb(path.join(dashDir, "publishing-calendar.glb"), buildPublishingCalendar);
  await exportGlb(path.join(dashDir, "asset-gallery.glb"), buildAssetGallery);
  await exportGlb(path.join(dashDir, "marketplace-portals.glb"), buildMarketplacePortals);
  await exportGlb(path.join(dashDir, "upload-activity.glb"), buildUploadActivity);

  await exportGlb(path.join(modDir, "vector-geometry.glb"), buildVectorGeometry);
  await exportGlb(path.join(modDir, "duplicate-radar.glb"), buildDuplicateRadar);
  await exportGlb(path.join(modDir, "trend-globe.glb"), buildTrendGlobe);
  await exportGlb(path.join(modDir, "scanner-rig.glb"), buildScannerRig);
  await exportGlb(path.join(modDir, "financial-vault.glb"), buildFinancialVault);
  await exportGlb(path.join(modDir, "metadata-studio.glb"), buildMetadataStudio);
  await exportGlb(path.join(modDir, "keyword-network.glb"), buildKeywordNetwork);
  await exportGlb(path.join(modDir, "idea-core.glb"), buildIdeaCore);
  await exportGlb(path.join(modDir, "export-pod.glb"), buildExportPod);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
