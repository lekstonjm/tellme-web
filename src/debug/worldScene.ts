/**
 * Le monde du moteur, dessiné en three.js : une boîte par entité (ou par partie), les pièces au sol, les lumières.
 * Partagé par la vue de débogage et par l'éditeur. Repère identique au moteur : Y en haut, nord = -Z.
 */
import * as THREE from "three";
import type { Entity } from "../core/world/entity";
import { Traits } from "../core/world/entity";
import type { Room, WorldState } from "../core/world/worldState";

export const palette = {
  scenery: 0x6d655a,
  wall: 0x8a8174,
  floor: 0x3a342c,
  item: 0xd9a35b,
  furniture: 0xa0784a,
  door: 0x5fa7b5,
  chasm: 0x5b3a8a,
  creature: 0xc0392b,
  light: 0xffd27a,
  readable: 0xe8dfc8,
  room: 0x2a4a3a,
  selection: 0x4fd1ff,
};

export function entityColor(e: Entity): number {
  if (e.has(Traits.Creature)) return palette.creature;
  if (e.has(Traits.Door)) return palette.door;
  if (e.has(Traits.Chasm)) return palette.chasm;
  if (e.isLight) return palette.light;
  if (e.has(Traits.Scenery)) return e.size.y < 0.2 ? palette.floor : palette.wall;
  if (e.has(Traits.Portable)) return palette.item;
  if (e.readableText) return palette.readable;
  return palette.furniture;
}

const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
const edgesGeometry = new THREE.EdgesGeometry(boxGeometry);

/** Les objets three.js d'une entité : un groupe, une boîte par partie. */
export class EntityMesh {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.Mesh[] = [];
  private readonly edges: THREE.LineSegments[] = [];
  private readonly material: THREE.MeshStandardMaterial;
  private readonly edgeMaterial: THREE.LineBasicMaterial;
  selected = false;

  constructor(readonly entity: Entity, options: { sceneryOpacity?: number } = {}) {
    const color = entityColor(entity);
    const scenery = entity.has(Traits.Scenery);
    const opacity = scenery ? options.sceneryOpacity ?? 0.18 : entity.has(Traits.Chasm) ? 0.45 : 0.85;
    this.material = new THREE.MeshStandardMaterial({
      color, transparent: opacity < 1, opacity, roughness: 0.85, metalness: 0,
      emissive: entity.isLight ? color : 0x000000, emissiveIntensity: entity.isLight ? 0.6 : 0,
      depthWrite: !scenery,
    });
    this.edgeMaterial = new THREE.LineBasicMaterial({ color, transparent: true, opacity: scenery ? 0.35 : 0.9 });
    this.group.userData.entityId = entity.id;
    this.update();
  }

  /** Recalcule les boîtes (position, ouverture, parties). */
  update(): void {
    const boxes = this.entity.boxes();
    while (this.meshes.length < boxes.length) {
      const m = new THREE.Mesh(boxGeometry, this.material);
      m.userData.entityId = this.entity.id;
      const l = new THREE.LineSegments(edgesGeometry, this.edgeMaterial);
      this.meshes.push(m);
      this.edges.push(l);
      this.group.add(m, l);
    }
    for (let i = 0; i < this.meshes.length; i++) {
      const b = boxes[i];
      const visible = b !== undefined;
      this.meshes[i].visible = this.edges[i].visible = visible;
      if (!visible) continue;
      const size = [Math.max(0.005, b.max.x - b.min.x), Math.max(0.005, b.max.y - b.min.y), Math.max(0.005, b.max.z - b.min.z)] as const;
      const center = [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2] as const;
      for (const o of [this.meshes[i], this.edges[i]]) {
        o.position.set(...center);
        o.scale.set(...size);
      }
    }
    const lit = this.entity.isLight && this.entity.lit;
    this.material.emissiveIntensity = lit ? 0.9 : 0;
    this.edgeMaterial.color.set(this.selected ? palette.selection : entityColor(this.entity));
    this.edgeMaterial.opacity = this.selected ? 1 : this.entity.has(Traits.Scenery) ? 0.35 : 0.9;
  }

  get pickables(): THREE.Object3D[] { return this.meshes; }

  dispose(): void {
    this.material.dispose();
    this.edgeMaterial.dispose();
  }
}

/** Le contour d'une pièce, au sol, et son nom. */
export function roomOutline(room: Room, color = palette.room): THREE.LineLoop {
  const y = 0.01;
  const g = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(room.min.x, y, room.min.z), new THREE.Vector3(room.max.x, y, room.min.z),
    new THREE.Vector3(room.max.x, y, room.max.z), new THREE.Vector3(room.min.x, y, room.max.z),
  ]);
  const line = new THREE.LineLoop(g, new THREE.LineDashedMaterial({ color, dashSize: 0.25, gapSize: 0.15 }));
  line.computeLineDistances();
  line.userData.roomId = room.id;
  return line;
}

/** Un disque au sol pour la portée d'une lumière. */
export function lightRadiusRing(radius: number): THREE.Mesh {
  const g = new THREE.RingGeometry(Math.max(0.01, radius - 0.03), radius, 64);
  g.rotateX(-Math.PI / 2);
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: palette.light, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
}

/** Le joueur : un cylindre à sa taille et une flèche dans le sens du regard. */
export function playerMarker(): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 1.7, 20), new THREE.MeshStandardMaterial({ color: 0x4fd1ff, transparent: true, opacity: 0.5 }));
  body.position.y = 0.85;
  const arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1.6, 0), 0.9, 0x4fd1ff, 0.25, 0.15);
  g.add(body, arrow);
  return g;
}

/** Le champ de vision (100°) au sol, devant le joueur. */
export function fovFan(fovRad: number, length = 6): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const a = -fovRad / 2 + (fovRad * i) / steps;
    shape.lineTo(Math.sin(a) * length, Math.cos(a) * length);
  }
  shape.lineTo(0, 0);
  const g = new THREE.ShapeGeometry(shape);
  // Forme dans le plan XY, vers +Y : on la couche au sol, vers -Z (nord).
  g.rotateX(Math.PI / 2);
  g.rotateY(Math.PI);
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x4fd1ff, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false }));
}

/** Une scène prête : lumière d'ambiance, grille, renderer redimensionné avec son conteneur. */
export function createStage(container: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setClearColor(0x0b0a09);
  container.append(renderer.domElement);
  renderer.domElement.style.display = "block";
  const scene = new THREE.Scene();
  scene.add(new THREE.AmbientLight(0xffffff, 0.55));
  const sun = new THREE.DirectionalLight(0xffffff, 0.8);
  sun.position.set(5, 12, 8);
  scene.add(sun);
  const grid = new THREE.GridHelper(60, 60, 0x2a2622, 0x1a1714);
  grid.position.y = -0.002;
  scene.add(grid);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 200);
  const resize = () => {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = w + "px";
    renderer.domElement.style.height = h + "px";
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();
  return {
    renderer, scene, camera, grid,
    dispose() {
      observer.disconnect();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

/** Les maillages de toutes les entités d'un monde, tenus à jour. */
export class WorldMeshes {
  readonly root = new THREE.Group();
  readonly byId = new Map<string, EntityMesh>();
  private readonly rooms = new THREE.Group();

  constructor(private world: WorldState, private readonly options: { sceneryOpacity?: number; hideScenery?: boolean } = {}) {
    this.root.add(this.rooms);
    this.rebuild(world);
  }

  rebuild(world: WorldState = this.world): void {
    this.world = world;
    for (const m of this.byId.values()) { this.root.remove(m.group); m.dispose(); }
    this.byId.clear();
    this.rooms.clear();
    for (const r of world.rooms) this.rooms.add(roomOutline(r));
    this.sync();
  }

  /** Ajoute, retire et met à jour les maillages selon le monde. */
  sync(): void {
    const seen = new Set<string>();
    for (const e of this.world.allEntities) {
      seen.add(e.id);
      let m = this.byId.get(e.id);
      if (!m) {
        m = new EntityMesh(e, this.options);
        this.byId.set(e.id, m);
        this.root.add(m.group);
      }
      const carried = e.placement === "carried" || (e.parentId != null && this.world.isCarriedByPlayer(e));
      m.group.visible = !carried && !(this.options.hideScenery && e.has(Traits.Scenery)) && e.position.y > -50;
      m.update();
    }
    for (const [id, m] of this.byId)
      if (!seen.has(id)) { this.root.remove(m.group); m.dispose(); this.byId.delete(id); }
  }

  pickables(): THREE.Object3D[] {
    return [...this.byId.values()].filter((m) => m.group.visible).flatMap((m) => m.pickables);
  }
}
