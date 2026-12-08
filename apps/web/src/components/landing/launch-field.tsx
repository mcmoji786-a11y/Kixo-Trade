"use client";
/* Landing hero: the Launch Field. A radar floor in 3D where every point is a real coin Kixo
   AI read in the last 30 minutes (/ai/overview "latest"): placed around the centre by its
   address, further out the older it is. Coins the AI rates calm rise in emerald, Danger
   coins sink in red, the rest sit grey; a calm coin still inside its insurance window
   wears a thin ring. A sweep line crosses the field and each coin answers as it passes.
   Hover a point for its name and crash chance. Newest coins sit in the middle. Reduced motion draws one still frame. */
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GATEWAY_HTTP } from "@/lib/gateway";
import { useFeatures } from "@/lib/features";

type Call = { mint: string; symbol?: string | null; dump: number; pump: number; at: number; mc_usd?: number | null };

const EMERALD = new THREE.Color("#2ee59d");
const RED = new THREE.Color("#ff4d5e");
const GREY = new THREE.Color("#7b807c");
const R = 5;
const MAX = 80;

function hashAngle(mint: string) {
  let h = 2166136261;
  for (let i = 0; i < mint.length; i++) h = Math.imul(h ^ mint.charCodeAt(i), 16777619);
  return ((h >>> 0) / 4294967296) * Math.PI * 2;
}

type Point = { c: Call; theta: number; radius: number; target: number; born: number; color: THREE.Color; ring: boolean };

export default function LaunchField() {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ x: number; y: number; c: Call } | null>(null);
  const [count, setCount] = useState(0);
  const [span, setSpan] = useState(0);
  // Rings mark coins that can be insured: none while Kixo Insurance is switched off.
  const insure = useFeatures().shield;
  const insureRef = useRef(insure);
  useEffect(() => {
    insureRef.current = insure;
  }, [insure]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    renderer.setClearColor(0x000000, 0);
    el.appendChild(renderer.domElement);
    renderer.domElement.style.display = "block";

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    const root = new THREE.Group();
    scene.add(root);

    // The floor: rings and spokes as hairlines.
    const hair = (opacity: number) => new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity });
    for (const [i, r] of [1.25, 2.5, 3.75, 5].entries()) {
      const pts = Array.from({ length: 129 }, (_, k) => {
        const a = (k / 128) * Math.PI * 2;
        return new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
      });
      root.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), hair(i === 3 ? 0.12 : 0.06)));
    }
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      root.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.cos(a) * R, 0, Math.sin(a) * R)]), hair(0.035)));
    }

    // The sweep: a line and a faint wedge trailing it, both emerald.
    const sweep = new THREE.Group();
    sweep.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.002, 0), new THREE.Vector3(R, 0.002, 0)]), new THREE.LineBasicMaterial({ color: EMERALD, transparent: true, opacity: 0.85 })));
    const wedge = new THREE.Mesh(new THREE.CircleGeometry(R, 48, 0, 0.6), new THREE.MeshBasicMaterial({ color: EMERALD, transparent: true, opacity: 0.05, side: THREE.DoubleSide, depthWrite: false }));
    wedge.rotation.x = -Math.PI / 2;
    sweep.add(wedge);
    root.add(sweep);

    // Coins: instanced dots, stems and rings.
    const dots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.075, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }), MAX);
    const stems = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.008, 0.008, 1, 6), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 }), MAX);
    const rings = new THREE.InstancedMesh(new THREE.TorusGeometry(0.19, 0.008, 8, 40), new THREE.MeshBasicMaterial({ color: EMERALD, transparent: true, opacity: 0.8 }), MAX);
    for (const m of [dots, stems, rings]) {
      m.count = 0;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      root.add(m);
    }
    let points: Point[] = [];
    const seen = new Map<string, number>();
    const tmp = new THREE.Object3D();

    const apply = (calls: Call[]) => {
      const now = performance.now();
      // Newest in the middle, the oldest on the outer ring: spread by order, not raw age,
      // since most coins on the list are minutes old.
      const sorted = [...calls].sort((a, b) => b.at - a.at).slice(0, MAX);
      const n = Math.max(1, sorted.length - 1);
      let rings = 0;
      points = sorted.map((c, i) => {
        const calm = c.dump < 0.1;
        // A ring only on the newest few calm coins still inside their insurance window.
        const ring = insureRef.current && calm && Date.now() / 1000 - c.at < 180 && rings < 6;
        if (ring) rings++;
        const danger = c.dump >= 0.4;
        if (!seen.has(c.mint)) seen.set(c.mint, still ? now - 5000 : now);
        return {
          c,
          theta: hashAngle(c.mint),
          radius: 0.7 + (i / n) * (R - 1),
          target: calm ? 0.35 + Math.min(1.6, c.pump * 6) : danger ? -0.3 - c.dump * 0.9 : 0.12,
          born: seen.get(c.mint) ?? now,
          color: calm ? EMERALD : danger ? RED : GREY,
          ring,
        };
      });
      dots.count = stems.count = points.length;
      points.forEach((p, i) => {
        dots.setColorAt(i, p.color);
        stems.setColorAt(i, p.color);
      });
      if (dots.instanceColor) dots.instanceColor.needsUpdate = true;
      if (stems.instanceColor) stems.instanceColor.needsUpdate = true;
      setCount(points.length);
      setSpan(points.length ? Math.max(1, Math.round((Date.now() / 1000 - Math.min(...points.map((p) => p.c.at))) / 60)) : 0);
    };

    let alive = true;
    const load = () =>
      fetch(`${GATEWAY_HTTP}/ai/overview`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((v) => alive && v?.latest && apply(v.latest as Call[]))
        .catch(() => {});
    load();
    const refresh = setInterval(load, 20_000);

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = `${w}px`;
      renderer.domElement.style.height = `${h}px`;
      camera.aspect = w / Math.max(1, h);
      // Narrow screens step back so the whole field stays in view.
      const back = camera.aspect < 1 ? 1 / camera.aspect : 1;
      camera.position.set(0, 8.6 * back, 15.4 * back);
      camera.lookAt(0, -0.2, 0);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    // Gentle parallax from the pointer, and hover for a coin's name.
    const pointer = new THREE.Vector2(0, 0);
    let aim = 0;
    let tilt = 0;
    const ray = new THREE.Raycaster();
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObject(dots)[0];
      const p = hit?.instanceId != null ? points[hit.instanceId] : null;
      setTip(p ? { x: e.clientX - r.left, y: e.clientY - r.top, c: p.c } : null);
    };
    const onLeave = () => {
      pointer.set(0, 0);
      setTip(null);
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);

    let raf = 0;
    let visible = true;
    const t0 = performance.now();
    const frame = () => {
      const now = performance.now();
      const t = (now - t0) / 1000;
      const sweepA = still ? 1.1 : (t / 6) * Math.PI * 2;
      sweep.rotation.y = -sweepA;
      aim += (pointer.x * 0.12 - aim) * 0.05;
      tilt += (pointer.y * 0.05 - tilt) * 0.05;
      root.rotation.y = (still ? 0 : Math.sin(t * 0.05) * 0.12) + aim;
      root.rotation.x = tilt;
      let ringN = 0;
      points.forEach((p, i) => {
        const r = p.radius;
        const x = Math.cos(p.theta) * r;
        const z = Math.sin(p.theta) * r;
        const grow = Math.min(1, (now - p.born) / 1400);
        const y = p.target * (1 - Math.pow(1 - grow, 3));
        // The sweep has just passed: a short answer.
        let d = (((sweepA - p.theta) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
        d = still ? 9 : d;
        const s = 1 + 0.7 * Math.exp(-d * 6);
        tmp.position.set(x, y, z);
        tmp.rotation.set(0, 0, 0);
        tmp.scale.setScalar(s);
        tmp.updateMatrix();
        dots.setMatrixAt(i, tmp.matrix);
        tmp.position.set(x, y / 2, z);
        tmp.scale.set(1, Math.max(0.001, Math.abs(y)), 1);
        tmp.updateMatrix();
        stems.setMatrixAt(i, tmp.matrix);
        if (p.ring) {
          tmp.position.set(x, y, z);
          tmp.rotation.set(Math.PI / 2, 0, 0);
          tmp.scale.setScalar(1 + 0.15 * Math.sin(t * 2 + i));
          tmp.updateMatrix();
          rings.setMatrixAt(ringN++, tmp.matrix);
        }
      });
      rings.count = ringN;
      dots.instanceMatrix.needsUpdate = true;
      stems.instanceMatrix.needsUpdate = true;
      rings.instanceMatrix.needsUpdate = true;
      renderer.render(scene, camera);
      if (!still && visible) raf = requestAnimationFrame(frame);
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting && !document.hidden;
      cancelAnimationFrame(raf);
      if (visible || still) raf = requestAnimationFrame(frame);
    });
    io.observe(el);
    const onVis = () => {
      visible = !document.hidden;
      cancelAnimationFrame(raf);
      if (visible) raf = requestAnimationFrame(frame);
    };
    document.addEventListener("visibilitychange", onVis);
    // A still frame still needs a redraw when the data arrives.
    const redraw = still ? setInterval(() => requestAnimationFrame(frame), 20_000) : null;

    return () => {
      alive = false;
      clearInterval(refresh);
      if (redraw) clearInterval(redraw);
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return (
    <div className="relative size-full">
      <div ref={box} className="absolute inset-0" aria-hidden="true" />
      <p className="pointer-events-none absolute top-0 left-0 flex items-center gap-2 font-mono text-xs text-text-2">
        <span className="size-1.5 rounded-full bg-emerald" />
        Live · {count ? `the last ${count} coins Kixo AI read${span ? `, ${span} minutes` : ""}` : "the latest coins Kixo AI read"}
      </p>
      <ul className="pointer-events-none absolute bottom-0 left-0 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
        <li className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-[#2ee59d]" /> Calm, rising
        </li>
        <li className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-[#ff4d5e]" /> Danger, sinking
        </li>
        {insure && (
          <li className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full border border-[#2ee59d]" /> Can be insured now
          </li>
        )}
      </ul>
      {tip && (
        <div className="pointer-events-none absolute z-10 rounded-lg border border-border bg-surface-2 px-3 py-2 text-xs shadow-[0_12px_32px_rgba(0,0,0,0.5)]" style={{ left: Math.min(tip.x + 14, 9999), top: tip.y + 14 }}>
          <p className="text-text">{tip.c.symbol || `${tip.c.mint.slice(0, 4)}…`}</p>
          <p className="mt-0.5 font-mono text-muted">crash chance {Math.round(tip.c.dump * 100)}%</p>
        </div>
      )}
    </div>
  );
}
