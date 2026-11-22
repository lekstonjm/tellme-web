import { Vec3, ieeeRemainder } from "../math";
import type { Entity } from "../world/entity";
import { partWorldBox } from "../world/part";
import type { Player, WorldState } from "../world/worldState";

export interface RayHit { readonly entityId: string; readonly distance: number }

/** Lance un rayon dans le monde. Implémenté par le cœur (boîtes) ou par un autre moteur. */
export interface Raycaster {
  cast(origin: Vec3, direction: Vec3, maxDistance: number): RayHit | null;
}

/** Test rayon / boîte sur des nombres (sans créer de vecteurs) : la distance d'entrée, ou -1. */
function slab(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number,
              minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, maxDistance: number): number {
  let tMin = 0, tMax = maxDistance;
  // X
  if (Math.abs(dx) < 1e-8) { if (ox < minX || ox > maxX) return -1; }
  else {
    let t1 = (minX - ox) / dx, t2 = (maxX - ox) / dx;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return -1;
  }
  // Y
  if (Math.abs(dy) < 1e-8) { if (oy < minY || oy > maxY) return -1; }
  else {
    let t1 = (minY - oy) / dy, t2 = (maxY - oy) / dy;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return -1;
  }
  // Z
  if (Math.abs(dz) < 1e-8) { if (oz < minZ || oz > maxZ) return -1; }
  else {
    let t1 = (minZ - oz) / dz, t2 = (maxZ - oz) / dz;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return -1;
  }
  return tMin;
}

/** Raycaster autonome sur les boîtes du modèle de monde. */
export class AabbRaycaster implements Raycaster {
  constructor(private readonly world: WorldState) {}

  cast(origin: Vec3, direction: Vec3, maxDistance: number): RayHit | null {
    let bestId: string | null = null, bestDistance = Infinity;
    const ox = origin.x, oy = origin.y, oz = origin.z, dx = direction.x, dy = direction.y, dz = direction.z;
    for (const e of this.world.entities.values()) {
      if (!this.world.isPresent(e)) continue;
      if (e.parts.length === 0) {
        const p = e.position, s = e.size;
        const d = slab(ox, oy, oz, dx, dy, dz, p.x - s.x / 2, p.y - s.y / 2, p.z - s.z / 2, p.x + s.x / 2, p.y + s.y / 2, p.z + s.z / 2, maxDistance);
        if (d >= 0 && d < bestDistance) { bestDistance = d; bestId = e.id; }
      } else {
        for (const part of e.parts) {
          const b = partWorldBox(part, e.position, e.isOpen);
          const d = slab(ox, oy, oz, dx, dy, dz, b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, maxDistance);
          if (d >= 0 && d < bestDistance) { bestDistance = d; bestId = e.id; }
        }
      }
    }
    return bestId != null ? { entityId: bestId, distance: bestDistance } : null;
  }
}

export class Retina {
  readonly hits: (RayHit | null)[];
  readonly directions: Vec3[];
  readonly azimuths: Float64Array;
  origin: Vec3 = Vec3.zero;
  /** Le point touché par chaque rayon est-il éclairé ? (null : tout est éclairé) */
  lit: boolean[] | null = null;

  constructor(readonly columns: number, readonly lines: number) {
    this.hits = new Array(columns * lines).fill(null);
    this.directions = new Array(columns * lines).fill(Vec3.zero);
    this.azimuths = new Float64Array(columns * lines);
  }

  get count(): number { return this.hits.length; }

  /**
   * Plusieurs regards en une seule rétine (un tour sur soi-même) : les azimuts de chaque regard sont ramenés
   * au regard de départ (offsets : de combien chaque regard était tourné, vers la gauche positif).
   */
  static merge(views: Retina[], offsets: number[]): Retina {
    const merged = new Retina(views.reduce((n, v) => n + v.columns, 0), views[0].lines);
    merged.origin = views[0].origin;
    const anyLit = views.some((v) => v.lit != null);
    if (anyLit) merged.lit = new Array(merged.count).fill(true);
    let at = 0;
    views.forEach((v, k) => {
      for (let i = 0; i < v.count; i++, at++) {
        merged.hits[at] = v.hits[i];
        merged.directions[at] = v.directions[i];
        // À droite positif : un regard tourné à gauche (offset > 0) voit ses rayons « plus à gauche ».
        merged.azimuths[at] = ieeeRemainder(v.azimuths[i] - offsets[k], 2 * Math.PI);
        if (anyLit) merged.lit![at] = v.lit?.[i] ?? true;
      }
    });
    return merged;
  }
}

/** L'œil : une grille de rayons dans le champ de vision du joueur. */
export class Eye {
  columns = 64;
  lines = 32;
  horizontalFov = (Math.PI * 100) / 180;
  /** Champ vertical, asymétrique comme l'œil humain : on voit bien plus bas que haut (le sol à ses pieds). */
  upFov = (Math.PI * 30) / 180;
  downFov = (Math.PI * 55) / 180;
  maxDistance = 30;
  focusResolution = 32;

  capture(player: Player, raycaster: Raycaster): Retina {
    const retina = new Retina(this.columns, this.lines);
    const eye = player.eye;
    retina.origin = eye;
    const forward = player.forward, right = player.right;
    const tanH = Math.tan(this.horizontalFov / 2), tanUp = Math.tan(this.upFov), tanDown = Math.tan(this.downFov);
    for (let line = 0; line < this.lines; line++) {
      const y = 1 - (2 * (line + 0.5)) / this.lines; // +1 en haut, -1 en bas
      for (let col = 0; col < this.columns; col++) {
        const x = (2 * (col + 0.5)) / this.columns - 1; // -1 à gauche, +1 à droite
        const dir = forward.add(right.scale(x * tanH)).add(new Vec3(0, y * (y > 0 ? tanUp : tanDown), 0)).normalize();
        const i = line * this.columns + col;
        retina.directions[i] = dir;
        retina.azimuths[i] = Math.atan(x * tanH);
        retina.hits[i] = raycaster.cast(eye, dir, this.maxDistance);
      }
    }
    return retina;
  }

  /**
   * Vision fovéale : une grille dense de rayons dans un cône étroit autour de `target`.
   * C'est ce qui permet de remarquer les petits objets — à condition de les regarder.
   */
  captureFocus(raycaster: Raycaster, origin: Vec3, target: Vec3, halfAngle: number): Retina {
    const n = this.focusResolution;
    const retina = new Retina(n, n);
    retina.origin = origin;
    const dir = target.sub(origin).normalize();
    const reference = Math.abs(dir.y) > 0.95 ? new Vec3(0, 0, 1) : new Vec3(0, 1, 0);
    const right = cross(dir, reference).normalize();
    const up = cross(right, dir);
    const tan = Math.tan(halfAngle);
    for (let line = 0; line < n; line++) {
      const y = 1 - (2 * (line + 0.5)) / n;
      for (let col = 0; col < n; col++) {
        const x = (2 * (col + 0.5)) / n - 1;
        const ray = dir.add(right.scale(x * tan)).add(up.scale(y * tan)).normalize();
        const i = line * n + col;
        retina.directions[i] = ray;
        retina.hits[i] = raycaster.cast(origin, ray, this.maxDistance);
      }
    }
    return retina;
  }
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return new Vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}

/** Pour les tests et le débug : les entités touchées par une rétine. */
export function hitIds(retina: Retina): Set<string> {
  return new Set(retina.hits.filter((h): h is RayHit => h != null).map((h) => h.entityId));
}
export type { Entity };
