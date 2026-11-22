import { rayAabb, gap, horizontalDistance, overlapsXZ, relativeAzimuth } from "../world/geometry";
import { Entity, Traits } from "../world/entity";
import { agree, definite, indefinite, meters, ofDefinite } from "../world/text";
import type { WorldState } from "../world/worldState";
import type { Retina } from "./eye";
import { PerceivedEntity, PerceptionReport } from "./report";

const round1 = (x: number) => Math.round(x * 10) / 10;

/** Un souvenir : ce que le joueur sait d'une chose qu'il a vue (ou déplacée lui-même). */
export interface MemoryEntry {
  readonly id: string;
  name: string;
  /** Dernière position connue : « dans la boîte en fer », « sur la table en bois ». */
  lastKnown: string | null;
  roomId: string | null;
  signature: string;
}

/**
 * Ce que le joueur a vu, distinct de ce qu'il voit. Sert à ne pas tout redécrire, à désigner
 * des objets hors de vue (« la clé est dans la boîte »), et à nourrir les souvenirs du narrateur.
 */
export class PerceptionMemory {
  private readonly entries = new Map<string, MemoryEntry>();

  /** Tout ce dont le joueur se souvient (pour la sauvegarde). */
  get all(): MemoryEntry[] { return [...this.entries.values()]; }

  /** Remplace la mémoire par celle d'une sauvegarde. */
  restore(entries: Iterable<MemoryEntry>): void {
    this.entries.clear();
    for (const e of entries) this.entries.set(e.id, { ...e });
  }

  private static signature(p: PerceivedEntity): string {
    return p.states.join("|") + "#" + p.relations.filter((r) => !r.startsWith("à côté")).join("|") +
      "#" + p.contents.join("|") + "#" + p.onTop.join("|");
  }

  private static lastPlacement(p: PerceivedEntity): string | null {
    return p.relations.find((r) => r.startsWith("sur ") || r.startsWith("dans ")) ?? null;
  }

  annotate(p: PerceivedEntity): void {
    const m = this.entries.get(p.id);
    if (!m) { p.isNew = true; return; }
    p.changed = m.signature !== PerceptionMemory.signature(p);
  }

  /** Enregistre ce qui vient d'être vu (et où). */
  commit(seen: Iterable<PerceivedEntity>, roomId: string | null): void {
    for (const p of seen) {
      let m = this.entries.get(p.id);
      if (!m) { m = { id: p.id, name: p.name, lastKnown: null, roomId: null, signature: "" }; this.entries.set(p.id, m); }
      m.signature = PerceptionMemory.signature(p);
      m.lastKnown = PerceptionMemory.lastPlacement(p);
      m.roomId = roomId;
    }
  }

  /** Le joueur sait où il a lui-même posé quelque chose, même s'il ne le voit plus. */
  note(id: string, name: string, lastKnown: string | null, roomId: string | null): void {
    let m = this.entries.get(id);
    if (!m) { m = { id, name, lastKnown: null, roomId: null, signature: "" }; this.entries.set(id, m); }
    m.lastKnown = lastKnown;
    m.roomId = roomId;
  }

  hasSeen(id: string): boolean { return this.entries.has(id); }
  get(id: string): MemoryEntry | undefined { return this.entries.get(id); }
  inRoom(roomId: string): MemoryEntry[] { return this.all.filter((m) => m.roomId === roomId); }
}

/**
 * Le « cerveau » : transforme la rétine (ce que touchent les rayons) en faits sémantiques —
 * quoi, où, à quelle distance, sur quoi, caché par quoi.
 */
export class PerceptionAnalyzer {
  /** Entités vues lors de la dernière analyse : seules elles peuvent apparaître dans « contenu » ou « dessus ». */
  private visibleIds = new Set<string>();
  /** Distance à laquelle on a vu chaque créature la dernière fois (« plus proche que tout à l'heure »). */
  private readonly creatureDistance = new Map<string, number>();
  private focusId: string | null = null;
  private interiorSeen = false;

  constructor(private readonly world: WorldState, private readonly memory: PerceptionMemory) {}

  /**
   * retina : vision périphérique ; focus : vision fovéale (optionnelle) sur focusId ;
   * closeLook : le joueur est penché au-dessus de la cible (s'il en voit le fond sans rien dessus, c'est vide).
   */
  analyze(retina: Retina, focus: Retina | null = null, focusId: string | null = null, closeLook = false): PerceptionReport {
    const world = this.world, player = world.player, room = world.currentRoom;
    const report = new PerceptionReport();
    report.room = room?.definite ?? "un endroit indéfini";
    report.roomDescription = room?.description ?? "";
    report.facing = PerceptionAnalyzer.cardinal(player.yaw);

    // 1. Comptage des rayons par entité. Un rayon qui touche un point non éclairé ne permet pas de savoir ce qu'il touche.
    const hitCount = new Map<string, number>(), sinSum = new Map<string, number>(), cosSum = new Map<string, number>();
    const darkCount = new Map<string, number>(), darkSin = new Map<string, number>(), darkCos = new Map<string, number>();
    const inc = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);
    let allHits = 0, darkHits = 0;
    for (let i = 0; i < retina.count; i++) {
      const hit = retina.hits[i];
      if (!hit) continue;
      allHits++;
      const a = retina.azimuths[i];
      if (retina.lit && !retina.lit[i]) {
        darkHits++;
        inc(darkCount, hit.entityId, 1);
        inc(darkSin, hit.entityId, Math.sin(a));
        inc(darkCos, hit.entityId, Math.cos(a));
        continue;
      }
      inc(hitCount, hit.entityId, 1);
      // Moyenne d'angles (sinus et cosinus) : derrière soi, +170° et −170° font bien 180°, pas 0°.
      inc(sinSum, hit.entityId, Math.sin(a));
      inc(cosSum, hit.entityId, Math.cos(a));
    }
    report.dark = allHits > 0 && darkHits > Math.trunc(allHits / 2);
    const focusCount = new Map<string, number>();
    if (focus)
      for (let i = 0; i < focus.count; i++) {
        const hit = focus.hits[i];
        if (hit && (!focus.lit || focus.lit[i])) inc(focusCount, hit.entityId, 1);
      }

    // Seul ce qu'un rayon a touché est vu. Rien d'autre.
    this.visibleIds = new Set([...hitCount.keys(), ...focusCount.keys()]);
    this.focusId = focus ? focusId : null;
    // A-t-on réellement vu le fond du contenant ? (des rayons fovéaux qui touchent son fond intérieur)
    this.interiorSeen = false;
    const box = world.find(focusId);
    if (closeLook && focus && box && box.has(Traits.Container) && box.isOpen) {
      let floorHits = 0;
      const floorY = box.interiorFloorY;
      for (let i = 0; i < focus.count; i++) {
        const h = focus.hits[i];
        if (h && h.entityId === box.id && focus.origin.add(focus.directions[i].scale(h.distance)).y <= floorY + 0.01) floorHits++;
      }
      this.interiorSeen = floorHits >= 6;
    }
    const f = focusId != null && focus ? world.find(focusId) : null;
    report.focus = f ? definite(f) : null;

    for (const id of this.visibleIds) {
      const e = world.find(id);
      if (!e) continue;
      const count = hitCount.get(id) ?? 0;
      const azimuth = count > 0 ? Math.atan2(sinSum.get(id)!, cosSum.get(id)!) : relativeAzimuth(player, e.position);
      const distance = horizontalDistance(player.position, e);
      const p = new PerceivedEntity({
        id: e.id, name: indefinite(e), definiteName: definite(e), feminine: e.feminine, material: e.material,
        scenery: e.has(Traits.Scenery), description: e.description, fieldRatio: count / retina.count,
        distance: round1(distance), azimuthDegrees: Math.round((azimuth * 180) / Math.PI),
        direction: PerceptionAnalyzer.directionLabel(azimuth), withinReach: distance <= player.reach, seenUpClose: count === 0,
      });
      this.fillStateAndRelations(e, p);
      if (e.has(Traits.Creature)) {
        p.states.push("immobile");
        const before = this.creatureDistance.get(e.id);
        if (before !== undefined && distance < before - 0.5) p.states.push("plus proche que tout à l'heure");
        this.creatureDistance.set(e.id, distance);
      }
      if (!p.scenery && count > 0) p.partiallyHiddenBy = this.findOccluder(e, retina);
      report.visible.push(p);
    }

    // 2. Nouveauté, changements et saillance (ce qui mérite d'être dit en premier).
    for (const p of report.visible) {
      this.memory.annotate(p);
      p.salience = p.scenery
        ? p.fieldRatio * 0.5
        : p.fieldRatio * 10 + (p.isNew ? 0.5 : 0) + (p.changed ? 1 : 0) + 1 / (1 + p.distance) + (p.seenUpClose ? 1 : 0);
    }
    report.visible.sort((a, b) => b.salience - a.salience);

    // Dans le noir, de près : une forme qu'on ne peut pas nommer.
    for (const [id, count] of [...darkCount.entries()].sort((a, b) => b[1] - a[1])) {
      const e = world.find(id);
      if (count < 3 || this.visibleIds.has(id) || !e || e.has(Traits.Scenery)) continue;
      const distance = horizontalDistance(player.position, e);
      const visibility = room?.visibility ?? 0;
      if (distance > Math.max(2.5, (visibility === Infinity ? 0 : visibility) + 1.5)) continue;
      const azimuth = Math.atan2(darkSin.get(id)!, darkCos.get(id)!);
      const where = `${PerceptionAnalyzer.directionLabel(azimuth)}, à ${meters(round1(distance))}`;
      report.shapes.push(e.has(Traits.Chasm)
        ? `le sol qui semble s'interrompre, ${where}`
        : `une forme ${e.size.y > 1.2 ? "haute" : e.size.y < 0.4 ? "basse" : "sombre"}, ${where}`);
      if (report.shapes.length >= 3) break;
    }

    // 3. Souvenirs : ce que le joueur a vu dans cette pièce et ne voit plus.
    if (room)
      for (const m of this.memory.inRoom(room.id)) {
        if (this.visibleIds.has(m.id)) continue;
        const e = world.find(m.id);
        if (!e || e.has(Traits.Scenery) || world.isCarriedByPlayer(e)) continue;
        report.remembered.push({ id: m.id, name: m.name, lastKnown: m.lastKnown });
      }

    for (const item of world.carried) report.inventory.push(indefinite(item));
    return report;
  }

  /** Niveau d'un réservoir, en mots. */
  static level(ratio: number): string {
    if (ratio <= 0.001) return "vide";
    if (ratio < 0.1) return "presque vide";
    if (ratio < 0.35) return "au quart";
    if (ratio < 0.65) return "à moitié plein";
    if (ratio < 0.9) return "aux trois quarts";
    return "plein";
  }

  /** Faits sur une seule entité, même hors du champ de vision (pour « examiner »). */
  describe(e: Entity): PerceivedEntity {
    const player = this.world.player;
    const carried = this.world.isCarriedByPlayer(e);
    const distance = carried ? 0 : horizontalDistance(player.position, e);
    const azimuth = relativeAzimuth(player, e.position);
    const p = new PerceivedEntity({
      id: e.id, name: indefinite(e), definiteName: definite(e), feminine: e.feminine, material: e.material,
      scenery: e.has(Traits.Scenery), description: e.description, distance: round1(distance),
      azimuthDegrees: Math.round((azimuth * 180) / Math.PI),
      direction: carried ? "dans tes mains" : PerceptionAnalyzer.directionLabel(azimuth), withinReach: distance <= player.reach,
    });
    this.fillStateAndRelations(e, p);
    this.memory.annotate(p);
    return p;
  }

  private fillStateAndRelations(e: Entity, p: PerceivedEntity): void {
    const world = this.world;
    if (e.has(Traits.Openable)) {
      if (e.isOpen) p.states.push(agree(e, "ouvert", "ouverte"));
      else if (e.isLocked && e.code == null && e.keyId == null) p.states.push(agree(e, "bloqué", "bloquée"));
      else if (e.isLocked && e.code != null) p.states.push(agree(e, "fermé par un cadenas à code", "fermée par un cadenas à code"));
      else if (e.isLocked) p.states.push(agree(e, "fermé à clé", "fermée à clé"));
      else p.states.push(agree(e, "fermé", "fermée"));
    }
    // Contenu et dessus : seulement ce qui a été vu.
    if (e.has(Traits.Container) && e.isOpen) {
      for (const item of world.childrenOf(e, "in")) if (this.visibleIds.has(item.id)) p.contents.push(indefinite(item));
      // « Vide » seulement si on a regardé dedans de près.
      if (p.contents.length === 0 && this.focusId === e.id && this.interiorSeen) p.states.push("vide");
    }
    for (const item of world.childrenOf(e, "on")) if (this.visibleIds.has(item.id)) p.onTop.push(indefinite(item));

    const parent = world.find(e.parentId);
    if (e.placement === "on" && parent) p.relations.push("sur " + definite(parent));
    else if (e.placement === "in" && parent) p.relations.push("dans " + definite(parent));
    else if (e.placement === "free" && !e.has(Traits.Scenery)) {
      // Posée sur quelque chose sans lien explicite (ex. objet placé dans l'éditeur).
      const support = world.solids.find((o) => o !== e && !o.has(Traits.Scenery) && Math.abs(e.min.y - o.max.y) < 0.05 && overlapsXZ(e, o));
      if (support) p.relations.push("sur " + definite(support));
      else if (e.min.y > 0.6 && !e.has(Traits.Creature) && !e.has(Traits.Door)) {
        // En l'air, sans rien dessous : suspendu au plafond, accroché au mur, ou simplement en hauteur.
        const r = world.roomAt(e.position);
        const min = e.min, max = e.max;
        const ceiling = r != null && max.y >= r.max.y - 0.8;
        const wall = r != null && (min.x <= r.min.x + 0.1 || max.x >= r.max.x - 0.1 || min.z <= r.min.z + 0.1 || max.z >= r.max.z - 0.1);
        p.relations.push(ceiling && !wall ? agree(e, "suspendu au plafond", "suspendue au plafond")
          : wall ? agree(e, "accroché au mur", "accrochée au mur") : "en hauteur");
      }
    }

    if (e.isLight) {
      p.states.push(e.lit ? agree(e, "allumé", "allumée") : agree(e, "éteint", "éteinte"));
      if (e.fuel != null && e.fuelCapacity > 0) p.states.push("réservoir " + PerceptionAnalyzer.level(e.fuel / e.fuelCapacity));
    }
    if (e.dialValue != null) p.states.push(agree(e, "réglé", "réglée") + " sur " + Entity.dialLabel(e.dialValue));
    if (e.readableText != null) p.states.push("quelque chose y est écrit");
    if (e.oil != null) p.states.push(e.oil <= 0.5 ? "vide" : "contient de l'huile");
    if (e.matchCount != null)
      p.states.push(e.matchCount <= 0 ? "vide" : e.matchCount === 1 ? "une seule allumette" : `${e.matchCount} allumettes`);

    if (e.has(Traits.Door)) {
      const here = world.currentRoom?.id;
      if (e.roomA !== here && e.roomB !== here) {
        // Une porte d'une autre pièce, vue de loin : entre quoi et quoi.
        const a = world.rooms.find((r) => r.id === e.roomA), b = world.rooms.find((r) => r.id === e.roomB);
        if (a && b) p.relations.push(`entre ${a.definite} et ${b.definite}`);
      } else {
        const otherId = e.roomA === here ? e.roomB : e.roomA;
        const other = world.rooms.find((r) => r.id === otherId);
        if (other) p.relations.push("mène vers " + other.definite);
      }
    }

    if ((e.placement === "free" || e.placement === "on") && !e.has(Traits.Scenery) && !e.has(Traits.Door)) {
      let best: Entity | null = null, bestGap = 0.5;
      for (const o of world.solids) {
        if (o === e || o.has(Traits.Scenery) || o.id === e.parentId || o.parentId === e.id || o.placement === "in") continue;
        const g = gap(e, o);
        // À égalité (à la précision près), le premier dans l'ordre du monde : résultat stable.
        if (g < bestGap - 1e-5) { bestGap = g; best = o; }
      }
      if (best) p.relations.push("à côté " + ofDefinite(best));
    }
  }

  /** Quelle entité masque une partie de celle-ci ? (rayons qui auraient dû la toucher mais ont touché autre chose avant.) */
  private findOccluder(e: Entity, retina: Retina): string | null {
    let visible = 0, hidden = 0;
    const occluders = new Map<string, number>();
    const min = e.min, max = e.max;
    for (let i = 0; i < retina.count; i++) {
      const d = rayAabb(retina.origin, retina.directions[i], min, max, 100);
      if (d == null) continue;
      const hit = retina.hits[i];
      if (!hit) continue;
      if (hit.entityId === e.id) { visible++; continue; }
      if (hit.distance >= d - 0.01) continue;
      const other = this.world.find(hit.entityId);
      if (!other || other.parentId === e.id || e.parentId === other.id) continue;
      // Le sol ne « cache » rien : il masque seulement ce qui est sous lui (le fond d'un gouffre).
      if (other.has(Traits.Scenery) && other.max.y <= 0.05) continue;
      hidden++;
      occluders.set(other.id, (occluders.get(other.id) ?? 0) + 1);
    }
    if (visible === 0 || hidden < Math.max(2, (visible + hidden) * 0.15)) return null;
    const best = [...occluders.entries()].sort((a, b) => b[1] - a[1])[0][0];
    return definite(this.world.get(best));
  }

  static directionLabel(azimuthRadians: number): string {
    const deg = (azimuthRadians * 180) / Math.PI;
    const a = Math.abs(deg);
    const side = deg > 0 ? "à droite" : "à gauche";
    if (a > 135) return "derrière toi";
    if (a > 55) return side;
    if (a > 18) return "devant, " + side;
    return "devant toi";
  }

  static cardinal(yaw: number): string {
    // yaw 0 = nord (-Z), π/2 = ouest, -π/2 = est, π = sud.
    const deg = ((((yaw * 180) / Math.PI) % 360) + 360) % 360;
    if (deg < 45 || deg >= 315) return "le nord";
    if (deg < 135) return "l'ouest";
    if (deg < 225) return "le sud";
    return "l'est";
  }
}
