import { Vec3 } from "../math";
import { QuestLog, type TriggerDef } from "../quests/quests";
import { WorldClock } from "./clock";
import { type Entity, Traits } from "./entity";
import type { Sound } from "./sound";

export interface RoomInit {
  id: string;
  name: string;
  feminine?: boolean;
  min: Vec3;
  max: Vec3;
  description?: string;
  visibility?: number;
  ambientLines?: string[];
}

export class Room {
  readonly id: string;
  readonly name: string;
  readonly feminine: boolean;
  readonly min: Vec3;
  readonly max: Vec3;
  readonly description: string;
  /**
   * Jusqu'où l'on distingue les choses sans lampe, en mètres : infini dans une pièce éclairée,
   * quelques mètres dans la pénombre, 0 dans le noir complet.
   */
  readonly visibility: number;
  /** Phrases d'atmosphère dites de temps en temps quand le joueur attend dans cette pièce. */
  readonly ambientLines: string[];

  constructor(init: RoomInit) {
    this.id = init.id;
    this.name = init.name;
    this.feminine = init.feminine ?? false;
    this.min = init.min;
    this.max = init.max;
    this.description = init.description ?? "";
    this.visibility = init.visibility ?? Infinity;
    this.ambientLines = init.ambientLines ?? [];
  }

  contains(p: Vec3, margin = 0): boolean {
    return p.x >= this.min.x - margin && p.x <= this.max.x + margin && p.z >= this.min.z - margin && p.z <= this.max.z + margin;
  }

  /** « l'atelier », « la cuisine », « le couloir ». */
  get definite(): string {
    return "aeiouyhéèêàâîôû".includes(this.name[0].toLowerCase()) ? "l'" + this.name : (this.feminine ? "la " : "le ") + this.name;
  }
}

export class Player {
  /** Position des pieds. */
  position: Vec3 = Vec3.zero;
  /** Rotation autour de Y, en radians. 0 = regarde vers -Z (nord). */
  yaw = 0;
  eyeHeight = 1.6;
  reach = 1.2;

  get eye(): Vec3 { return this.position.add(new Vec3(0, this.eyeHeight, 0)); }
  get forward(): Vec3 { return new Vec3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }
  get right(): Vec3 { return new Vec3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)); }
}

/** L'état complet et autoritaire du monde. Le LLM ne fait que le décrire. */
export class WorldState {
  readonly entities = new Map<string, Entity>();
  readonly rooms: Room[] = [];
  readonly player = new Player();
  readonly quests = new QuestLog();
  readonly triggers: TriggerDef[] = [];
  turn = 0;
  clock = new WorldClock();
  /** Où l'on reprend connaissance après avoir été attrapé (null : la position de départ du joueur). */
  safeSpot: Vec3 | null = null;
  /** La partie est finie : « victoire » (évadé), « aube » (trop tard)… Null tant qu'on joue. */
  ending: string | null = null;
  /** Ce qu'on raconte quand l'aube arrive avant que le joueur ne soit sorti. */
  dawnText = "L'aube se lève. Trop tard.";
  /** Sons émis depuis le dernier pas de temps : entendus puis effacés par le jeu. */
  readonly sounds: Sound[] = [];

  add(e: Entity): Entity {
    this.entities.set(e.id, e);
    return e;
  }

  get(id: string): Entity {
    const e = this.entities.get(id);
    if (!e) throw new Error(`Entité inconnue : ${id}`);
    return e;
  }

  find(id: string | null | undefined): Entity | null {
    return id != null ? this.entities.get(id) ?? null : null;
  }

  get allEntities(): Entity[] { return [...this.entities.values()]; }

  roomAt(p: Vec3): Room | null { return this.rooms.find((r) => r.contains(p)) ?? null; }
  get currentRoom(): Room | null { return this.roomAt(this.player.position); }

  /** L'entité fait-elle partie de cette pièce ? (une porte appartient à ses deux pièces) */
  isInRoom(e: Entity, room: Room): boolean {
    if (e.has(Traits.Door)) return e.roomA === room.id || e.roomB === room.id;
    let anchor = e;
    for (let i = 0; i < 16 && anchor.parentId != null; i++) {
      const parent = this.find(anchor.parentId);
      if (!parent) break;
      anchor = parent;
    }
    if (anchor.placement === "carried") return true;
    return room.contains(anchor.position, 0.2);
  }

  get carried(): Entity[] { return this.allEntities.filter((e) => e.placement === "carried"); }

  childrenOf(parent: Entity, placement?: Entity["placement"]): Entity[] {
    return this.allEntities.filter((e) => e.parentId === parent.id && (placement === undefined || e.placement === placement));
  }

  /** L'entité est-elle physiquement dans le monde (pas portée par le joueur, ni rangée dans un objet porté) ? */
  isPresent(e: Entity): boolean { return !this.isCarriedByPlayer(e); }

  /** Peut-on l'atteindre avec la main : présente et pas enfermée dans un contenant fermé ? */
  isAccessible(e: Entity): boolean {
    let current = e;
    for (let guard = 0; guard < 16; guard++) {
      if (current.placement === "carried") return false;
      if (current.placement === "in") {
        const parent = this.find(current.parentId);
        if (!parent || !parent.isOpen) return false;
        current = parent;
        continue;
      }
      if (current.placement === "on") {
        const parent = this.find(current.parentId);
        if (!parent) return false;
        current = parent;
        continue;
      }
      return true;
    }
    return false;
  }

  /** Le joueur porte-t-il l'entité (directement ou dans un objet porté) ? */
  isCarriedByPlayer(e: Entity): boolean {
    let current = e;
    for (let guard = 0; guard < 16; guard++) {
      if (current.placement === "carried") return true;
      if (current.parentId == null) return false;
      const parent = this.find(current.parentId);
      if (!parent) return false;
      current = parent;
    }
    return false;
  }

  /** Déplace une entité et tout ce qui est posé dessus ou rangé dedans. */
  moveWithChildren(e: Entity, delta: Vec3): void {
    e.position = e.position.add(delta);
    for (const child of this.childrenOf(e)) this.moveWithChildren(child, delta);
  }

  /** Entités qui ont un corps dans le monde (collisions et rayons), y compris le contenu des contenants. */
  get solids(): Entity[] { return this.allEntities.filter((e) => this.isPresent(e)); }

  /** Le contenant fermé qui enferme cette entité, s'il y en a un. */
  enclosingClosedContainer(e: Entity): Entity | null {
    let current = e;
    for (let guard = 0; guard < 16 && current.parentId != null; guard++) {
      const parent = this.find(current.parentId);
      if (!parent) return null;
      if (current.placement === "in" && !parent.isOpen) return parent;
      current = parent;
    }
    return null;
  }
}
