import { Vec3, clamp, dist2, ieeeRemainder, roundAway } from "../math";
import { Lighting } from "../perception/lighting";
import { PerceptionAnalyzer } from "../perception/analyzer";
import { gameEvent } from "../quests/quests";
import { Entity, Traits } from "../world/entity";
import { horizontalDistance, overlaps, overlapsXZ } from "../world/geometry";
import { type NavBlock, Navigation, type Route } from "../world/navigation";
import { agree, capitalize, definite, indefinite, joinList, normalize, ofDefinite, toDefinite, wordsToDigits } from "../world/text";
import type { Room, WorldState } from "../world/worldState";
import { ActionResult, type GameAction, type Verb } from "./action";

/** Marche : 1,2 m/s, le pas d'une personne prudente dans une maison obscure. */
export const walkSpeed = 1.2;

const cardinals = [new Vec3(0, 0, -1), new Vec3(0, 0, 1), new Vec3(1, 0, 0), new Vec3(-1, 0, 0)];

/** L'orientation cardinale la plus proche (nord, sud, est, ouest). */
export function snap(yaw: number): number {
  return ieeeRemainder(Math.round(yaw / (Math.PI / 2)) * (Math.PI / 2), 2 * Math.PI);
}
const yawOf = (dir: Vec3) => Math.atan2(-dir.x, -dir.z);
const axis = (v: Vec3) => (Math.abs(v.x) > Math.abs(v.z) ? new Vec3(Math.sign(v.x), 0, 0) : new Vec3(0, 0, v.z >= 0 ? 1 : -1));
const flat = (a: Vec3, b: Vec3) => dist2(a.x, a.z, b.x, b.z);
function routeLength(from: Vec3, route: Route): number {
  let length = 0;
  for (const p of route.points) { length += flat(from, p); from = p; }
  return length;
}

/** Durée propre d'une action réussie (un échec coûte une seconde : on a essayé). */
function baseDuration(verb: Verb, success: boolean): number {
  if (!success) return 1;
  switch (verb) {
    case "Look": return 3;
    case "Examine": return 4;
    case "Turn": return 1;
    case "Take": case "Drop": case "Open": case "Close": return 2;
    case "PutOn": case "PutIn": case "Unlock": return 3;
    case "Push": return 4;
    case "Enter": return 2;
    case "Light": return 4;
    case "Extinguish": return 1;
    case "Fill": return 6;
    case "Read": return 8;
    case "EnterCode": return 5;
    case "SetDial": return 5;
    default: return 0;
  }
}

/** Résultat d'une résolution de cible : l'entité, ou l'échec à renvoyer. */
type Resolved = { e: Entity; fail?: undefined } | { e?: undefined; fail: ActionResult };

/**
 * Applique une action au monde, ou la refuse. C'est ici que vivent les règles :
 * le LLM peut proposer n'importe quoi, seule la simulation décide.
 */
export class ActionResolver {
  /** canReference : le joueur peut-il désigner cette entité (vue ou connue) ? */
  constructor(private readonly world: WorldState, private readonly canReference: (e: Entity) => boolean) {}

  private get P() { return this.world.player; }

  apply(a: GameAction): ActionResult {
    if (a.parserMessage) {
      const parserFail = ActionResult.fail(a.parserMessage);
      parserFail.system = true; // réponse directe, sans passer par le narrateur
      return parserFail;
    }
    const result = this.dispatch(a);
    // Une même phrase deux fois dans un tour : une seule.
    const distinct = [...new Set(result.outcomes)];
    result.outcomes.length = 0;
    result.outcomes.push(...distinct);
    // Les bruits que fait le joueur (il le sait ; une créature, elle, peut les entendre).
    for (const n of result.noises) this.world.sounds.push({ position: n.where, loudness: n.loudness, description: n.what, byPlayer: true });
    // Le temps que prend l'action (la marche s'y est déjà ajoutée, voir walk et step).
    if (!result.system) result.duration += baseDuration(a.verb, result.success);
    // Ce qui a bougé (porte ouverte, objet poussé) ne doit pas laisser le joueur coincé dedans.
    if (!this.isFree(this.P.position)) {
      const free = new Navigation(this.world).nearestWalkable(this.P.position, 1.0);
      if (free) this.P.position = new Vec3(free.x, this.P.position.y, free.z);
    }
    return result;
  }

  private dispatch(a: GameAction): ActionResult {
    switch (a.verb) {
      case "Look": return ActionResult.ok({ fullLook: true });
      case "Examine": return this.examine(a);
      case "GoTo": return this.goTo(a);
      case "Turn": return this.turn(a);
      case "Step": return this.step(a.backward ?? false);
      case "Take": return this.take(a);
      case "Drop": return this.drop(a);
      case "PutOn": return this.put(a, "on");
      case "PutIn": return this.put(a, "in");
      case "Open": return this.open(a);
      case "Close": return this.close(a);
      case "Unlock": return this.unlock(a, true);
      case "Push": return this.push(a);
      case "Enter": return this.enter(a);
      case "Inventory": return this.inventory();
      case "Quests": return this.questsList();
      case "Help": return ActionResolver.help();
      case "Quit": return ActionResult.ok({ quit: true, system: true });
      case "Wait": return this.wait(a);
      case "Light": return this.light(a);
      case "Extinguish": return this.extinguish(a);
      case "Fill": return this.fill(a);
      case "Read": return this.read(a);
      case "EnterCode": return this.enterCode(a);
      case "SetDial": return this.setDial(a);
      default: return ActionResolver.unknown();
    }
  }

  // ---------- Résolution des cibles ----------

  private resolve(id: string | null | undefined, missing = "Il faut préciser sur quoi agir."): Resolved {
    if (id == null) return { fail: ActionResult.fail(missing) };
    const e = this.world.find(id);
    if (!e || !(this.world.isCarriedByPlayer(e) || (this.world.isPresent(e) && this.canReference(e))))
      return { fail: ActionResult.fail("Tu ne vois rien de tel ici.") };
    return { e };
  }

  /**
   * S'approche de l'entité si elle est hors de portée, en marchant : il faut un chemin praticable
   * (sol sous les pieds, pas d'obstacle), éventuellement par des portes. Sinon, dit ce qui bloque.
   */
  private ensureReach(e: Entity, result: ActionResult): ActionResult | null {
    const P = this.P;
    if (this.world.isCarriedByPlayer(e)) return null;
    // La portée se mesure jusqu'à la chose elle-même (la boîte), pas jusqu'au meuble qui la porte.
    if (horizontalDistance(P.position, e) <= P.reach) { this.face(e); return null; }

    const anchor = this.root(e);
    // D'abord : se placer dans l'axe de la chose, face à elle.
    if (this.centeredApproach(e, result)) {
      result.outcomes.push(`Tu t'approches ${ofDefinite(anchor)}.`);
      return null;
    }
    const reach = P.reach - 0.05;
    const within = (d: number) => (p: Vec3) => horizontalDistance(p, e) <= d && this.world.roomAt(p) != null;
    let nav = new Navigation(this.world);
    // On s'approche tout près (pour se pencher, voir dedans), sinon juste à portée de main.
    const comfort = Math.min(reach, 0.75);
    let route = nav.findPath(P.position, within(comfort), e.position, comfort) ?? nav.findPath(P.position, within(reach), e.position, reach);
    // Une porte fermée sur le chemin : on l'ouvre en passant (si elle n'est pas verrouillée, ou si on a la clé).
    for (let attempt = 0; route == null && attempt < 3; attempt++) {
      const door = nav.findPath(P.position, within(reach), e.position, reach,
        (k, by) => k === "obstacle" && by != null && this.canOpenOnTheWay(by))?.crossed.find((d) => this.canOpenOnTheWay(d));
      if (!door) break;
      const blocked = this.openOnTheWay(door, result);
      if (blocked) return blocked;
      if (this.centeredApproach(e, result)) {
        result.outcomes.push(`Tu t'approches ${ofDefinite(anchor)}.`);
        return null;
      }
      nav = new Navigation(this.world);
      route = nav.findPath(P.position, within(comfort), e.position, comfort) ?? nav.findPath(P.position, within(reach), e.position, reach);
    }
    if (!route) return ActionResult.fail(this.whyUnreachable(nav, e, within(reach), reach));

    this.walk(route, result);
    this.face(e);
    result.outcomes.push(`Tu t'approches ${ofDefinite(anchor)}.`);
    result.viewChanged = true;
    if (horizontalDistance(P.position, e) > P.reach) {
      result.success = false;
      result.outcomes.push(`Tu n'arrives pas à atteindre ${definite(e)}.`);
      return result;
    }
    return null;
  }

  /** Suit le chemin : on arrive au bout, en franchissant au besoin des portes (et en changeant de pièce). */
  private walk(route: Route, result: ActionResult): void {
    const P = this.P;
    const before = this.world.currentRoom;
    for (const door of this.world.allEntities) {
      if (!door.has(Traits.Door) || !door.isOpen) continue;
      const c = door.closedPosition;
      const half = door.closedSize.scale(0.5).add(new Vec3(0.05, 0.05, 0.05));
      if (route.points.some((p) => Math.abs(p.x - c.x) <= half.x && Math.abs(p.z - c.z) <= half.z))
        result.outcomes.push(`Tu franchis ${definite(door)}.`);
    }
    // Au-dessus d'un gouffre, on marchait forcément sur quelque chose posé en travers.
    for (const chasm of this.world.allEntities) {
      if (!chasm.has(Traits.Chasm)) continue;
      const cmin = chasm.min, cmax = chasm.max;
      const over = route.points.find((p) => p.x > cmin.x && p.x < cmax.x && p.z > cmin.z && p.z < cmax.z);
      if (!over) continue;
      const bridge = this.world.solids.find((o) => !o.has(Traits.Chasm) && !o.has(Traits.Scenery) &&
        over.x > o.min.x && over.x < o.max.x && over.z > o.min.z && over.z < o.max.z);
      result.outcomes.push(bridge ? `Tu traverses ${definite(chasm)} sur ${definite(bridge)}.` : `Tu traverses ${definite(chasm)}.`);
    }
    const length = routeLength(P.position, route);
    result.duration += length / walkSpeed;
    if (length > 0.5) result.noises.push({ where: P.position, loudness: 30, what: "des pas sur le plancher" });
    P.position = new Vec3(route.end.x, P.position.y, route.end.z);
    result.viewChanged = true;
    this.checkRoomChange(before, result);
  }

  /** Une porte fermée qu'on peut ouvrir sans s'arrêter : pas verrouillée, ou on a la clé sur soi. */
  private canOpenOnTheWay(door: Entity): boolean {
    if (!door.has(Traits.Door) || door.isOpen) return false;
    if (!door.isLocked) return true;
    const key = this.world.find(door.keyId);
    return key != null && this.world.isCarriedByPlayer(key);
  }

  /**
   * Rejoint une porte fermée (de ce côté-ci) et l'ouvre, en la déverrouillant au besoin : le joueur qui dit
   * « va dans le couloir » ou « va vers la lampe » n'a pas à penser à la poignée. Null si c'est fait.
   */
  private openOnTheWay(door: Entity, r: ActionResult): ActionResult | null {
    const blocked = this.walkToDoorway(door, r);
    if (blocked) return blocked;
    const key = this.world.find(door.keyId);
    if (door.isLocked && key) {
      door.isLocked = false;
      r.outcomes.push(`Tu déverrouilles ${definite(door)} avec ${definite(key)}.`);
      r.events.push(gameEvent("Unlocked", door.id, key.id));
    }
    door.setOpen(true);
    r.noises.push({ where: door.position, loudness: 55, what: "une porte qui grince" });
    r.outcomes.push(`Tu ouvres ${definite(door)}.`);
    r.events.push(gameEvent("Opened", door.id));
    r.duration += 1.5;
    r.viewChanged = true;
    return null;
  }

  /**
   * Rejoint l'embrasure d'une porte, de ce côté-ci (et non le battant, rabattu contre le mur quand elle est ouverte),
   * et se tourne vers le passage. Null si c'est fait.
   */
  private walkToDoorway(door: Entity, r: ActionResult, distance = 1.0): ActionResult | null {
    const P = this.P;
    const here = this.world.currentRoom;
    const doorway = door.closedPosition;
    // Bien en face du passage, dans son axe, à la distance voulue : on le franchit ensuite tout droit.
    const size = door.closedSize;
    const roomCenter = here ? here.min.add(here.max).scale(0.5) : P.position;
    const normal = size.x < size.z
      ? new Vec3(roomCenter.x >= doorway.x ? 1 : -1, 0, 0)
      : new Vec3(0, 0, roomCenter.z >= doorway.z ? 1 : -1);
    const nav0 = new Navigation(this.world);
    for (const away of [distance, distance - 0.2, distance + 0.2, distance - 0.4]) {
      const spot = new Vec3(doorway.x, P.position.y, doorway.z).add(normal.scale(away));
      if (this.world.roomAt(spot) !== here || !nav0.isWalkable(spot)) continue;
      if (!this.walkTo(nav0, spot, r)) break;
      P.yaw = yawOf(normal.neg());
      r.viewChanged = true;
      return null;
    }
    const near = (p: Vec3) => flat(p, doorway) <= distance && (here == null || this.world.roomAt(p) === here);
    if (!near(P.position)) {
      const nav = new Navigation(this.world);
      const route = nav.findPath(P.position, near, doorway, distance);
      if (!route) return ActionResult.fail(this.whyUnreachable(nav, door, near, distance));
      this.walk(route, r);
    }
    const d = doorway.sub(P.position);
    if (d.x * d.x + d.z * d.z > 1e-4) P.yaw = Math.atan2(-d.x, -d.z);
    r.viewChanged = true;
    return null;
  }

  /** « la porte en chêne (vers le couloir) » : une porte décrite par là où elle mène. */
  private doorLabel(door: Entity): string {
    const here = this.world.currentRoom;
    const otherId = door.roomA === here?.id ? door.roomB : door.roomA;
    const other = this.world.rooms.find((rm) => rm.id === otherId);
    return other ? `${definite(door)} (vers ${other.definite})` : definite(door);
  }

  /**
   * Pas de chemin : on cherche ce qui bloque, en relâchant une contrainte à la fois
   * (porte fermée, puis gouffre, puis objet qu'on pourrait pousser).
   */
  private whyUnreachable(nav: Navigation, e: Entity, goal: (p: Vec3) => boolean, reach: number): string {
    const blocker = (allow: (k: NavBlock, by: Entity | null) => boolean, which: (by: Entity) => boolean) =>
      nav.findPath(this.P.position, goal, e.position, reach, allow)?.crossed.find(which) ?? null;
    const door = blocker((k, by) => k === "obstacle" && by != null && by.has(Traits.Door) && !by.isOpen, (by) => by.has(Traits.Door));
    if (door) return `Pour rejoindre ${definite(e)}, il faudrait passer ${definite(door)}, qui est ${agree(door, "fermé", "fermée")}.`;
    const chasm = blocker((k) => k === "chasm", (by) => by.has(Traits.Chasm));
    if (chasm) return `${capitalize(definite(chasm))} te sépare ${ofDefinite(e)}.`;
    const obstacle = blocker((k, by) => k === "obstacle" && by != null && by.has(Traits.Pushable), (by) => by.has(Traits.Pushable));
    if (obstacle) return `${capitalize(definite(obstacle))} te barre le chemin.`;
    return `Tu ne vois pas comment rejoindre ${definite(e)}.`;
  }

  private root(e: Entity): Entity {
    let current = e;
    for (let i = 0; i < 16 && current.parentId != null; i++) {
      const parent = this.world.find(current.parentId);
      if (!parent) break;
      current = parent;
    }
    return current;
  }

  /** Le corps du joueur peut-il se tenir ici (sol sous les pieds, rien qui gêne) ? */
  private isFree(feet: Vec3): boolean { return new Navigation(this.world).isWalkable(feet); }

  private face(e: Entity): void {
    const d = e.position.sub(this.P.position);
    if (d.x * d.x + d.z * d.z < 1e-4) return;
    const exact = Math.atan2(-d.x, -d.z);
    // Face à un axe cardinal si la chose reste bien devant (à moins de 30°) : les déplacements suivants
    // (« avance », « pousse ») partent alors droit le long d'un axe.
    const snapped = snap(exact);
    this.P.yaw = Math.abs(ieeeRemainder(exact - snapped, 2 * Math.PI)) <= (30 * Math.PI) / 180 ? snapped : exact;
  }

  // ---------- Se placer : axes cardinaux, face aux choses ----------

  /**
   * Distance du centre de `e` au bord de ce qui le porte (ou de lui-même), du côté où se tiendrait quelqu'un
   * qui le regarde dans la direction `facing`.
   */
  private clearance(e: Entity, facing: Vec3, withSupport = true): number {
    const root = withSupport ? this.root(e) : e;
    const min = Vec3.min(root.min, e.min), max = Vec3.max(root.max, e.max);
    if (facing.z < 0) return max.z - e.position.z; // on regarde vers le nord : on se tient au sud
    if (facing.z > 0) return e.position.z - min.z;
    if (facing.x > 0) return e.position.x - min.x;
    return max.x - e.position.x;
  }

  /** Un endroit d'où l'on fait face à `e` le long d'un axe, dans le sens `facing`, à portée de main (null sinon). */
  private spotFacing(nav: Navigation, e: Entity, facing: Vec3, withSupport = true, maxGap = 0.9): Vec3 | null {
    const clear = this.clearance(e, facing, withSupport);
    for (let g = 0.35; g <= maxGap + 0.001; g += 0.1) {
      const spot = new Vec3(e.position.x, this.P.position.y, e.position.z).sub(facing.scale(clear + g));
      if (horizontalDistance(spot, e) > this.P.reach - 0.05) return null;
      if (this.world.roomAt(spot) == null || !nav.isWalkable(spot)) continue;
      return spot;
    }
    return null;
  }

  /** Marche jusqu'à un endroit précis (à une case près), puis s'y place exactement. Renvoie la longueur, ou null. */
  private walkTo(nav: Navigation, spot: Vec3, r: ActionResult): number | null {
    const P = this.P;
    if (flat(P.position, spot) < 0.05) return 0;
    const route = nav.findPath(P.position, (p) => flat(p, spot) <= 0.2, spot, 0.2);
    if (!route) return null;
    const length = routeLength(P.position, route);
    this.walk(route, r);
    const before = this.world.currentRoom;
    P.position = new Vec3(spot.x, P.position.y, spot.z);
    if (this.world.currentRoom !== before) this.checkRoomChange(before, r);
    return length;
  }

  /**
   * S'approcher d'une chose en se plaçant dans son axe, face à elle (le côté le plus court à rejoindre) :
   * elle est droit devant, et « avance », « pousse » partent dans le bon sens. Faux si aucun côté n'est accessible.
   */
  private centeredApproach(e: Entity, r: ActionResult): boolean {
    const P = this.P;
    const nav = new Navigation(this.world);
    let best: { spot: Vec3; facing: Vec3; length: number } | null = null;
    for (const facing of cardinals) {
      const spot = this.spotFacing(nav, e, facing);
      if (!spot) continue;
      if (flat(P.position, spot) < 0.05) { best = { spot, facing, length: 0 }; break; }
      const route = nav.findPath(P.position, (p) => flat(p, spot) <= 0.2, spot, 0.2);
      if (!route) continue;
      const length = routeLength(P.position, route);
      if (!best || length < best.length) best = { spot, facing, length };
    }
    if (!best) return false;
    this.walkTo(nav, best.spot, r);
    P.yaw = yawOf(best.facing);
    r.viewChanged = true;
    return true;
  }

  private checkRoomChange(before: Room | null, r: ActionResult): void {
    const after = this.world.currentRoom;
    if (after && after !== before) {
      r.events.push(gameEvent("EnteredRoom", after.id));
      r.outcomes.push(`Tu entres dans ${after.definite}.`);
    }
  }

  // ---------- Verbes ----------

  private examine(a: GameAction): ActionResult {
    const { e, fail } = this.resolve(a.target, "Examiner quoi ?");
    if (fail) return fail;
    const r = ActionResult.ok({ examinedId: e.id, focusId: e.id });
    // Pour examiner un contenant ou un petit objet, on s'en approche (et on se penchera dessus).
    const small = Math.max(e.size.x, e.size.y, e.size.z) < 0.6;
    if ((e.has(Traits.Container) || small) && !this.world.isCarriedByPlayer(e)) {
      const tooFar = this.ensureReach(e, r);
      if (tooFar) return tooFar;
    }
    r.events.push(gameEvent("Examined", e.id));
    if (e.readableText != null) r.outcomes.push(`Quelque chose est écrit sur ${definite(e)} (on peut le lire).`);
    return r;
  }

  private goTo(a: GameAction): ActionResult {
    const { e, fail } = this.resolve(a.target, "Aller où ?");
    if (fail) return fail;
    if (this.world.isCarriedByPlayer(e)) return ActionResult.fail("Tu l'as déjà sur toi.");
    // Une porte : on va devant le passage, pas vers le battant.
    if (e.has(Traits.Door)) {
      const toDoor = ActionResult.ok({ viewChanged: true });
      const blocked = this.walkToDoorway(e, toDoor, 0.8);
      if (blocked) return blocked;
      toDoor.outcomes.push(`Tu es devant ${this.doorLabel(e)}` + (e.isOpen ? ", ouverte." : `, ${agree(e, "fermé", "fermée")}.`));
      return toDoor;
    }
    const r = ActionResult.ok({ viewChanged: true, focusId: e.id });
    if (horizontalDistance(this.P.position, e) <= this.P.reach) {
      // Déjà tout près : on se met juste bien en face, dans son axe.
      const before = this.P.position;
      if (this.centeredApproach(e, r) && flat(before, this.P.position) > 0.05) r.outcomes.push(`Tu te places face ${toDefinite(e)}.`);
      else {
        this.face(e);
        r.outcomes.push(`Tu es déjà à côté ${ofDefinite(e)}.`);
      }
      return r;
    }
    return this.ensureReach(e, r) ?? r;
  }

  private turn(a: GameAction): ActionResult {
    // On tourne d'un quart de tour à partir de l'axe le plus proche : on reste aligné sur les points cardinaux.
    const y = snap(this.P.yaw);
    const yaw = ({ Left: y + Math.PI / 2, Right: y - Math.PI / 2, Back: y + Math.PI, North: 0, West: Math.PI / 2, South: Math.PI, East: -Math.PI / 2 } as const)[a.direction ?? "North"];
    this.P.yaw = ieeeRemainder(a.direction ? yaw : y, 2 * Math.PI);
    const r = ActionResult.ok({ viewChanged: true });
    r.outcomes.push(a.direction === "Left" ? "Tu tournes à gauche."
      : a.direction === "Right" ? "Tu tournes à droite."
      : a.direction === "Back" ? "Tu fais demi-tour."
      : `Tu te tournes vers ${PerceptionAnalyzer.cardinal(this.P.yaw)}.`);
    return r;
  }

  private step(backward: boolean): ActionResult {
    const P = this.P;
    // On marche le long d'un axe : on se remet d'abord droit (nord, sud, est ou ouest).
    P.yaw = snap(P.yaw);
    const dir = backward ? P.forward.neg() : P.forward;
    const before = this.world.currentRoom;
    const start = P.position;
    const nav = new Navigation(this.world);
    let moved = 0;
    let stop: { kind: NavBlock; by: Entity | null } = { kind: "none", by: null };
    for (let d = 0.25; d <= 1.001; d += 0.25) {
      stop = nav.probe(start.add(dir.scale(d)));
      if (stop.kind !== "none") break;
      moved = d;
    }
    const chasm = stop.kind === "chasm" ? stop.by : null;
    // Une porte fermée juste devant : on l'ouvre et on continue.
    if (!backward && moved < 0.5 && stop.by && this.canOpenOnTheWay(stop.by)) {
      const opened = ActionResult.ok({ viewChanged: true });
      const blocked = this.openOnTheWay(stop.by, opened);
      if (blocked) return blocked;
      const then = this.step(backward);
      opened.outcomes.push(...then.outcomes);
      opened.events.push(...then.events);
      opened.duration += then.duration;
      return opened;
    }
    if (moved === 0)
      return ActionResult.fail(chasm ? `${capitalize(definite(chasm))} s'ouvre juste devant toi.`
        : backward ? "Quelque chose t'empêche de reculer." : "Quelque chose te bloque le passage.");
    P.position = start.add(dir.scale(moved));
    // Ne pas rester planté dans l'embrasure d'une porte : finir le passage.
    if (this.world.roomAt(P.position) == null && nav.isWalkable(P.position.add(dir.scale(0.5)))) P.position = P.position.add(dir.scale(0.5));
    const r = ActionResult.ok({ viewChanged: true, duration: moved / walkSpeed + 0.3 });
    r.outcomes.push(backward ? "Tu recules."
      : chasm ? `Tu avances jusqu'au bord ${ofDefinite(chasm)}.`
      : moved < 1 ? "Tu avances de quelques pas, puis tu es bloqué." : "Tu avances.");
    this.checkRoomChange(before, r);
    return r;
  }

  private take(a: GameAction): ActionResult {
    const { e, fail } = this.resolve(a.target, "Prendre quoi ?");
    if (fail) return fail;
    if (e.placement === "carried") return ActionResult.fail(`Tu as déjà ${definite(e)}.`);
    const closed = this.world.enclosingClosedContainer(e);
    if (closed) return ActionResult.fail(`${capitalize(definite(e))} est dans ${definite(closed)}, qui est ${agree(closed, "fermé", "fermée")}.`);
    if (!e.has(Traits.Portable)) return ActionResult.fail(`Tu ne peux pas emporter ${definite(e)}.`);
    if (this.world.childrenOf(e, "on").length > 0) return ActionResult.fail(`Il y a quelque chose posé sur ${definite(e)}.`);
    const r = ActionResult.ok();
    const tooFar = this.ensureReach(e, r);
    if (tooFar) return tooFar;
    e.placement = "carried";
    e.parentId = null;
    r.outcomes.push(`Tu prends ${definite(e)}.`);
    r.events.push(gameEvent("Taken", e.id));
    return r;
  }

  private drop(a: GameAction): ActionResult {
    const { e, fail } = this.resolve(a.target, "Poser quoi ?");
    if (fail) return fail;
    if (e.placement !== "carried") return ActionResult.fail(`Tu ne portes pas ${definite(e)}.`);
    const P = this.P;
    let spot = P.position.add(P.forward.scale(0.6));
    if (!this.isFree(spot) || this.world.roomAt(spot) == null) spot = P.position;
    this.world.moveWithChildren(e, new Vec3(spot.x, e.size.y / 2, spot.z).sub(e.position));
    e.placement = "free";
    e.parentId = null;
    const r = ActionResult.ok();
    r.outcomes.push(`Tu poses ${definite(e)} par terre.`);
    r.events.push(gameEvent("Dropped", e.id));
    return r;
  }

  private put(a: GameAction, where: "on" | "in"): ActionResult {
    const { e, fail } = this.resolve(a.target, "Poser quoi ?");
    if (fail) return fail;
    if (a.secondary == null) return this.drop(a);
    const { e: support, fail: fail2 } = this.resolve(a.secondary, "Où ?");
    if (fail2) return fail2;
    if (e === support) return ActionResult.fail("C'est impossible.");
    if (!this.world.isCarriedByPlayer(e) || e.placement !== "carried") {
      // On prend d'abord l'objet s'il est à portée et transportable.
      const taken = this.take({ ...a, verb: "Take", secondary: null });
      if (!taken.success) return taken;
      const r2 = this.put(a, where);
      r2.outcomes.unshift(...taken.outcomes);
      r2.events.unshift(...taken.events);
      r2.viewChanged ||= taken.viewChanged;
      return r2;
    }
    if (where === "on" && !support.has(Traits.Surface)) return ActionResult.fail(`Tu ne peux rien poser sur ${definite(support)}.`);
    if (where === "in" && !support.has(Traits.Container)) return ActionResult.fail(`Tu ne peux rien mettre dans ${definite(support)}.`);
    if (where === "in" && support.has(Traits.Openable) && !support.isOpen)
      return ActionResult.fail(`${capitalize(definite(support))} est ${agree(support, "fermé", "fermée")}.`);
    if (where === "in" && (e.size.x > support.size.x || e.size.y > support.size.y || e.size.z > support.size.z))
      return ActionResult.fail(`${capitalize(definite(e))} ne rentre pas dans ${definite(support)}.`);
    if (this.world.isCarriedByPlayer(support) && where === "on") return ActionResult.fail(`Pose d'abord ${definite(support)}.`);

    const r = ActionResult.ok();
    const tooFar = this.ensureReach(support, r);
    if (tooFar) return tooFar;

    let target: Vec3;
    if (where === "in") target = new Vec3(support.position.x, support.interiorFloorY + e.size.y / 2 + 0.001, support.position.z);
    else {
      target = new Vec3(support.position.x, support.max.y + e.size.y / 2, support.position.z);
      // Cherche une place libre sur le dessus.
      for (const dx of [0, -0.3, 0.3, -0.6, 0.6]) {
        const t = target.add(new Vec3(dx, 0, 0));
        const min = t.sub(e.size.scale(0.5)), max = t.add(e.size.scale(0.5));
        if (min.x < support.min.x - 0.05 || max.x > support.max.x + 0.05) continue;
        if (this.world.childrenOf(support, "on").some((o) => overlaps(min, max, o.min, o.max))) continue;
        target = t;
        break;
      }
    }
    this.world.moveWithChildren(e, target.sub(e.position));
    e.placement = where;
    e.parentId = support.id;
    r.outcomes.push(`Tu poses ${definite(e)} ${where === "on" ? "sur" : "dans"} ${definite(support)}.`);
    r.events.push(gameEvent(where === "on" ? "PlacedOn" : "PlacedIn", e.id, support.id));
    return r;
  }

  private open(a: GameAction): ActionResult {
    const { e, fail } = this.resolve(a.target, "Ouvrir quoi ?");
    if (fail) return fail;
    if (!e.has(Traits.Openable)) return ActionResult.fail(`${capitalize(definite(e))} ne s'ouvre pas.`);
    if (e.isOpen) return ActionResult.fail(`${capitalize(definite(e))} est déjà ${agree(e, "ouvert", "ouverte")}.`);
    const r = ActionResult.ok();
    const tooFar = this.ensureReach(e, r);
    if (tooFar) return tooFar;
    if (e.isLocked) {
      const unlock = this.unlock(a, false);
      r.outcomes.push(...unlock.outcomes);
      r.events.push(...unlock.events);
      if (!unlock.success) { r.success = false; return r; }
    }
    e.setOpen(true);
    const door = e.has(Traits.Door);
    r.noises.push({ where: e.position, loudness: door ? 55 : 35, what: door ? "une porte qui grince" : "un petit grincement" });
    r.outcomes.push(`Tu ouvres ${definite(e)}.`);
    // On regarde naturellement ce qu'on vient d'ouvrir.
    if (e.has(Traits.Container)) r.focusId = e.id;
    r.events.push(gameEvent("Opened", e.id));
    r.viewChanged = true;
    return r;
  }

  private close(a: GameAction): ActionResult {
    const { e, fail } = this.resolve(a.target, "Fermer quoi ?");
    if (fail) return fail;
    if (!e.has(Traits.Openable)) return ActionResult.fail(`${capitalize(definite(e))} ne se ferme pas.`);
    if (!e.isOpen) return ActionResult.fail(`${capitalize(definite(e))} est déjà ${agree(e, "fermé", "fermée")}.`);
    const r = ActionResult.ok();
    const tooFar = this.ensureReach(e, r);
    if (tooFar) return tooFar;
    e.setOpen(false);
    const door = e.has(Traits.Door);
    r.noises.push({ where: e.position, loudness: door ? 60 : 35, what: door ? "une porte qui claque" : "un claquement sec" });
    r.outcomes.push(`Tu fermes ${definite(e)}.`);
    r.events.push(gameEvent("Closed", e.id));
    r.viewChanged = true;
    return r;
  }

  private unlock(a: GameAction, explicitly: boolean): ActionResult {
    const { e, fail } = this.resolve(a.target, "Déverrouiller quoi ?");
    if (fail) return fail;
    if (!e.isLocked)
      return explicitly ? ActionResult.fail(`${capitalize(definite(e))} n'est pas ${agree(e, "verrouillé", "verrouillée")}.`) : ActionResult.ok();
    if (e.code == null && e.keyId == null)
      return ActionResult.fail(`${capitalize(definite(e))} est ${agree(e, "bloqué", "bloquée")} : impossible de l'ouvrir de force.`);
    if (e.code != null)
      return ActionResult.fail(`${capitalize(definite(e))} est ${agree(e, "fermé", "fermée")} par un cadenas à ${e.code.length} chiffres : il faut le bon code.`);
    const key = this.world.find(e.keyId);
    if (!key || !this.world.isCarriedByPlayer(key)) return ActionResult.fail(`${capitalize(definite(e))} est ${agree(e, "fermé", "fermée")} à clé.`);
    const r = ActionResult.ok();
    if (explicitly) {
      const tooFar = this.ensureReach(e, r);
      if (tooFar) return tooFar;
    }
    e.isLocked = false;
    r.outcomes.push(`Tu déverrouilles ${definite(e)} avec ${definite(key)}.`);
    r.events.push(gameEvent("Unlocked", e.id, key.id));
    return r;
  }

  private push(a: GameAction): ActionResult {
    const { e, fail } = this.resolve(a.target, "Pousser quoi ?");
    if (fail) return fail;
    if (!e.has(Traits.Pushable)) return ActionResult.fail(`${capitalize(definite(e))} ne bouge pas.`);
    const P = this.P;
    const r = ActionResult.ok({ viewChanged: true });

    // Sens de la poussée : celui demandé (« vers le nord », « au-dessus du gouffre »), sinon droit devant soi.
    const toward = this.world.find(a.secondary);
    let f: Vec3;
    switch (a.direction) {
      case "North": f = new Vec3(0, 0, -1); break;
      case "South": f = new Vec3(0, 0, 1); break;
      case "East": f = new Vec3(1, 0, 0); break;
      case "West": f = new Vec3(-1, 0, 0); break;
      case "Left": f = P.right.neg(); break;
      case "Right": f = P.right; break;
      case "Back": f = P.forward.neg(); break;
      default:
        if (toward && toward !== e) f = toward.position.sub(e.position);
        // Sans direction : on pousse droit devant soi, en s'éloignant (de soi vers la chose).
        else f = flat(P.position, e.position) > 0.05 ? e.position.sub(P.position) : P.forward;
    }
    const dir = axis(f);
    // On se place derrière la chose, dans son axe, face au sens de la poussée ; sinon on pousse d'où l'on peut.
    const nav = new Navigation(this.world);
    const behind = this.spotFacing(nav, e, dir, false, 0.6);
    const walked = behind ? this.walkTo(nav, behind, r) : null;
    if (walked != null) {
      if (walked > 0.3) r.outcomes.push(`Tu te places derrière ${definite(e)}.`);
      P.yaw = yawOf(dir);
    } else {
      const tooFar = this.ensureReach(e, r);
      if (tooFar) return tooFar;
    }
    const delta = dir.scale(0.5);
    const min = e.min.add(delta), max = e.max.add(delta);
    const blocker = this.world.solids.find((o) => o !== e && o.parentId !== e.id && o.max.y > 0.01 && overlaps(min, max, o.min, o.max));
    if (blocker) return ActionResult.fail(`${capitalize(definite(e))} bute contre ${definite(blocker)}.`);
    this.world.moveWithChildren(e, delta);
    // On suit la chose qu'on pousse (sans s'avancer au-dessus d'un gouffre) : on reste derrière, prêt à repousser.
    const follow = P.position.add(delta);
    const overChasm = this.world.allEntities.some((c) => c.has(Traits.Chasm) &&
      follow.x > c.min.x - 0.3 && follow.x < c.max.x + 0.3 && follow.z > c.min.z - 0.3 && follow.z < c.max.z + 0.3);
    if (!overChasm && new Navigation(this.world).isWalkable(follow) && this.world.roomAt(follow) != null) P.position = follow;
    r.noises.push({ where: e.position, loudness: 70, what: "un lourd raclement : quelque chose qu'on traîne" });
    r.outcomes.push(`Tu pousses ${definite(e)} vers ${PerceptionAnalyzer.cardinal(Math.atan2(-dir.x, -dir.z))}, d'un demi-mètre.`);
    r.events.push(gameEvent("Pushed", e.id));

    // Au-dessus d'un gouffre : en travers d'un bord à l'autre, ou seulement en surplomb.
    for (const chasm of this.world.allEntities) {
      if (!chasm.has(Traits.Chasm) || !overlapsXZ(e, chasm)) continue;
      const spansZ = e.min.z < chasm.min.z - 0.1 && e.max.z > chasm.max.z + 0.1;
      const spansX = e.min.x < chasm.min.x - 0.1 && e.max.x > chasm.max.x + 0.1;
      r.outcomes.push(spansZ || spansX
        ? `${capitalize(definite(e))} enjambe maintenant ${definite(chasm)}, d'un bord à l'autre.`
        : `${capitalize(definite(e))} dépasse au-dessus ${ofDefinite(chasm)}, sans atteindre l'autre bord.`);
    }
    return r;
  }

  private enter(a: GameAction): ActionResult {
    const here = this.world.currentRoom;
    let door: Entity | null = null;
    const room = a.target != null ? this.world.rooms.find((rm) => rm.id === a.target) : undefined;
    if (room) {
      if (room === here) return ActionResult.fail(`Tu es déjà dans ${room.definite}.`);
      door = this.world.allEntities.find((d) => d.has(Traits.Door) &&
        ((d.roomA === here?.id && d.roomB === room.id) || (d.roomB === here?.id && d.roomA === room.id))) ?? null;
      // Pas de porte directe : on traverse les pièces qu'il faut, porte après porte.
      if (!door) return this.travel(room);
    } else if (a.target != null) door = this.world.find(a.target);
    if (!door) {
      const doors = this.world.allEntities.filter((d) => d.has(Traits.Door) && (d.roomA === here?.id || d.roomB === here?.id));
      // Plusieurs sorties : la plus proche si on se tient devant l'une d'elles, sinon on demande laquelle.
      const near = doors.filter((d) => flat(this.P.position, d.closedPosition) <= 1.2);
      if (near.length === 1) door = near[0];
      else if (doors.length > 1) return ActionResult.fail("Par où ? " + capitalize(joinList(doors.map((d) => this.doorLabel(d)), "ou")) + " ?");
      else door = doors[0] ?? null;
    }
    if (!door || !door.has(Traits.Door)) return ActionResult.fail("Il n'y a pas de passage par là.");
    const r = ActionResult.ok({ viewChanged: true });
    return this.goThrough(door, r) ?? r;
  }

  /**
   * Aller dans une pièce lointaine : le plus court enchaînement de portes (qu'on peut ouvrir en passant),
   * franchies l'une après l'autre. S'arrête là où ça bloque, en le disant.
   */
  private travel(target: Room): ActionResult {
    const here = this.world.currentRoom;
    if (!here) return ActionResult.fail("Tu ne sais pas comment aller là-bas d'ici.");
    const doors = this.world.allEntities.filter((d) => d.has(Traits.Door) && d.roomA != null && d.roomB != null);
    const findRoute = (usable: (d: Entity) => boolean): Entity[] | null => {
      const previous = new Map<string, Entity | null>([[here.id, null]]);
      const queue = [here.id];
      while (queue.length > 0) {
        const roomId = queue.shift()!;
        if (roomId === target.id) break;
        for (const d of doors) {
          if (!(d.roomA === roomId || d.roomB === roomId) || !usable(d)) continue;
          const next = d.roomA === roomId ? d.roomB! : d.roomA!;
          if (previous.has(next)) continue;
          previous.set(next, d);
          queue.push(next);
        }
      }
      if (!previous.has(target.id)) return null;
      const path: Entity[] = [];
      for (let at = target.id, via = previous.get(at); via; via = previous.get(at)) {
        path.unshift(via);
        at = via.roomA === at ? via.roomB! : via.roomA!;
      }
      return path;
    };
    const route = findRoute((d) => d.isOpen || this.canOpenOnTheWay(d));
    if (!route) {
      // Le chemin existe, mais une porte est fermée à clé.
      const blocked = findRoute(() => true)?.find((d) => !d.isOpen && !this.canOpenOnTheWay(d));
      return ActionResult.fail(blocked
        ? `Pour aller dans ${target.definite}, il faudrait passer ${definite(blocked)}, ${agree(blocked, "fermé", "fermée")} à clé.`
        : `Tu ne sais pas comment aller dans ${target.definite} d'ici.`);
    }
    const r = ActionResult.ok({ viewChanged: true });
    for (const door of route) {
      const stop = this.goThrough(door, r);
      if (stop) {
        // Arrêté en chemin : on garde ce qu'on a fait, et on dit pourquoi.
        r.outcomes.push(...stop.outcomes);
        r.success = this.world.currentRoom !== here;
        return r;
      }
    }
    return r;
  }

  /** Rejoint une porte de la pièce où l'on est, l'ouvre au besoin et la franchit. Null si c'est fait. */
  private goThrough(door: Entity, r: ActionResult): ActionResult | null {
    const here = this.world.currentRoom;
    if (!door.isOpen && !this.canOpenOnTheWay(door))
      return ActionResult.fail(`${capitalize(definite(door))} est ${agree(door, "fermé", "fermée")}` + (door.isLocked ? " à clé." : "."));
    const otherId = door.roomA === here?.id ? door.roomB : door.roomA;
    const other = this.world.rooms.find((rm) => rm.id === otherId);
    if (!other) return ActionResult.fail("Il n'y a pas de passage par là.");
    if (!door.isOpen) {
      const blocked = this.openOnTheWay(door, r);
      if (blocked) return blocked;
    }
    // Rejoindre l'embrasure, de ce côté-ci, en marchant (un gouffre peut nous en séparer).
    const doorway = door.closedPosition;
    const nearDoorway = (p: Vec3) => flat(p, doorway) <= 1.0 && this.world.roomAt(p) === here;
    if (!nearDoorway(this.P.position)) {
      const nav = new Navigation(this.world);
      const route = nav.findPath(this.P.position, nearDoorway, doorway, 1.0);
      if (!route) return ActionResult.fail(this.whyUnreachable(nav, door, nearDoorway, 1.0));
      this.walk(route, r);
    }
    this.passThrough(door, other, r);
    return null;
  }

  /** Traverse l'embrasure d'une porte ouverte, perpendiculairement au mur, jusque dans l'autre pièce. */
  private passThrough(door: Entity, other: Room, r: ActionResult): void {
    const P = this.P;
    const before = this.world.currentRoom;
    const c = door.closedPosition, s = door.closedSize;
    const otherCenter = other.min.add(other.max).scale(0.5);
    const dirAxis = s.x < s.z ? new Vec3(Math.sign(otherCenter.x - c.x), 0, 0) : new Vec3(0, 0, Math.sign(otherCenter.z - c.z));
    let dest = new Vec3(c.x, P.position.y, c.z).add(dirAxis.scale(0.8));
    if (!this.isFree(dest)) dest = dest.add(dirAxis.scale(0.5));
    P.position = dest;
    P.yaw = Math.atan2(-dirAxis.x, -dirAxis.z);
    r.viewChanged = true;
    r.outcomes.push(`Tu franchis ${definite(door)}.`);
    this.checkRoomChange(before, r);
  }

  // ---------- Outils d'escape game ----------

  /** Sans cible : ce que le joueur porte qui convient, sinon la chose qui convient la plus proche, s'il la connaît. */
  private implicit(fits: (e: Entity) => boolean): Entity | null {
    const carried = this.world.carried.find(fits);
    if (carried) return carried;
    return this.world.allEntities.filter((e) => fits(e) && this.world.isPresent(e) && this.canReference(e))
      .sort((a, b) => horizontalDistance(this.P.position, a) - horizontalDistance(this.P.position, b))[0] ?? null;
  }

  /** Assez de lumière pour lire : pièce éclairée, ou une flamme allumée assez proche (celle qu'on porte compris). */
  private lightToRead(e: Entity): boolean {
    return Lighting.roomLight(this.world, this.world.isCarriedByPlayer(e) ? this.P.position : e.position);
  }

  private read(a: GameAction): ActionResult {
    const { e, fail } = this.resolve(a.target ?? this.implicit((x) => x.readableText != null)?.id, "Lire quoi ?");
    if (fail) return fail;
    if (e.readableText == null) return ActionResult.fail(`Il n'y a rien d'écrit sur ${definite(e)}.`);
    const r = ActionResult.ok({ focusId: e.id });
    const tooFar = this.ensureReach(e, r);
    if (tooFar) return tooFar;
    if (!this.lightToRead(e)) {
      r.success = false;
      r.outcomes.push("Il fait trop sombre pour lire : il te faudrait de la lumière.");
      return r;
    }
    r.outcomes.push(`Tu lis ${definite(e)}.`);
    r.readText = e.readableText;
    r.events.push(gameEvent("Read", e.id));
    return r;
  }

  private enterCode(a: GameAction): ActionResult {
    const target = a.target ?? this.implicit((x) => x.code != null && x.isLocked)?.id ?? this.implicit((x) => x.code != null)?.id;
    const { e, fail } = this.resolve(target, "Sur quoi composer ce code ?");
    if (fail) return fail;
    if (e.code == null) return ActionResult.fail(`${capitalize(definite(e))} n'a pas de cadenas à code.`);
    const code = Entity.canonicalCode(a.value ?? "");
    if (code.length === 0) return ActionResult.fail(`Quel code ? Le cadenas a ${e.code.length} molettes.`);
    if (!e.isLocked) return ActionResult.fail(`Le cadenas ${ofDefinite(e)} est déjà ouvert.`);
    const r = ActionResult.ok({ focusId: e.id });
    const tooFar = this.ensureReach(e, r);
    if (tooFar) return tooFar;
    const spelled = [...code].join("-");
    if (code !== Entity.canonicalCode(e.code)) {
      r.outcomes.push(`Tu tournes les molettes sur ${spelled}. Le cadenas ne s'ouvre pas.`);
      return r;
    }
    e.isLocked = false;
    r.noises.push({ where: e.position, loudness: 30, what: "un déclic" });
    r.outcomes.push(`Tu tournes les molettes sur ${spelled}. Clic : le cadenas ${ofDefinite(e)} s'ouvre.`);
    r.events.push(gameEvent("Unlocked", e.id));
    r.events.push(gameEvent("Solved", e.id, code));
    return r;
  }

  private setDial(a: GameAction): ActionResult {
    const { e, fail } = this.resolve(a.target ?? this.implicit((x) => x.isDial)?.id, "Régler quoi ?");
    if (fail) return fail;
    if (!e.isDial) return ActionResult.fail(`${capitalize(definite(e))} ne se règle pas.`);
    const value = a.value ?? "";
    const n = normalize(value);
    if (!value.trim() || (!/\d/.test(value) && wordsToDigits(n) === n))
      return ActionResult.fail(`Sur quelle valeur ? ${capitalize(definite(e))} indique ${Entity.dialLabel(e.dialValue!)}.`);
    const r = ActionResult.ok({ focusId: e.id });
    const tooFar = this.ensureReach(e, r);
    if (tooFar) return tooFar;
    const canonical = Entity.canonicalDial(value);
    e.dialValue = canonical;
    r.outcomes.push(`Tu règles ${definite(e)} sur ${Entity.dialLabel(canonical)}.`);
    r.events.push(gameEvent("DialSet", e.id, canonical));
    if (e.dialSolution != null && canonical === Entity.canonicalDial(e.dialSolution)) r.events.push(gameEvent("Solved", e.id, canonical));
    return r;
  }

  /** La lumière visée, ou à défaut celle qu'on porte, ou la plus proche qu'on voit. */
  private pickLight(a: GameAction, lit: boolean): Entity | null {
    if (a.target != null) return null;
    return this.world.carried.find((e) => e.isLight && e.lit === lit) ??
      this.world.allEntities.filter((e) => e.isLight && e.lit === lit && this.world.isPresent(e) && this.canReference(e))
        .sort((x, y) => horizontalDistance(this.P.position, x) - horizontalDistance(this.P.position, y))[0] ?? null;
  }

  private light(a: GameAction): ActionResult {
    const { e, fail } = this.resolve(a.target ?? this.pickLight(a, false)?.id, "Allumer quoi ?");
    if (fail) return fail;
    if (!e.isLight) return ActionResult.fail(`${capitalize(definite(e))} ne s'allume pas.`);
    if (e.lit) return ActionResult.fail(`${capitalize(definite(e))} est déjà ${agree(e, "allumé", "allumée")}.`);
    if (e.fuel != null && e.fuel <= 0) return ActionResult.fail(`Le réservoir ${ofDefinite(e)} est vide : il faut de l'huile.`);
    const matches = this.world.carried.find((m) => (m.matchCount ?? 0) > 0);
    if (!matches)
      return ActionResult.fail(this.world.carried.some((m) => m.matchCount != null)
        ? "Ta boîte d'allumettes est vide." : `Il te faut de quoi allumer ${definite(e)} : des allumettes.`);
    const r = ActionResult.ok({ viewChanged: true });
    const tooFar = this.ensureReach(e, r);
    if (tooFar) return tooFar;
    matches.matchCount = (matches.matchCount ?? 1) - 1;
    e.lit = true;
    r.outcomes.push(`Tu frottes une allumette et tu allumes ${definite(e)}.`);
    if (matches.matchCount === 0) r.outcomes.push("C'était ta dernière allumette.");
    r.events.push(gameEvent("Lit", e.id));
    return r;
  }

  private extinguish(a: GameAction): ActionResult {
    const { e, fail } = this.resolve(a.target ?? this.pickLight(a, true)?.id, "Éteindre quoi ?");
    if (fail) return fail;
    if (!e.isLight || !e.lit) return ActionResult.fail(`${capitalize(definite(e))} n'est pas ${agree(e, "allumé", "allumée")}.`);
    const r = ActionResult.ok({ viewChanged: true });
    const tooFar = this.ensureReach(e, r);
    if (tooFar) return tooFar;
    e.lit = false;
    r.outcomes.push(`Tu souffles la flamme ${ofDefinite(e)}.`);
    r.events.push(gameEvent("Extinguished", e.id));
    return r;
  }

  private fill(a: GameAction): ActionResult {
    // « remplis la lampe » : la lampe qu'on porte ou qu'on voit ; l'huile : celle qu'on porte, sinon celle désignée.
    const w = this.world;
    const target = a.target ?? w.carried.find((e) => e.isLight && e.fuel != null)?.id ??
      w.allEntities.find((e) => e.isLight && e.fuel != null && w.isPresent(e) && this.canReference(e))?.id;
    const resolved = this.resolve(target, "Remplir quoi ?");
    if (resolved.fail) return resolved.fail;
    let lamp = resolved.e;
    const swapped = w.find(a.secondary);
    if (lamp.oil != null && a.secondary != null && swapped && swapped.fuel != null) {
      // « verse la lampe dans la burette » : on comprend.
      a = { ...a, secondary: lamp.id };
      lamp = swapped;
    }
    if (lamp.fuel == null || lamp.fuelCapacity <= 0) return ActionResult.fail(`${capitalize(definite(lamp))} ne se remplit pas.`);
    const sourceId = a.secondary ?? w.carried.find((e) => (e.oil ?? 0) > 0)?.id ??
      w.allEntities.find((e) => (e.oil ?? 0) > 0 && w.isPresent(e) && this.canReference(e))?.id;
    if (sourceId == null) return ActionResult.fail("Tu n'as pas d'huile pour la remplir.");
    const { e: oil, fail: fail2 } = this.resolve(sourceId, "Avec quoi ?");
    if (fail2) return fail2;
    if (oil.oil == null) return ActionResult.fail(`${capitalize(definite(oil))} ne contient pas d'huile.`);
    const available = oil.oil;
    if (available <= 0.5) return ActionResult.fail(`${capitalize(definite(oil))} est vide.`);
    const room = lamp.fuelCapacity - lamp.fuel;
    if (room < 1) return ActionResult.fail(`Le réservoir ${ofDefinite(lamp)} est déjà plein.`);
    const r = ActionResult.ok();
    const tooFar = this.ensureReach(lamp, r);
    if (tooFar) return tooFar;
    if (!w.isCarriedByPlayer(oil)) {
      const tooFar2 = this.ensureReach(oil, r);
      if (tooFar2) return tooFar2;
    }
    const poured = Math.min(available, room);
    oil.oil = available - poured;
    lamp.fuel += poured;
    r.outcomes.push(`Tu verses de l'huile dans ${definite(lamp)} : le réservoir est maintenant ${PerceptionAnalyzer.level(lamp.fuel / lamp.fuelCapacity)}.`);
    if (oil.oil <= 0.5) r.outcomes.push(`${capitalize(definite(oil))} est vide.`);
    r.events.push(gameEvent("Filled", lamp.id, oil.id));
    return r;
  }

  /** Attendre : le temps passe (le monde vit), rien d'autre. Au plus dix minutes d'un coup. */
  private wait(a: GameAction): ActionResult {
    const seconds = clamp(a.amount ?? 10, 1, 600);
    const r = ActionResult.ok({ duration: seconds });
    r.outcomes.push(seconds >= 120 ? `Tu attends ${roundAway(seconds / 60)} minutes.`
      : seconds >= 20 ? `Tu attends ${roundAway(seconds)} secondes.` : "Tu attends un instant.");
    return r;
  }

  private inventory(): ActionResult {
    const r = ActionResult.ok({ system: true });
    const items = this.world.carried.map(indefinite);
    r.outcomes.push(items.length === 0 ? "Tu n'as rien sur toi." : "Tu portes " + joinList(items) + ".");
    return r;
  }

  private questsList(): ActionResult {
    const r = ActionResult.ok({ system: true });
    const lines = this.world.quests.all.filter((q) => q.status !== "Inactive")
      .map((q) => `- ${q.title} (${q.status === "Completed" ? "accomplie" : "en cours"}) : ${q.description}`);
    r.outcomes.push(lines.length > 0 ? lines.join("\n") : "Aucune quête pour le moment.");
    return r;
  }

  private static unknown(): ActionResult {
    const r = ActionResult.fail("Je n'ai pas compris. Tape « aide » pour voir des exemples.");
    r.system = true;
    return r;
  }

  private static help(): ActionResult {
    const r = ActionResult.ok({ system: true });
    r.outcomes.push(
      "Exemples : regarder · examiner la boîte · aller vers la table · tourner à gauche · demi-tour · avancer · reculer\n" +
      "prendre la clé · poser la boîte sur la caisse · mettre la clé dans la boîte · ouvrir la porte · pousser la caisse\n" +
      "aller dans le couloir · passer la porte · sortir · inventaire · quêtes · quitter\n" +
      "regarder (ou « décris », « où suis-je ») : description complète du lieu ; sinon, seul ce qui change est raconté\n" +
      "attendre (« attends 30 secondes ») : le temps passe ; heure : l'heure qu'il est\n" +
      "allumer / éteindre la lampe · remplir la lampe avec la burette\n" +
      "lire le carnet · composer un code sur le cadenas (« compose 123 ») · régler l'horloge (« règle la pendule sur 3 h 15 »)\n" +
      "Partie : sauvegardée automatiquement · nouvelle partie (tout recommencer)\n" +
      "Outils : paramètres (IA, affichage) · llm (teste la connexion au modèle) · debug (affiche les faits envoyés au narrateur)");
    return r;
  }
}
