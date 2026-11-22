import { Vec3 } from "../math";
import { type Entity, Traits } from "./entity";
import type { WorldState } from "./worldState";

/** Pourquoi on ne peut pas se tenir à un endroit. */
export type NavBlock =
  | "none"
  /** Pas de sol sous les pieds (bord du monde). */
  | "noFloor"
  /** Un gouffre : pas de sol. */
  | "chasm"
  /** Un mur, un meuble, une porte fermée… occupe la place du corps. */
  | "obstacle";

export interface Probe { readonly kind: NavBlock; readonly by: Entity | null }

/** Un chemin trouvé : les points à suivre, et ce qu'on a dû ignorer pour le trouver (voir `allow`). */
export class Route {
  readonly points: Vec3[] = [];
  readonly crossed: Entity[] = [];
  get end(): Vec3 { return this.points.length > 0 ? this.points[this.points.length - 1] : Vec3.zero; }
}

/** Boîte d'un solide, précalculée (les getters min/max créeraient des vecteurs à chaque appel). */
interface SolidBox {
  readonly e: Entity;
  readonly minX: number; readonly minY: number; readonly minZ: number;
  readonly maxX: number; readonly maxY: number; readonly maxZ: number;
  readonly chasm: boolean; readonly openDoor: boolean;
}

/** File de priorité (tas binaire). */
class MinHeap<T> {
  private readonly items: { item: T; key: number }[] = [];
  get count(): number { return this.items.length; }
  push(item: T, key: number): void {
    const a = this.items;
    a.push({ item, key });
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p].key <= a[i].key) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): T {
    const a = this.items;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l].key < a[m].key) m = l;
        if (r < a.length && a[r].key < a[m].key) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top.item;
  }
}

/**
 * Navigation sur une grille posée au sol : une case est praticable s'il y a un sol sous les pieds
 * (dessus d'un objet à hauteur de marche) et si rien n'occupe la place du corps. Un gouffre est
 * simplement un endroit sans sol ; une planche posée en travers redevient un sol. La grille est
 * recalculée à chaque usage : pousser, ouvrir ou poser quelque chose change immédiatement les chemins.
 */
export class Navigation {
  static readonly cellSize = 0.2;
  /** Hauteur de marche franchissable (un seuil, une planche, pas une table). */
  static readonly stepHeight = 0.35;
  static readonly bodyRadius = 0.25;
  static readonly bodyHeight = 1.8;

  private readonly solids: SolidBox[];
  private readonly originX: number;
  private readonly originZ: number;
  private readonly width: number;
  private readonly depth: number;
  private readonly feetY: number;
  private readonly cells = new Map<number, Probe>();

  /** walker : qui marche (une créature) ; son propre corps n'est pas un obstacle. Null : le joueur. */
  constructor(world: WorldState, walker: Entity | null = null) {
    this.solids = world.solids.filter((e) => e !== walker).map((e) => {
      const min = e.min, max = e.max;
      return {
        e, minX: min.x, minY: min.y, minZ: min.z, maxX: max.x, maxY: max.y, maxZ: max.z,
        chasm: e.has(Traits.Chasm), openDoor: e.has(Traits.Door) && e.isOpen,
      };
    });
    this.feetY = walker ? walker.min.y : world.player.position.y;
    let min = new Vec3(Infinity, Infinity, Infinity), max = new Vec3(-Infinity, -Infinity, -Infinity);
    for (const r of world.rooms) {
      min = Vec3.min(min, r.min);
      max = Vec3.max(max, r.max);
    }
    if (world.rooms.length === 0) { min = new Vec3(-10, -10, -10); max = new Vec3(10, 10, 10); }
    this.originX = min.x - 0.5;
    this.originZ = min.z - 0.5;
    this.width = Math.ceil((max.x - min.x + 1) / Navigation.cellSize);
    this.depth = Math.ceil((max.z - min.z + 1) / Navigation.cellSize);
  }

  /** Peut-on se tenir debout ici ? Sinon, pourquoi, et à cause de quoi. */
  probe(feet: Vec3): Probe {
    const fy = this.feetY, r = Navigation.bodyRadius;
    for (const o of this.solids) {
      if (o.chasm) continue;
      // Le battant d'une porte ouverte se rabat contre le mur : on le contourne sans y penser.
      if (o.openDoor) continue;
      // Plus haut qu'une marche, et pas au-dessus de la tête : ça occupe la place du corps.
      if (o.maxY <= fy + Navigation.stepHeight || o.minY >= fy + Navigation.bodyHeight) continue;
      if (feet.x > o.minX - r && feet.x < o.maxX + r && feet.z > o.minZ - r && feet.z < o.maxZ + r) return { kind: "obstacle", by: o.e };
    }
    let chasm: Entity | null = null;
    for (const o of this.solids) {
      // Sous les pieds : bords compris (deux sols qui se touchent ne laissent pas de fente).
      if (!(feet.x >= o.minX - 0.001 && feet.x <= o.maxX + 0.001 && feet.z >= o.minZ - 0.001 && feet.z <= o.maxZ + 0.001)) continue;
      if (o.chasm) { chasm ??= o.e; continue; }
      if (o.maxY >= fy - 0.2 && o.maxY <= fy + Navigation.stepHeight) return { kind: "none", by: null };
    }
    return chasm ? { kind: "chasm", by: chasm } : { kind: "noFloor", by: null };
  }

  isWalkable(feet: Vec3): boolean { return this.probe(feet).kind === "none"; }

  /** La case praticable la plus proche (pour se dégager d'un obstacle), dans un rayon donné. */
  nearestWalkable(feet: Vec3, maxRadius = 1.0): Vec3 | null {
    if (this.isWalkable(feet)) return feet;
    let best: Vec3 | null = null, bestDistance = Infinity;
    const n = Math.ceil(maxRadius / Navigation.cellSize);
    const [ci, cj] = this.cellOf(feet);
    for (let i = ci - n; i <= ci + n; i++)
      for (let j = cj - n; j <= cj + n; j++) {
        if (i < 0 || j < 0 || i >= this.width || j >= this.depth || this.cell(i, j).kind !== "none") continue;
        const c = this.center(i, j);
        const d = (c.x - feet.x) ** 2 + (c.z - feet.z) ** 2;
        if (d <= maxRadius * maxRadius && d < bestDistance) { bestDistance = d; best = c; }
      }
    return best;
  }

  private key(i: number, j: number): number { return i * 100_000 + j; }
  center(i: number, j: number): Vec3 {
    return new Vec3(this.originX + (i + 0.5) * Navigation.cellSize, this.feetY, this.originZ + (j + 0.5) * Navigation.cellSize);
  }
  cellOf(p: Vec3): [number, number] {
    return [Math.floor((p.x - this.originX) / Navigation.cellSize), Math.floor((p.z - this.originZ) / Navigation.cellSize)];
  }
  cell(i: number, j: number): Probe {
    const k = this.key(i, j);
    let c = this.cells.get(k);
    if (!c) { c = this.probe(this.center(i, j)); this.cells.set(k, c); }
    return c;
  }
  /** Taille de la grille (pour l'affichage de débug). */
  get gridSize(): { width: number; depth: number } { return { width: this.width, depth: this.depth }; }

  /**
   * Plus court chemin (A*, 8 directions) depuis `start` jusqu'à une case qui satisfait `goal`.
   * `allow` permet de traverser certains obstacles (pour expliquer ce qui bloque) : ils sont listés dans `route.crossed`.
   * `forbidden` : endroits où ce marcheur refuse d'aller, même praticables (une créature : la lumière).
   */
  findPath(start: Vec3, goal: (p: Vec3) => boolean, toward: Vec3, goalRadius = 0,
           allow?: (kind: NavBlock, by: Entity | null) => boolean, forbidden?: (p: Vec3) => boolean): Route | null {
    const passable = (i: number, j: number): boolean => {
      if (i < 0 || j < 0 || i >= this.width || j >= this.depth) return false;
      if (forbidden && forbidden(this.center(i, j))) return false;
      const c = this.cell(i, j);
      return c.kind === "none" || (allow !== undefined && allow(c.kind, c.by));
    };
    const h = (i: number, j: number): number => {
      const c = this.center(i, j);
      return Math.max(0, Math.sqrt((c.x - toward.x) ** 2 + (c.z - toward.z) ** 2) - goalRadius);
    };

    // Coincé dans un obstacle (une porte qui vient de s'ouvrir…) : on part de la case libre la plus proche.
    if (!this.isWalkable(start)) {
      const free = this.nearestWalkable(start, 0.8);
      if (free) start = free;
    }
    const [si, sj] = this.cellOf(start);
    const startKey = this.key(si, sj);
    const open = new MinHeap<[number, number]>();
    const g = new Map<number, number>([[startKey, 0]]);
    const parent = new Map<number, [number, number]>();
    const closed = new Set<number>();
    open.push([si, sj], h(si, sj));
    let found: [number, number] | null = null;

    for (let expanded = 0; open.count > 0 && expanded < 40_000; expanded++) {
      const [ci, cj] = open.pop();
      const ck = this.key(ci, cj);
      if (closed.has(ck)) continue;
      closed.add(ck);
      // La case de départ compte même si on y est un peu à l'étroit.
      if ((ck !== startKey || passable(ci, cj)) && goal(this.center(ci, cj)) && this.cell(ci, cj).kind === "none") {
        found = [ci, cj];
        break;
      }
      for (let di = -1; di <= 1; di++)
        for (let dj = -1; dj <= 1; dj++) {
          if (di === 0 && dj === 0) continue;
          const ni = ci + di, nj = cj + dj;
          if (!passable(ni, nj)) continue;
          // En diagonale, pas de coin coupé.
          if (di !== 0 && dj !== 0 && (!passable(ci + di, cj) || !passable(ci, cj + dj))) continue;
          const nk = this.key(ni, nj);
          const cost = g.get(ck)! + (di !== 0 && dj !== 0 ? Math.SQRT2 : 1) * Navigation.cellSize;
          const known = g.get(nk);
          if (known !== undefined && known <= cost) continue;
          g.set(nk, cost);
          parent.set(nk, [ci, cj]);
          open.push([ni, nj], cost + h(ni, nj));
        }
    }
    if (!found) return null;

    const cells: [number, number][] = [];
    for (let c = found; this.key(c[0], c[1]) !== startKey; c = parent.get(this.key(c[0], c[1]))!) cells.unshift(c);
    const route = new Route();
    for (const [i, j] of cells) {
      route.points.push(this.center(i, j));
      const { kind, by } = this.cell(i, j);
      if (kind !== "none" && by && !route.crossed.includes(by)) route.crossed.push(by);
    }
    if (route.points.length === 0) route.points.push(new Vec3(start.x, this.feetY, start.z));
    return route;
  }
}
