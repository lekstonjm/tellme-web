import { Vec3 } from "../math";
import type { MemoryEntry, PerceptionMemory } from "../perception/analyzer";
import type { QuestStatus } from "../quests/quests";
import { type Placement, Traits } from "../world/entity";
import type { WorldState } from "../world/worldState";

export interface EntitySave {
  id: string;
  position: number[];
  placement: Placement;
  parentId: string | null;
  isOpen: boolean;
  isLocked: boolean;
  lit: boolean;
  fuel: number | null;
  oil: number | null;
  matchCount: number | null;
  dialValue: string | null;
}

/**
 * Une partie sauvegardée : seulement ce qui change en jouant (positions, états, horloge, quêtes, mémoire).
 * Le monde lui-même est reconstruit, puis la sauvegarde y est rejouée : une mise à jour du jeu
 * ne casse donc pas les parties en cours.
 */
export class SaveData {
  version = 1;
  clock = 0;
  turn = 0;
  player: number[] = [0, 0, 0];
  yaw = 0;
  entities: EntitySave[] = [];
  quests: Record<string, QuestStatus> = {};
  firedTriggers: string[] = [];
  visited: string[] = [];
  memory: MemoryEntry[] = [];

  toJson(): string { return JSON.stringify(this); }

  static fromJson(json: string): SaveData | null {
    try {
      const raw = JSON.parse(json);
      if (!raw || typeof raw !== "object") return null;
      return Object.assign(new SaveData(), raw);
    } catch {
      return null;
    }
  }

  /** Instantané de la partie. */
  static capture(world: WorldState, memory: PerceptionMemory, visited: Iterable<string>): SaveData {
    const s = new SaveData();
    s.clock = world.clock.seconds;
    s.turn = world.turn;
    s.player = world.player.position.toArray();
    s.yaw = world.player.yaw;
    s.entities = world.allEntities.filter((e) => !e.has(Traits.Scenery)).map((e) => ({
      id: e.id, position: e.position.toArray(), placement: e.placement, parentId: e.parentId,
      isOpen: e.isOpen, isLocked: e.isLocked, lit: e.lit, fuel: e.fuel, oil: e.oil,
      matchCount: e.matchCount, dialValue: e.dialValue,
    }));
    for (const q of world.quests.all) s.quests[q.id] = q.status;
    s.firedTriggers = world.triggers.filter((t) => t.fired).map((t) => t.id);
    s.visited = [...visited];
    s.memory = memory.all.map((m) => ({ ...m }));
    return s;
  }

  /** Rejoue la sauvegarde sur un monde fraîchement construit. */
  applyTo(world: WorldState, memory: PerceptionMemory): void {
    world.clock.seconds = this.clock;
    world.turn = this.turn;
    world.player.position = Vec3.fromArray(this.player);
    world.player.yaw = this.yaw;
    for (const s of this.entities) {
      const e = world.find(s.id);
      if (!e) continue; // retirée du jeu depuis : on l'ignore
      e.setOpen(s.isOpen); // une porte place elle-même son battant
      if (!e.has(Traits.Door)) e.position = Vec3.fromArray(s.position);
      e.placement = s.placement;
      e.parentId = s.parentId;
      e.isLocked = s.isLocked;
      e.lit = s.lit;
      e.fuel = s.fuel;
      e.oil = s.oil;
      e.matchCount = s.matchCount;
      e.dialValue = s.dialValue;
    }
    for (const q of world.quests.all) {
      const status = this.quests[q.id];
      if (status !== undefined) q.status = status;
    }
    const fired = new Set(this.firedTriggers);
    for (const t of world.triggers) t.fired = fired.has(t.id);
    world.ending = world.triggers.find((t) => t.fired && t.ending != null)?.ending ?? (world.clock.isDawn ? "aube" : null);
    memory.restore(this.memory);
  }
}
