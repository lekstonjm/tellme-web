import { Vec3 } from "../math";
import { Traits } from "../world/entity";
import { relativeAzimuth } from "../world/geometry";
import type { Sound } from "../world/sound";
import { capitalize } from "../world/text";
import type { Room, WorldState } from "../world/worldState";

/** Ce que le joueur entend d'un son : d'où il vient et avec quelle force. */
export class Heard {
  constructor(readonly sound: Sound, readonly level: number, readonly where: string, readonly strength: "faible" | "net" | "fort") {}

  /**
   * Le récit d'un son, aussi court que possible : l'onomatopée, ce que c'est en deux mots, d'où ça vient.
   * « Frrt… frrt… Des pas traînants — derrière la porte. »
   */
  get sentence(): string {
    const what = capitalize(this.sound.description);
    const head = this.sound.onomatopoeia ? `${this.sound.onomatopoeia} ${what}` : what;
    const where = this.strength === "faible" ? `${this.where}, à peine audible` : this.where;
    return `${head} — ${where}${this.strength === "fort" ? " !" : "."}`;
  }

  /** Pour ne pas redire le même son : la même source, aussi fort, au même endroit. */
  get key(): string { return `son:${this.sound.sourceId ?? this.sound.description}:${this.strength}:${this.where}`; }
}

/**
 * L'ouïe. Le son s'atténue avec la distance (−6 dB à chaque doublement), et en traversant les portes :
 * −6 dB par porte ouverte, −15 dB par porte fermée ; −20 dB à travers un mur ou un plafond.
 * En dessous du seuil d'audition, on n'entend rien.
 */
export const Hearing = {
  threshold: 12,

  /** Niveau (dB) d'un son à un autre endroit que le joueur (une créature qui écoute), portes comprises. */
  levelAt(world: WorldState, sound: Sound, listener: Vec3): number {
    const distance = Math.max(1, Vec3.distance(listener, sound.position));
    const level = sound.loudness - 20 * Math.log10(distance);
    const here = world.roomAt(listener), there = world.roomAt(sound.position);
    if (!here || !there) return level - 20;
    if (here === there && otherFloor(here, sound.position) !== 0) return level - 20;
    if (here === there) return level;
    const loss = doorLoss(world, here, there);
    return loss ? level - loss.db : level - 20;
  },

  hear(world: WorldState, sound: Sound): Heard | null {
    const player = world.player;
    const ear = player.position.add(new Vec3(0, player.eyeHeight, 0));
    const distance = Math.max(1, Vec3.distance(ear, sound.position));
    let level = sound.loudness - 20 * Math.log10(distance);
    const here = world.currentRoom, there = world.roomAt(sound.position);
    let where: string;
    const floor = here && there === here ? otherFloor(here, sound.position) : 0;
    const loss = here && there && there !== here ? doorLoss(world, here, there) : null;
    if (here && there === here && floor !== 0) {
      // Au-dessus du plafond ou sous le plancher de la pièce : un autre étage, à travers lui.
      level -= 20;
      where = floor > 0 ? "à l'étage" : "sous tes pieds";
    } else if (here && there === here) {
      where = direction(world, sound.position);
    } else if (loss) {
      level -= loss.db;
      where = loss.doors === 1 ? "derrière la porte" : "plus loin dans la maison";
    } else {
      level -= 20;
      const dy = sound.position.y - ear.y;
      where = dy > 1.5 ? "à l'étage" : dy < -2.5 ? "sous tes pieds" : "derrière le mur";
    }
    if (level < Hearing.threshold) return null;
    const strength = level < Hearing.threshold + 8 ? "faible" : level > 45 ? "fort" : "net";
    return new Heard(sound, level, where, strength);
  },
};

/** +1 : au-dessus du plafond de la pièce ; -1 : sous son plancher ; 0 : dans la pièce. */
function otherFloor(room: Room, position: Vec3): number {
  return position.y > room.max.y + 0.05 ? 1 : position.y < room.min.y - 0.5 ? -1 : 0;
}

function direction(world: WorldState, position: Vec3): string {
  const player = world.player;
  const azimuth = (relativeAzimuth(player, position) * 180) / Math.PI;
  const a = Math.abs(azimuth);
  const side = azimuth > 0 ? "sur ta droite" : "sur ta gauche";
  if (position.y - player.position.y > 2.5) return "au-dessus de toi";
  if (a > 135) return "derrière toi";
  if (a > 45) return side;
  return "devant toi";
}

/** Atténuation par les portes, par le chemin le moins coûteux de pièce en pièce (null : pièces non reliées). */
function doorLoss(world: WorldState, from: Room, to: Room): { db: number; doors: number } | null {
  const best = new Map<Room, { db: number; doors: number }>([[from, { db: 0, doors: 0 }]]);
  const queue: Room[] = [from];
  const doors = world.allEntities.filter((d) => d.has(Traits.Door));
  while (queue.length > 0) {
    queue.sort((a, b) => best.get(a)!.db - best.get(b)!.db);
    const room = queue.shift()!;
    for (const door of doors) {
      const otherId = door.roomA === room.id ? door.roomB : door.roomB === room.id ? door.roomA : null;
      const other = world.rooms.find((r) => r.id === otherId);
      if (!other) continue;
      const cost = { db: best.get(room)!.db + (door.isOpen ? 6 : 15), doors: best.get(room)!.doors + 1 };
      const known = best.get(other);
      if (known && known.db <= cost.db) continue;
      best.set(other, cost);
      queue.push(other);
    }
  }
  return best.get(to) ?? null;
}
