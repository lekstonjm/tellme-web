import { Vec3, clamp, dist2 } from "../math";
import { AabbRaycaster, Eye } from "../perception/eye";
import { Hearing } from "../perception/hearing";
import { type LightSource, Lighting } from "../perception/lighting";
import type { Entity } from "../world/entity";
import { horizontalDistance, relativeAzimuth } from "../world/geometry";
import { Navigation, type Route } from "../world/navigation";
import { agree, capitalize, definite } from "../world/text";
import type { WorldState } from "../world/worldState";
import { NoticePriority, type Simulation, type WorldNotice, notice } from "./simulation";

/** Où il « attend » quand il s'est fondu dans l'ombre : sous le monde (ni vu, ni obstacle). */
const underworld = -100;

/**
 * Le Veilleur. Il ne bouge que lorsque le joueur ne le voit pas (hors du champ de vision, caché, ou dans le noir),
 * fuit la lumière (même regardé), et ne franchit pas une porte fermée. Il rôde dans son antre ; s'il entend le
 * joueur ou le sent proche, il le traque. S'il l'atteint, le joueur perd connaissance : il se réveille au lieu sûr,
 * la lampe a brûlé, un objet est resté là-bas.
 */
export class WatcherSimulation implements Simulation {
  private readonly raycaster: AabbRaycaster;
  private readonly lighting: Lighting;
  private readonly lair: Vec3;
  private readonly safe: Vec3;
  private readonly eye = new Eye();

  /** Vitesse de marche (m/s) quand il traque ; il rôde à moitié moins vite. */
  speed = 0.8;
  /** Distance à laquelle il attrape le joueur. */
  catchDistance = 0.8;
  /** Distance à laquelle il sent le joueur sans l'entendre. */
  senseDistance = 8;
  /** Après une prise, temps (s) pendant lequel il reste dans son antre. */
  restAfterCatch = 90;
  /** Vitesse quand la lumière le repousse. */
  fleeSpeed = 1.4;

  /** Ce qu'il poursuit (pour le débug) ; null : il rôde vers son antre. */
  target: Vec3 | null = null;
  /** Son dernier chemin (pour le débug). */
  lastRoute: Route | null = null;
  /** Vu par le joueur au dernier pas (pour le débug). */
  wasSeen = false;
  /** Chassé par la lumière sans plus aucun coin sombre où aller : fondu dans l'ombre, hors du monde. */
  banished = false;
  private rest = 0;
  private stepTimer = 0;
  private presenceCooldown = 0;
  private fleeCooldown = 0;

  constructor(world: WorldState, readonly id: string) {
    this.raycaster = new AabbRaycaster(world);
    this.lighting = new Lighting(world, this.raycaster);
    this.lair = world.get(id).position;
    // Où l'on se réveille : le lieu sûr du niveau, sinon là où la partie a commencé.
    this.safe = world.safeSpot ?? world.player.position;
  }

  /** Vrai si le joueur le voit en ce moment : dans le champ de vision, sans obstacle, et éclairé. */
  isSeen(world: WorldState): boolean {
    const me = world.get(this.id);
    const player = world.player;
    const eye = player.eye;
    const sources = this.lighting.sources();
    // Quelques points du corps (tête, buste, jambes) : il suffit d'en voir un.
    for (const h of [0.8, 0.5, 0.2]) {
      const point = new Vec3(me.position.x, me.min.y + me.size.y * h, me.position.z);
      const toward = point.sub(eye);
      const distance = toward.length();
      if (distance < 0.01) return true;
      const dir = toward.div(distance);
      // Dans le champ de vision ?
      const azimuth = Math.abs(relativeAzimuth(player, point));
      const elevation = Math.asin(clamp(dir.y, -1, 1));
      if (azimuth > this.eye.horizontalFov / 2 || elevation > this.eye.upFov || elevation < -this.eye.downFov) continue;
      // Rien entre l'œil et lui ?
      const hit = this.raycaster.cast(eye, dir, distance + 0.5);
      if (hit?.entityId !== this.id) continue;
      if (this.lighting.isLit(eye.add(dir.scale(hit.distance)), this.id, eye, sources)) return true;
    }
    return false;
  }

  /** Endroits interdits : la lumière (pièce éclairée, ou portée d'une flamme de la même pièce, avec une marge). */
  inLight(world: WorldState, p: Vec3, sources: LightSource[]): boolean {
    const room = world.roomAt(p);
    if (room && room.visibility === Infinity) return true;
    for (const { position: from, radius } of sources)
      // Une lumière d'une autre pièce ne l'arrête pas (les murs la cachent) ; dans la même pièce, il garde ses distances.
      if ((world.roomAt(from) === room || room == null) && dist2(p.x, p.z, from.x, from.z) < radius * 0.85) return true;
    return false;
  }

  tick(world: WorldState, dt: number, notices: WorldNotice[]): void {
    const me = world.get(this.id);
    const player = world.player;
    this.presenceCooldown -= dt;
    this.fleeCooldown -= dt;
    if (this.rest > 0) { this.rest -= dt; return; }

    const sources = this.lighting.sources();
    // Fondu dans l'ombre (aussi après une reprise de partie) : il revient dans son antre dès qu'elle est obscure
    // et que le joueur n'est pas tout près.
    if (this.banished || me.position.y < underworld / 2) {
      this.banished = true;
      if (!this.inLight(world, this.lair, sources) && dist2(player.position.x, player.position.z, this.lair.x, this.lair.z) > 4) {
        me.position = this.lair;
        this.banished = false;
        this.target = null;
      }
      return;
    }

    // La lumière le repousse, même regardé : il recule vers l'ombre la plus proche, ou s'y fond.
    if (this.inLight(world, me.position, sources)) {
      this.flee(world, me, sources, dt, notices);
      return;
    }

    // Il entend le joueur ? (ses bruits, à travers les portes)
    for (const sound of world.sounds)
      if (sound.byPlayer && Hearing.levelAt(world, sound, me.position) >= Hearing.threshold) this.target = sound.position;
    const distance = horizontalDistance(player.position, me);
    if (distance <= this.senseDistance) this.target = player.position;

    // Regardé : il se fige.
    const seen = this.isSeen(world);
    this.wasSeen = seen;
    if (seen) return;

    // Attrapé ?
    if (distance <= this.catchDistance) { this.catch(world, me, notices); return; }

    const goal = this.target ?? this.lair;
    const speed = this.target ? this.speed : this.speed * 0.5;
    const nav = new Navigation(world, me);
    // Au plus près : si la cible est dans la lumière, il s'arrête à sa lisière.
    let route: Route | null = null;
    for (const radius of [0.4, 1.5, 3, 4.5]) {
      route = nav.findPath(me.position, (p) => dist2(p.x, p.z, goal.x, goal.z) <= radius, goal, radius, undefined,
        (p) => this.inLight(world, p, sources));
      if (route) break;
    }
    this.lastRoute = route;
    if (!route || route.points.length === 0) {
      if (this.target && dist2(me.position.x, me.position.z, goal.x, goal.z) < 0.6) this.target = null; // il retourne rôder
      return;
    }
    advance(me, route, speed * dt);

    // Ses pas, de temps en temps ; une présence, tout près, dans le dos.
    this.stepTimer -= dt;
    if (this.stepTimer <= 0) {
      this.stepTimer = 2.5;
      world.sounds.push({ position: me.position.add(new Vec3(0, 0.1, 0)), loudness: 32, description: "des pas traînants", sourceId: this.id, onomatopoeia: "Frrt… frrt…" });
    }
    if (horizontalDistance(player.position, me) <= 2 && this.presenceCooldown <= 0) {
      this.presenceCooldown = 45;
      notices.push(notice("Un souffle froid sur ta nuque. Tout près.", NoticePriority.Urgent, "murmuré", "presence:" + this.id));
    }
  }

  /** Recule hors de la lumière, vers le coin sombre le plus proche ; s'il n'y en a plus, se fond dans l'ombre. */
  private flee(world: WorldState, me: Entity, sources: LightSource[], dt: number, notices: WorldNotice[]): void {
    this.target = null;
    const nav = new Navigation(world, me);
    // Il ne recule pas en frôlant le joueur (il fuit la lumière qu'il porte).
    const pp = world.player.position;
    const route = nav.findPath(me.position, (p) => !this.inLight(world, p, sources), me.position, 0, undefined,
      (p) => dist2(p.x, p.z, pp.x, pp.z) < 1.2);
    this.lastRoute = route;
    if (!route || route.points.length === 0 || route.points.length * Navigation.cellSize > 10) {
      me.position = new Vec3(this.lair.x, underworld, this.lair.z);
      this.banished = true;
      if (horizontalDistance(world.player.position, me) < 12)
        notices.push(notice("La silhouette se fond dans l'ombre. Disparue.", NoticePriority.Avertissement, "murmuré", "fuite:" + this.id));
      return;
    }
    advance(me, route, this.fleeSpeed * dt);
    if (this.fleeCooldown <= 0) {
      this.fleeCooldown = 30;
      notices.push(notice("La silhouette recule devant la lumière.", NoticePriority.Avertissement, "murmuré", "recule:" + this.id));
    }
  }

  private catch(world: WorldState, me: Entity, notices: WorldNotice[]): void {
    const player = world.player;
    const where = player.position;
    let lostText = "";
    // Un objet porté reste là-bas (pas la lampe : on la serre contre soi).
    const carried = world.carried;
    const lost = carried.find((e) => !e.isLight) ?? carried[0];
    if (lost) {
      world.moveWithChildren(lost, new Vec3(where.x, lost.size.y / 2, where.z).sub(lost.position));
      lost.placement = "free";
      lost.parentId = null;
      lostText = ` ${capitalize(definite(lost))} n'est plus avec toi : tu as dû ${agree(lost, "le", "la")} lâcher là-bas.`;
    }
    // La lampe a brûlé pendant ce temps.
    for (const lamp of world.carried)
      if (lamp.isLight && lamp.fuel != null && lamp.fuelCapacity > 0) lamp.fuel = Math.max(0, lamp.fuel - 0.3 * lamp.fuelCapacity);

    const safe = world.safeSpot ?? this.safe;
    player.position = new Vec3(safe.x, player.position.y, safe.z);
    me.position = this.lair;
    this.target = null;
    this.rest = this.restAfterCatch;
    world.clock.seconds += 300; // Cinq minutes d'inconscience.
    const room = world.currentRoom;
    notices.push(notice(
      "Une main glacée se referme sur ton épaule. Tout devient noir… " +
      `Tu reprends connaissance, étendu${room ? " dans " + room.definite : ""}, la tête lourde.` + lostText,
      NoticePriority.Urgent, "murmuré", "evanoui:" + this.id));
  }
}

function advance(me: Entity, route: Route, budget: number): void {
  let position = me.position;
  for (const point of route.points) {
    const flat = new Vec3(point.x, position.y, point.z);
    const step = Vec3.distance(position, flat);
    if (step <= budget) { position = flat; budget -= step; continue; }
    position = position.add(flat.sub(position).div(step).scale(budget));
    break;
  }
  me.position = position;
}
