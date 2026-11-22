/**
 * Vue de débogage : ce que le moteur « pense » du monde, en 3D. Entités, lumières et leur portée, rayons de la
 * perception (éclairés ou non), grille de navigation, chemin du Veilleur, sons. Lecture seule.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Game } from "../core/game";
import { AabbRaycaster, Eye } from "../core/perception/eye";
import { Lighting } from "../core/perception/lighting";
import { WatcherSimulation } from "../core/simulation/watcher";
import { Traits } from "../core/world/entity";
import { Navigation } from "../core/world/navigation";
import type { Sound } from "../core/world/sound";
import type { WorldState } from "../core/world/worldState";
import { WorldMeshes, createStage, fovFan, lightRadiusRing, palette, playerMarker } from "./worldScene";

interface Session {
  game: Game | null;
  world: WorldState | null;
  listeners: Set<() => void>;
}

const layers = [
  ["scenery", "Décor"], ["rays", "Rayons"], ["nav", "Navigation"], ["watcher", "Veilleur"], ["sounds", "Sons"], ["lights", "Lumières"], ["follow", "Suivre"],
] as const;
type Layer = (typeof layers)[number][0];

export function mountDebugView(container: HTMLElement, session: Session): { dispose(): void } {
  const stage = createStage(container);
  const { scene, camera, renderer } = stage;
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  camera.position.set(0, 14, 10);

  const enabled: Record<Layer, boolean> = { scenery: true, rays: true, nav: false, watcher: true, sounds: true, lights: true, follow: true };
  try { Object.assign(enabled, JSON.parse(localStorage.getItem("tellme.debugLayers") ?? "{}")); } catch { /* défauts */ }

  // ----- Interface : couches et état -----
  const hud = document.createElement("div");
  hud.className = "debug-hud";
  hud.innerHTML = `<div class="layers"></div><div class="info"></div>`;
  container.append(hud);
  const style = document.createElement("style");
  style.textContent = `
    .debug-hud { position:absolute; inset:0; pointer-events:none; font:12px/1.35 ui-monospace,monospace; color:#cfc6b2; }
    .debug-hud .layers { position:absolute; top:6px; left:6px; display:flex; flex-wrap:wrap; gap:4px; pointer-events:auto; }
    .debug-hud label { display:flex; gap:3px; align-items:center; background:#000a; padding:2px 6px; border-radius:4px; margin:0; cursor:pointer; }
    .debug-hud .info { position:absolute; bottom:6px; left:6px; right:6px; background:#000a; padding:4px 6px; border-radius:4px; white-space:pre-wrap; }`;
  container.append(style);
  const layerBox = hud.querySelector(".layers")!;
  for (const [key, label] of layers) {
    const l = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = enabled[key];
    input.addEventListener("change", () => {
      enabled[key] = input.checked;
      localStorage.setItem("tellme.debugLayers", JSON.stringify(enabled));
      refresh();
    });
    l.append(input, label);
    layerBox.append(l);
  }
  const info = hud.querySelector<HTMLElement>(".info")!;

  // ----- Contenu -----
  let world: WorldState | null = null;
  let meshes: WorldMeshes | null = null;
  const player = playerMarker();
  const fan = fovFan((100 * Math.PI) / 180);
  player.add(fan);
  scene.add(player);
  const lightsGroup = new THREE.Group();
  const raysGroup = new THREE.Group();
  const navGroup = new THREE.Group();
  const watcherGroup = new THREE.Group();
  const soundsGroup = new THREE.Group();
  scene.add(lightsGroup, raysGroup, navGroup, watcherGroup, soundsGroup);

  // Les sons sont consommés à chaque pas de temps : on les intercepte au passage.
  const recentSounds: { sound: Sound; at: number }[] = [];
  let unhook: (() => void) | null = null;
  const hookSounds = (w: WorldState) => {
    unhook?.();
    const original = w.sounds.push;
    w.sounds.push = function (...items: Sound[]) {
      for (const s of items) recentSounds.push({ sound: s, at: performance.now() });
      return original.apply(this, items);
    };
    unhook = () => { w.sounds.push = original; };
  };

  const disposeGroup = (g: THREE.Group) => {
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose?.();
    });
    g.clear();
  };

  let navKey = "";
  function refresh(): void {
    const w = session.world;
    if (!w) return;
    if (w !== world) {
      world = w;
      if (meshes) scene.remove(meshes.root);
      meshes = new WorldMeshes(w, { sceneryOpacity: 0.12 });
      scene.add(meshes.root);
      hookSounds(w);
      navKey = "";
      const p = w.player.position;
      controls.target.set(p.x, 0, p.z);
      camera.position.set(p.x, 12, p.z + 8);
    }
    meshes!.sync();
    for (const m of meshes!.byId.values()) if (m.entity.has(Traits.Scenery) && !enabled.scenery) m.group.visible = false;

    // Joueur
    const p = w.player;
    player.position.set(p.position.x, p.position.y, p.position.z);
    player.rotation.y = p.yaw;

    // Lumières
    disposeGroup(lightsGroup);
    if (enabled.lights)
      for (const s of new Lighting(w, new AabbRaycaster(w)).sources()) {
        const ring = lightRadiusRing(s.radius);
        ring.position.set(s.position.x, 0.02, s.position.z);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), new THREE.MeshBasicMaterial({ color: palette.light }));
        bulb.position.set(s.position.x, s.position.y, s.position.z);
        lightsGroup.add(ring, bulb);
      }

    // Rayons de la perception : chaque point touché, éclairé (ambre) ou non (bleu), et quelques rayons entiers.
    disposeGroup(raysGroup);
    if (enabled.rays) {
      const raycaster = new AabbRaycaster(w);
      const retina = new Eye().capture(p, raycaster);
      new Lighting(w, raycaster).mark(retina);
      const litPts: number[] = [], darkPts: number[] = [], lines: number[] = [];
      const o = retina.origin;
      for (let i = 0; i < retina.count; i++) {
        const hit = retina.hits[i];
        if (!hit) continue;
        const d = retina.directions[i];
        const x = o.x + d.x * hit.distance, y = o.y + d.y * hit.distance, z = o.z + d.z * hit.distance;
        (retina.lit?.[i] === false ? darkPts : litPts).push(x, y, z);
        const col = i % retina.columns, line = Math.floor(i / retina.columns);
        if (col % 8 === 4 && line % 8 === 4) lines.push(o.x, o.y, o.z, x, y, z);
      }
      const points = (arr: number[], color: number) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
        return new THREE.Points(g, new THREE.PointsMaterial({ color, size: 0.05 }));
      };
      raysGroup.add(points(litPts, 0xffc266), points(darkPts, 0x5577aa));
      const lg = new THREE.BufferGeometry();
      lg.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
      raysGroup.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0xffc266, transparent: true, opacity: 0.25 })));
    }

    // Grille de navigation (recalculée seulement quand le monde change de forme).
    const key = enabled.nav ? w.allEntities.filter((e) => !e.has(Traits.Scenery)).map((e) => e.id + e.position.toArray().join() + e.isOpen).join("|") : "";
    if (key !== navKey) {
      navKey = key;
      disposeGroup(navGroup);
      if (enabled.nav) {
        const nav = new Navigation(w);
        const { width, depth } = nav.gridSize;
        const colors = { none: null, noFloor: null, chasm: new THREE.Color(palette.chasm), obstacle: new THREE.Color(0xb5523f) } as const;
        const walk = new THREE.Color(0x3c7a4f);
        const tile = new THREE.PlaneGeometry(Navigation.cellSize * 0.9, Navigation.cellSize * 0.9).rotateX(-Math.PI / 2);
        const cells: { x: number; z: number; c: THREE.Color }[] = [];
        for (let i = 0; i < width; i++)
          for (let j = 0; j < depth; j++) {
            const probe = nav.cell(i, j);
            const c = probe.kind === "none" ? walk : colors[probe.kind];
            if (!c) continue;
            const center = nav.center(i, j);
            cells.push({ x: center.x, z: center.z, c });
          }
        const inst = new THREE.InstancedMesh(tile, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35, depthWrite: false }), cells.length);
        const m = new THREE.Matrix4();
        cells.forEach((cell, k) => {
          m.makeTranslation(cell.x, 0.015, cell.z);
          inst.setMatrixAt(k, m);
          inst.setColorAt(k, cell.c);
        });
        navGroup.add(inst);
      }
    }

    // Le Veilleur : son chemin et sa cible.
    disposeGroup(watcherGroup);
    const watchers = (session.game?.simulations ?? []).filter((s): s is WatcherSimulation => s instanceof WatcherSimulation);
    if (enabled.watcher)
      for (const ws of watchers) {
        const route = ws.lastRoute;
        if (route && route.points.length > 1) {
          const g = new THREE.BufferGeometry().setFromPoints(route.points.map((q) => new THREE.Vector3(q.x, 0.05, q.z)));
          watcherGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: palette.creature })));
        }
        if (ws.target) {
          const t = new THREE.Mesh(new THREE.RingGeometry(0.15, 0.22, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: palette.creature, side: THREE.DoubleSide }));
          t.position.set(ws.target.x, 0.03, ws.target.z);
          watcherGroup.add(t);
        }
      }

    // Infos
    const room = w.currentRoom;
    const lamp = w.carried.find((e) => e.isLight);
    const lines = [
      `${w.clock.label}  ·  ${room?.name ?? "hors pièce"}  ·  (${p.position.x.toFixed(2)}, ${p.position.z.toFixed(2)})  regard ${Math.round((p.yaw * 180) / Math.PI)}°`,
      lamp ? `${lamp.name} : ${lamp.lit ? "allumée" : "éteinte"}, ${Math.round(lamp.fuel ?? 0)} s de flamme, portée ${lamp.effectiveLightRadius.toFixed(1)} m` : "pas de lumière en main",
      ...watchers.map((ws) => {
        const me = w.find(ws.id);
        return `${ws.id} : ${ws.banished ? "fondu dans l'ombre" : ws.wasSeen ? "vu (figé)" : ws.target ? "traque" : "rôde"}${me ? `, à ${Math.hypot(me.position.x - p.position.x, me.position.z - p.position.z).toFixed(1)} m` : ""}`;
      }),
    ];
    info.textContent = lines.join("\n");
  }

  const onChange = () => refresh();
  session.listeners.add(onChange);
  refresh();

  let raf = 0;
  const ring = new THREE.RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2);
  const frame = () => {
    raf = requestAnimationFrame(frame);
    if (world && enabled.follow) {
      const p = world.player.position;
      const delta = new THREE.Vector3(p.x - controls.target.x, 0, p.z - controls.target.z).multiplyScalar(0.08);
      controls.target.add(delta);
      camera.position.add(delta);
    }
    // Sons : des ondes qui s'élargissent et s'effacent en trois secondes.
    const now = performance.now();
    while (recentSounds.length && now - recentSounds[0].at > 3000) recentSounds.shift();
    soundsGroup.clear();
    if (enabled.sounds)
      for (const { sound, at } of recentSounds) {
        const age = (now - at) / 3000;
        const r = 0.3 + age * (sound.loudness / 15);
        const m = new THREE.Mesh(ring, new THREE.MeshBasicMaterial({ color: sound.byPlayer ? 0x4fd1ff : 0xffffff, transparent: true, opacity: 1 - age, side: THREE.DoubleSide }));
        m.scale.setScalar(r);
        m.position.set(sound.position.x, Math.max(0.03, Math.min(3, sound.position.y)), sound.position.z);
        soundsGroup.add(m);
      }
    controls.update();
    renderer.render(scene, camera);
    for (const o of soundsGroup.children) ((o as THREE.Mesh).material as THREE.Material).dispose();
  };
  frame();

  return {
    dispose() {
      cancelAnimationFrame(raf);
      session.listeners.delete(onChange);
      unhook?.();
      controls.dispose();
      for (const g of [lightsGroup, raysGroup, navGroup, watcherGroup]) disposeGroup(g);
      stage.dispose();
      hud.remove();
      style.remove();
    },
  };
}
