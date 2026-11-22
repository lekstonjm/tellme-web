import { Vec3, dist2 } from "../math";
import type { Entity } from "../world/entity";
import type { WorldState } from "../world/worldState";
import type { Raycaster, Retina } from "./eye";

export interface LightSource { readonly light: Entity; readonly position: Vec3; readonly radius: number }

/**
 * Ce qui est éclairé. Un point se voit si sa pièce est éclairée, s'il est assez proche dans la pénombre
 * (room.visibility), ou s'il est dans la portée d'une lumière allumée qui le « voit » (rayon d'ombre lancé
 * de la source vers le point, par le même raycaster que l'œil). Une source de lumière allumée se voit toujours.
 */
export class Lighting {
  constructor(private readonly world: WorldState, private readonly raycaster: Raycaster) {}

  /** Sources allumées : position de la flamme et portée. Une lampe portée éclaire depuis la main. */
  sources(): LightSource[] {
    const sources: LightSource[] = [];
    const player = this.world.player;
    for (const e of this.world.entities.values()) {
      const radius = e.effectiveLightRadius;
      if (radius <= 0) continue;
      if (this.world.isCarriedByPlayer(e))
        sources.push({ light: e, position: player.position.add(new Vec3(0, 1.2, 0)).add(player.forward.scale(0.3)), radius });
      else if (!this.world.enclosingClosedContainer(e))
        sources.push({ light: e, position: new Vec3(e.position.x, e.max.y + 0.05, e.position.z), radius });
    }
    return sources;
  }

  /**
   * Estimation rapide, sans rayon d'ombre : y a-t-il de la lumière à cet endroit ? Pièce éclairée en
   * permanence, ou une source allumée dans la même pièce, assez proche (`share` de sa portée).
   */
  static roomLight(world: WorldState, point: Vec3, share = 1, except: Entity | null = null): boolean {
    const room = world.roomAt(point);
    if (room && room.visibility === Infinity) return true;
    const player = world.player;
    for (const light of world.entities.values()) {
      if (light === except || !light.lit || light.effectiveLightRadius <= 0) continue;
      const carried = world.isCarriedByPlayer(light);
      if (!carried && world.enclosingClosedContainer(light)) continue;
      const from = carried ? player.position : light.position;
      if (world.roomAt(from) !== room) continue; // les murs arrêtent la lumière
      if (dist2(point.x, point.z, from.x, from.z) <= light.effectiveLightRadius * share) return true;
    }
    return false;
  }

  isLit(point: Vec3, hitId: string, eye: Vec3, sources: LightSource[]): boolean {
    const hit = this.world.find(hitId);
    if (hit && hit.lit && hit.isLight) return true;
    const room = this.world.roomAt(point) ?? this.world.rooms.find((r) => r.contains(point, 0.3)) ?? this.world.currentRoom;
    const visibility = room?.visibility ?? Infinity;
    if (visibility === Infinity || Vec3.distance(eye, point) <= visibility) return true;
    for (const { light, position: from, radius } of sources) {
      const d = Vec3.distance(from, point);
      if (d > radius) continue;
      if (d < 0.05) return true;
      const dir = point.sub(from).div(d);
      const shadow = this.raycaster.cast(from, dir, d);
      // Rien entre la flamme et le point (ou c'est bien ce point qu'elle touche) : éclairé.
      if (!shadow || shadow.entityId === light.id || (shadow.entityId === hitId && shadow.distance >= d - 0.06)) return true;
    }
    return false;
  }

  /** Marque, pour chaque rayon de la rétine, si le point touché est éclairé. */
  mark(retina: Retina): void {
    const sources = this.sources();
    const lit = new Array<boolean>(retina.count).fill(false);
    for (let i = 0; i < retina.count; i++) {
      const h = retina.hits[i];
      if (h) lit[i] = this.isLit(retina.origin.add(retina.directions[i].scale(h.distance)), h.entityId, retina.origin, sources);
    }
    retina.lit = lit;
  }
}
