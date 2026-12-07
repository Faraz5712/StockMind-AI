"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { useAnimationsOff } from "../motion/useAnimationsOff";

type StageEntry = {
  canvas: HTMLCanvasElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  mixer: THREE.AnimationMixer | null;
  pointerX: number;
  pointerY: number;
  visible: boolean;
  onUpdate?: (scene: THREE.Scene, elapsed: number, pointerX: number, pointerY: number) => void;
};

let sharedRenderer: THREE.WebGLRenderer | null = null;
let sharedWebglFailed = false;
let rafHandle: number | null = null;
let lastFrameTime = 0;
const stages = new Set<StageEntry>();
const gltfCache = new Map<string, Promise<GLTF>>();
const loader = new GLTFLoader();

function loadCachedGlb(url: string): Promise<GLTF> {
  const existing = gltfCache.get(url);
  if (existing) return existing;
  const p = new Promise<GLTF>((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
  gltfCache.set(url, p);
  return p;
}

function getSharedRenderer(): THREE.WebGLRenderer | null {
  if (sharedWebglFailed) return null;
  if (sharedRenderer) return sharedRenderer;
  try {
    const offscreen = document.createElement("canvas");
    sharedRenderer = new THREE.WebGLRenderer({
      canvas: offscreen,
      alpha: true,
      antialias: false,
      powerPreference: "low-power",
    });
    sharedRenderer.setClearColor(0x000000, 0);
    sharedRenderer.setPixelRatio(1);
    return sharedRenderer;
  } catch {
    sharedWebglFailed = true;
    return null;
  }
}

function ensureRenderLoop() {
  if (rafHandle !== null) return;
  lastFrameTime = performance.now();

  const tick = (now: number) => {
    if (document.hidden || now - lastFrameTime < 33) {
      if (stages.size > 0) {
        rafHandle = requestAnimationFrame(tick);
      } else {
        rafHandle = null;
      }
      return;
    }

    const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
    lastFrameTime = now;
    const elapsed = now / 1000;

    const renderer = getSharedRenderer();
    if (renderer && stages.size > 0) {
      for (const entry of stages) {
        if (!entry.visible) continue;
        const w = entry.canvas.clientWidth || 240;
        const h = entry.canvas.clientHeight || 160;
        if (w <= 0 || h <= 0) continue;

        const targetW = Math.round(w);
        const targetH = Math.round(h);

        if (entry.canvas.width !== targetW || entry.canvas.height !== targetH) {
          entry.canvas.width = targetW;
          entry.canvas.height = targetH;
        }

        renderer.setSize(w, h, false);
        entry.camera.aspect = w / h;
        entry.camera.updateProjectionMatrix();

        if (entry.mixer) entry.mixer.update(dt);
        if (entry.onUpdate) {
          entry.onUpdate(entry.scene, elapsed, entry.pointerX, entry.pointerY);
        }

        renderer.render(entry.scene, entry.camera);

        const ctx2d = entry.canvas.getContext("2d");
        if (ctx2d) {
          ctx2d.clearRect(0, 0, targetW, targetH);
          ctx2d.drawImage(renderer.domElement, 0, 0, targetW, targetH);
        }
      }
    }

    if (stages.size > 0) {
      rafHandle = requestAnimationFrame(tick);
    } else {
      rafHandle = null;
    }
  };

  rafHandle = requestAnimationFrame(tick);
}

export interface GlbModelStageProps {
  modelUrl: string;
  className?: string;
  cameraZ?: number;
  scale?: number;
  onSceneReady?: (scene: THREE.Scene) => void;
  onFrameUpdate?: (scene: THREE.Scene, elapsed: number, pointerX: number, pointerY: number) => void;
  onClick?: () => void;
  fallbackLabel?: string;
}

export function GlbModelStage({
  modelUrl,
  className = "h-36 w-full",
  cameraZ = 4.2,
  scale = 1,
  onSceneReady,
  onFrameUpdate,
  onClick,
  fallbackLabel = "3D View",
}: GlbModelStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fallback, setFallback] = useState(false);
  const animationsOff = useAnimationsOff();

  const onReadyRef = useRef(onSceneReady);
  onReadyRef.current = onSceneReady;
  const onUpdateRef = useRef(onFrameUpdate);
  onUpdateRef.current = onFrameUpdate;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (animationsOff) return;
    if (!getSharedRenderer()) {
      setFallback(true);
      return;
    }

    let cancelled = false;
    const scene = new THREE.Scene();

    // Cinematic Studio Lighting (Midnight + Electric Violet + Cyan Rim)
    scene.add(new THREE.AmbientLight(0xdbeafe, 0.9));
    const keyLight = new THREE.DirectionalLight(0x22d3ee, 2.1);
    keyLight.position.set(3, 4, 4);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x8b5cf6, 1.9);
    rimLight.position.set(-4, -2, 3);
    scene.add(rimLight);

    const camera = new THREE.PerspectiveCamera(38, 1.5, 0.1, 100);
    camera.position.set(0, 0.25, cameraZ);

    const entry: StageEntry = {
      canvas,
      scene,
      camera,
      mixer: null,
      pointerX: 0,
      pointerY: 0,
      visible: true,
      onUpdate: (sc, t, px, py) => {
        sc.rotation.y += (px * 0.45 - sc.rotation.y) * 0.08;
        sc.rotation.x += (-py * 0.25 - sc.rotation.x) * 0.08;
        sc.position.y = Math.sin(t * 1.4) * 0.04;
        const hovered = px !== 0 || py !== 0;
        sc.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mat = (obj as THREE.Mesh).material;
            if (mat instanceof THREE.MeshStandardMaterial && mat.emissiveIntensity > 0) {
              const base = hovered ? 1.15 : 0.72;
              mat.emissiveIntensity += (base - mat.emissiveIntensity) * 0.06;
            }
          }
        });
        onUpdateRef.current?.(sc, t, px, py);
      },
    };

    const observer = new IntersectionObserver(
      (entries) => {
        entry.visible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    observer.observe(canvas);

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      entry.pointerX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      entry.pointerY = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
    };
    const onPointerLeave = () => {
      entry.pointerX = 0;
      entry.pointerY = 0;
    };
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerleave", onPointerLeave);

    loadCachedGlb(modelUrl)
      .then((gltf) => {
        if (cancelled) return;
        const cloned = gltf.scene.clone(true);
        cloned.scale.setScalar(scale);
        scene.add(cloned);

        if (gltf.animations && gltf.animations.length > 0) {
          const mixer = new THREE.AnimationMixer(cloned);
          gltf.animations.forEach((clip) => mixer.clipAction(clip).play());
          entry.mixer = mixer;
        }

        onReadyRef.current?.(scene);
        stages.add(entry);
        ensureRenderLoop();
      })
      .catch(() => {
        if (!cancelled) setFallback(true);
      });

    return () => {
      cancelled = true;
      observer.disconnect();
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      stages.delete(entry);
      if (entry.mixer) entry.mixer.stopAllAction();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mt) => mt.dispose());
          } else {
            m.material?.dispose();
          }
        }
      });
    };
  }, [modelUrl, cameraZ, scale, animationsOff]);

  if (fallback || animationsOff) {
    return (
      <div
        onClick={onClick}
        className={`flex items-center justify-center rounded-xl bg-[var(--sm-elevated)]/60 border border-[var(--sm-border)] text-[11px] text-[var(--sm-muted)] ${className}`}
      >
        {fallbackLabel}
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      onClick={onClick}
      className={`block cursor-pointer ${className}`}
    />
  );
}
