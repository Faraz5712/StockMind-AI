"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useAnimationsOff } from "../motion/useAnimationsOff";

/**
 * Interactive WebGL 3D AI Intelligence Core built with Three.js & custom GLSL Fresnel shader.
 * Automatically disposes GPU resources on unmount and falls back to a lightweight SVG core
 * when WebGL is unavailable or prefers-reduced-motion is enabled.
 */
export function AiCoreCanvas({ className = "" }: { className?: string }) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const animationsOff = useAnimationsOff();

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    if (animationsOff) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      setFallback(true);
      return;
    }

    const width = container.clientWidth || 320;
    const height = container.clientHeight || 240;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 0.15, 5.2);

    const root = new THREE.Group();
    scene.add(root);

    // 1. Custom GLSL Holographic Fresnel Core
    const shaderUniforms = {
      uTime: { value: 0 },
      uColorA: { value: new THREE.Color("#22d3ee") },
      uColorB: { value: new THREE.Color("#8b5cf6") },
    };

    const coreMat = new THREE.ShaderMaterial({
      uniforms: shaderUniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      vertexShader: `
        uniform float uTime;
        varying vec3 vNormal;
        varying vec3 vViewPos;
        void main() {
          float wave = sin(position.x * 3.5 + uTime * 1.4) * cos(position.y * 3.5 - uTime * 1.1) * 0.045;
          vec3 displaced = position + normal * wave;
          vec4 mvPosition = modelViewMatrix * vec4(displaced, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewPos = -mvPosition.xyz;
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec3 vNormal;
        varying vec3 vViewPos;
        void main() {
          vec3 viewDir = normalize(vViewPos);
          float fresnel = pow(1.0 - abs(dot(vNormal, viewDir)), 2.2);
          float pulse = 0.5 + 0.5 * sin(uTime * 1.6 + vNormal.y * 3.0);
          vec3 col = mix(uColorB, uColorA, pulse);
          gl_FragColor = vec4(col, clamp(fresnel * 0.95 + 0.16, 0.0, 0.95));
        }
      `,
    });

    const coreGeo = new THREE.IcosahedronGeometry(1.05, 4);
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    root.add(coreMesh);

    // 2. Crisp Wireframe Lattice Shell
    const latticeGeo = new THREE.IcosahedronGeometry(1.24, 1);
    const latticeMat = new THREE.MeshBasicMaterial({
      color: "#38bdf8",
      wireframe: true,
      transparent: true,
      opacity: 0.28,
    });
    const latticeMesh = new THREE.Mesh(latticeGeo, latticeMat);
    root.add(latticeMesh);

    // 3. Counter-rotating Precision Orbital Rings
    const ringGeo1 = new THREE.TorusGeometry(1.68, 0.014, 16, 96);
    const ringMat1 = new THREE.MeshBasicMaterial({
      color: "#22d3ee",
      transparent: true,
      opacity: 0.65,
    });
    const ring1 = new THREE.Mesh(ringGeo1, ringMat1);
    ring1.rotation.x = Math.PI * 0.34;
    root.add(ring1);

    const ringGeo2 = new THREE.TorusGeometry(1.98, 0.012, 16, 96);
    const ringMat2 = new THREE.MeshBasicMaterial({
      color: "#8b5cf6",
      transparent: true,
      opacity: 0.55,
    });
    const ring2 = new THREE.Mesh(ringGeo2, ringMat2);
    ring2.rotation.y = Math.PI * 0.28;
    ring2.rotation.x = -Math.PI * 0.22;
    root.add(ring2);

    // 4. Floating Holographic Asset Frames
    const frameGeo = new THREE.PlaneGeometry(0.46, 0.34);
    const frameEdges = new THREE.EdgesGeometry(frameGeo);
    const frameLineMat = new THREE.LineBasicMaterial({
      color: "#22d3ee",
      transparent: true,
      opacity: 0.8,
    });
    const frameFillMat = new THREE.MeshBasicMaterial({
      color: "#3b82f6",
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
    });

    const frames: THREE.Group[] = [];
    for (let i = 0; i < 3; i++) {
      const fg = new THREE.Group();
      fg.add(new THREE.Mesh(frameGeo, frameFillMat));
      fg.add(new THREE.LineSegments(frameEdges, frameLineMat));
      frames.push(fg);
      root.add(fg);
    }

    // 5. Particle Data Constellation
    const count = 160;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const radius = 1.6 + Math.random() * 1.9;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = radius * Math.cos(phi);
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const pMat = new THREE.PointsMaterial({
      color: "#a78bfa",
      size: 0.032,
      transparent: true,
      opacity: 0.75,
    });
    const particles = new THREE.Points(pGeo, pMat);
    root.add(particles);

    // Interactive pointer parallax
    let targetX = 0;
    let targetY = 0;
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
      targetX = nx * 0.35;
      targetY = -ny * 0.25;
    };
    container.addEventListener("pointermove", onPointerMove);

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || 320;
      const h = container.clientHeight || 240;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    let rafId = 0;
    const start = performance.now();

    const animate = () => {
      const t = (performance.now() - start) / 1000;
      shaderUniforms.uTime.value = t;

      coreMesh.rotation.y = t * 0.28;
      latticeMesh.rotation.y = -t * 0.18;
      latticeMesh.rotation.z = t * 0.1;

      ring1.rotation.z = t * 0.35;
      ring2.rotation.z = -t * 0.26;
      particles.rotation.y = t * 0.08;

      frames.forEach((fg, idx) => {
        const ang = t * 0.55 + (idx * Math.PI * 2) / 3;
        fg.position.set(Math.cos(ang) * 1.95, Math.sin(ang * 1.4) * 0.45, Math.sin(ang) * 1.5);
        fg.lookAt(camera.position);
      });

      root.rotation.y += (targetX - root.rotation.y) * 0.06;
      root.rotation.x += (targetY - root.rotation.x) * 0.06;

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      container.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("resize", onResize);
      coreGeo.dispose();
      coreMat.dispose();
      latticeGeo.dispose();
      latticeMat.dispose();
      ringGeo1.dispose();
      ringMat1.dispose();
      ringGeo2.dispose();
      ringMat2.dispose();
      frameGeo.dispose();
      frameEdges.dispose();
      frameLineMat.dispose();
      frameFillMat.dispose();
      pGeo.dispose();
      pMat.dispose();
      renderer.dispose();
    };
  }, [animationsOff]);

  if (fallback || animationsOff) {
    return (
      <div className={`flex items-center justify-center ${className}`}>
        <svg viewBox="0 0 180 180" className="w-40 h-40">
          <defs>
            <radialGradient id="smCoreSvg" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.85" />
              <stop offset="65%" stopColor="#8b5cf6" stopOpacity="0.35" />
              <stop offset="100%" stopColor="#070b14" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="90" cy="90" r="76" fill="url(#smCoreSvg)" />
          <circle cx="90" cy="90" r="64" fill="none" stroke="#22d3ee" strokeOpacity="0.45" strokeDasharray="6 4" />
          <circle cx="90" cy="90" r="46" fill="none" stroke="#8b5cf6" strokeOpacity="0.65" />
          <polygon points="90,38 134,90 90,142 46,90" fill="none" stroke="#38bdf8" strokeWidth="1.5" />
        </svg>
      </div>
    );
  }

  return <div ref={mountRef} className={`w-full h-full min-h-[220px] cursor-grab ${className}`} />;
}
