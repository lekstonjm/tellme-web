/**
 * Format JSON d'un monde (celui de l'éditeur). Lisible et diffable : seuls les champs qui diffèrent
 * des valeurs par défaut sont écrits ; les vecteurs sont des tableaux [x, y, z].
 */
import { Vec3 } from "../math";
import type { NoticePriority } from "../simulation/simulation";
import type { Quest, TriggerDef } from "../quests/quests";
import { WorldClock } from "./clock";
import { Entity, type Placement, type TraitName, Traits, traitNames } from "./entity";
import { type Part, hollowBox } from "./part";
import { Room, WorldState } from "./worldState";

export type V3 = [number, number, number];

export interface RoomJson {
  id: string; name: string; feminine?: boolean; min: V3; max: V3;
  description?: string; visibility?: number | null; ambientLines?: string[];
}

export interface PartJson { name: string; offset: V3; size: V3; hinge?: { pivot: V3; axis: V3; angle: number } }

export interface EntityJson {
  id: string; name: string; feminine?: boolean; aliases?: string[]; description?: string; material?: string;
  traits?: TraitName[]; position: V3; size: V3; placement?: Placement; parentId?: string;
  isOpen?: boolean; isLocked?: boolean; keyId?: string; openPosition?: V3; openSize?: V3;
  lightRadius?: number; lit?: boolean; fuel?: number; fuelCapacity?: number; oil?: number; matchCount?: number;
  readableText?: string; code?: string; dialValue?: string; dialSolution?: string;
  roomA?: string; roomB?: string;
  /** Forme prédéfinie (« hollowBox » : boîte creuse à couvercle), recalculée d'après la taille. */
  shape?: "hollowBox";
  parts?: PartJson[];
}

export interface TriggerJson {
  id: string; on?: string; subject?: string; object?: string; message?: string; questId?: string; setQuestStatus?: string;
  once?: boolean; unlockId?: string; openId?: string; ending?: string; revealId?: string; revealAt?: V3;
  atSeconds?: number; soundPosition?: V3; onomatopoeia?: string; loudness?: number; priority?: number;
}

export interface WorldJson {
  format: "tellme-world";
  version: 1;
  title?: string;
  clock?: { startMinutes?: number; dawnSeconds?: number | null };
  dawnText?: string;
  player: { position: V3; yaw: number };
  safeSpot?: V3 | null;
  rooms: RoomJson[];
  entities: EntityJson[];
  quests: Quest[];
  triggers: TriggerJson[];
}

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const arr = (v: Vec3): V3 => [r6(v.x), r6(v.y), r6(v.z)];
const vec = (a: readonly number[]): Vec3 => new Vec3(a[0] ?? 0, a[1] ?? 0, a[2] ?? 0);

function partJson(p: Part): PartJson {
  const j: PartJson = { name: p.name, offset: arr(p.offset), size: arr(p.size) };
  if (p.hinge) j.hinge = { pivot: arr(p.hinge.pivot), axis: arr(p.hinge.axis), angle: r6(p.hinge.angle) };
  return j;
}

function sameParts(a: Part[], b: Part[]): boolean {
  return JSON.stringify(a.map(partJson)) === JSON.stringify(b.map(partJson));
}

export function entityToJson(e: Entity): EntityJson {
  const closedPos = e.closedPosition, closedSize = e.closedSize;
  const j: EntityJson = { id: e.id, name: e.name, position: arr(closedPos), size: arr(closedSize) };
  if (e.feminine) j.feminine = true;
  if (e.aliases.length) j.aliases = [...e.aliases];
  if (e.description) j.description = e.description;
  if (e.material) j.material = e.material;
  const traits = traitNames.filter((t) => (e.traits & Traits[t]) !== 0);
  if (traits.length) j.traits = traits;
  if (e.placement !== "free") j.placement = e.placement;
  if (e.parentId) j.parentId = e.parentId;
  if (e.isOpen) j.isOpen = true;
  if (e.isLocked) j.isLocked = true;
  if (e.keyId) j.keyId = e.keyId;
  if (e.openPosition) j.openPosition = arr(e.openPosition);
  if (e.openSize) j.openSize = arr(e.openSize);
  if (e.lightRadius) j.lightRadius = e.lightRadius;
  if (e.lit) j.lit = true;
  if (e.fuel != null) j.fuel = e.fuel;
  if (e.fuelCapacity) j.fuelCapacity = e.fuelCapacity;
  if (e.oil != null) j.oil = e.oil;
  if (e.matchCount != null) j.matchCount = e.matchCount;
  if (e.readableText) j.readableText = e.readableText;
  if (e.code) j.code = e.code;
  if (e.dialValue) j.dialValue = e.dialValue;
  if (e.dialSolution) j.dialSolution = e.dialSolution;
  if (e.roomA) j.roomA = e.roomA;
  if (e.roomB) j.roomB = e.roomB;
  if (e.parts.length) {
    if (sameParts(e.parts, hollowBox(closedSize))) j.shape = "hollowBox";
    else j.parts = e.parts.map(partJson);
  }
  return j;
}

export function entityFromJson(j: EntityJson): Entity {
  const traits = (j.traits ?? []).reduce((t, name) => t | (Traits[name] ?? 0), 0);
  const e = new Entity({
    id: j.id, name: j.name, feminine: j.feminine ?? false, aliases: j.aliases ?? [], description: j.description ?? "",
    material: j.material ?? "", traits, position: vec(j.position), size: vec(j.size),
    placement: j.placement ?? "free", parentId: j.parentId ?? null,
    isLocked: j.isLocked ?? false, keyId: j.keyId ?? null,
    openPosition: j.openPosition ? vec(j.openPosition) : null, openSize: j.openSize ? vec(j.openSize) : null,
    lightRadius: j.lightRadius ?? 0, lit: j.lit ?? false, fuel: j.fuel ?? null, fuelCapacity: j.fuelCapacity ?? 0,
    oil: j.oil ?? null, matchCount: j.matchCount ?? null, readableText: j.readableText ?? null, code: j.code ?? null,
    dialValue: j.dialValue ?? null, dialSolution: j.dialSolution ?? null, roomA: j.roomA ?? null, roomB: j.roomB ?? null,
  });
  if (j.shape === "hollowBox") e.parts.push(...hollowBox(e.size));
  else if (j.parts)
    e.parts.push(...j.parts.map((p) => ({
      name: p.name, offset: vec(p.offset), size: vec(p.size),
      hinge: p.hinge ? { pivot: vec(p.hinge.pivot), axis: vec(p.hinge.axis), angle: p.hinge.angle } : undefined,
    })));
  if (j.isOpen) e.setOpen(true);
  return e;
}

function triggerToJson(t: TriggerDef): TriggerJson {
  const j: Record<string, unknown> = { id: t.id };
  for (const [k, value] of Object.entries(t)) {
    if (k === "id" || k === "fired" || value === null || value === undefined) continue;
    j[k] = value instanceof Vec3 ? arr(value) : value;
  }
  return j as unknown as TriggerJson;
}

function triggerFromJson(j: TriggerJson): TriggerDef {
  return {
    ...(j as object),
    revealAt: j.revealAt ? vec(j.revealAt) : null,
    soundPosition: j.soundPosition ? vec(j.soundPosition) : null,
    priority: j.priority as NoticePriority | undefined,
  } as TriggerDef;
}

/** Le monde dans son état actuel, au format JSON (objet). */
export function worldToJsonObject(w: WorldState, title?: string): WorldJson {
  return {
    format: "tellme-world",
    version: 1,
    ...(title ? { title } : {}),
    clock: { startMinutes: w.clock.startMinutes, dawnSeconds: w.clock.dawnSeconds },
    dawnText: w.dawnText,
    player: { position: arr(w.player.position), yaw: r6(w.player.yaw) },
    safeSpot: w.safeSpot ? arr(w.safeSpot) : null,
    rooms: w.rooms.map((r) => {
      const j: RoomJson = { id: r.id, name: r.name, min: arr(r.min), max: arr(r.max) };
      if (r.feminine) j.feminine = true;
      if (r.description) j.description = r.description;
      // Infini (pièce éclairée) n'existe pas en JSON : null.
      j.visibility = Number.isFinite(r.visibility) ? r.visibility : null;
      if (r.ambientLines.length) j.ambientLines = [...r.ambientLines];
      return j;
    }),
    entities: w.allEntities.map(entityToJson),
    quests: w.quests.all.map((q) => ({ ...q })),
    triggers: w.triggers.map(triggerToJson),
  };
}

export function worldToJson(w: WorldState, title?: string): string {
  return JSON.stringify(worldToJsonObject(w, title), null, 1);
}

export function worldFromJsonObject(j: WorldJson): WorldState {
  if (j.format !== "tellme-world") throw new Error("Ce fichier n'est pas un monde TellMe (format attendu : tellme-world).");
  const w = new WorldState();
  w.clock = new WorldClock({ startMinutes: j.clock?.startMinutes, dawnSeconds: j.clock?.dawnSeconds ?? null });
  if (j.dawnText) w.dawnText = j.dawnText;
  w.player.position = vec(j.player.position);
  w.player.yaw = j.player.yaw;
  w.safeSpot = j.safeSpot ? vec(j.safeSpot) : null;
  for (const r of j.rooms)
    w.rooms.push(new Room({
      id: r.id, name: r.name, feminine: r.feminine, min: vec(r.min), max: vec(r.max), description: r.description,
      visibility: r.visibility == null ? Infinity : r.visibility, ambientLines: r.ambientLines ? [...r.ambientLines] : [],
    }));
  for (const e of j.entities) w.add(entityFromJson(e));
  for (const q of j.quests) w.quests.all.push({ ...q });
  for (const t of j.triggers) w.triggers.push(triggerFromJson(t));
  return w;
}

export function worldFromJson(text: string): WorldState {
  return worldFromJsonObject(JSON.parse(text) as WorldJson);
}
