import type { Vec3 } from "../math";
import type { Entity } from "./entity";
import type { Player } from "./worldState";

/** Intersection rayon / boîte (méthode des « slabs »). Renvoie la distance ou null. */
export function rayAabb(origin: Vec3, dir: Vec3, min: Vec3, max: Vec3, maxDistance: number): number | null {
  let tMin = 0, tMax = maxDistance;
  for (let axis = 0; axis < 3; axis++) {
    const o = origin.get(axis), d = dir.get(axis), lo = min.get(axis), hi = max.get(axis);
    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return null;
      continue;
    }
    let t1 = (lo - o) / d, t2 = (hi - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  return tMin;
}

export function overlaps(aMin: Vec3, aMax: Vec3, bMin: Vec3, bMax: Vec3, epsilon = 0.001): boolean {
  return aMin.x < bMax.x - epsilon && aMax.x > bMin.x + epsilon &&
    aMin.y < bMax.y - epsilon && aMax.y > bMin.y + epsilon &&
    aMin.z < bMax.z - epsilon && aMax.z > bMin.z + epsilon;
}

/** Recouvrement des projections au sol (plan XZ). */
export function overlapsXZ(a: Entity, b: Entity): boolean {
  const amin = a.min, amax = a.max, bmin = b.min, bmax = b.max;
  return amin.x < bmax.x && amax.x > bmin.x && amin.z < bmax.z && amax.z > bmin.z;
}

/** Distance horizontale entre un point et la boîte d'une entité. */
export function horizontalDistance(p: Vec3, e: Entity): number {
  const min = e.min, max = e.max;
  const dx = Math.max(Math.max(min.x - p.x, 0), p.x - max.x);
  const dz = Math.max(Math.max(min.z - p.z, 0), p.z - max.z);
  return Math.sqrt(dx * dx + dz * dz);
}

/** Écart minimal entre deux boîtes (0 si elles se touchent). */
export function gap(a: Entity, b: Entity): number {
  const amin = a.min, amax = a.max, bmin = b.min, bmax = b.max;
  const dx = Math.max(0, Math.max(amin.x - bmax.x, bmin.x - amax.x));
  const dy = Math.max(0, Math.max(amin.y - bmax.y, bmin.y - amax.y));
  const dz = Math.max(0, Math.max(amin.z - bmax.z, bmin.z - amax.z));
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Angle (radians) de la direction horizontale vers un point, relatif au regard du joueur. Positif = à droite. */
export function relativeAzimuth(player: Player, target: Vec3): number {
  const to = target.sub(player.position);
  return Math.atan2(to.dot(player.right), to.dot(player.forward));
}
