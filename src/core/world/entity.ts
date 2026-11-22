import { Vec3 } from "../math";
import { type Box, type Part, partWorldBox } from "./part";
import { normalize, wordsToDigits } from "./text";

/** Où se trouve une entité par rapport aux autres. */
export type Placement =
  /** Posée librement dans le monde (sol, mur, meuble fixe…). */
  | "free"
  /** Posée sur une autre entité (parentId). */
  | "on"
  /** Rangée dans une autre entité (parentId). */
  | "in"
  /** Portée par le joueur. */
  | "carried";

/** Traits d'une entité (drapeaux). */
export const Traits = {
  None: 0,
  /** Peut être pris et porté. */
  Portable: 1 << 0,
  /** Peut être poussé (se déplace d'un pas). */
  Pushable: 1 << 1,
  /** On peut poser des choses dessus. */
  Surface: 1 << 2,
  /** On peut ranger des choses dedans. */
  Container: 1 << 3,
  /** Peut être ouvert / fermé. */
  Openable: 1 << 4,
  /** Passage entre deux pièces. */
  Door: 1 << 5,
  /** Élément de décor (murs, sol) : décrit brièvement. */
  Scenery: 1 << 6,
  /** Gouffre, fosse, vide : se voit mais ne porte pas ; on le traverse sur quelque chose posé en travers. */
  Chasm: 1 << 7,
  /** Une créature qui se déplace seule (le Veilleur). */
  Creature: 1 << 8,
} as const;
export type TraitName = Exclude<keyof typeof Traits, "None">;
export const traitNames = Object.keys(Traits).filter((k) => k !== "None") as TraitName[];

/** Les champs qu'on donne pour créer une entité (le reste a des valeurs par défaut). */
export type EntityInit = Partial<Omit<Entity, "aliases" | "parts" | "id" | "name">> & {
  id: string;
  name: string;
  aliases?: string[];
  parts?: Part[];
};

/**
 * Une chose du monde. Le volume est une boîte alignée sur les axes (AABB), suffisant pour la perception
 * et les relations spatiales. Repère : Y vers le haut, -Z vers le « nord ».
 */
export class Entity {
  readonly id: string;
  /** Nom sans article, ex. « table en bois ». */
  name: string;
  feminine = false;
  /** Autres mots par lesquels le joueur peut la désigner. */
  readonly aliases: string[] = [];
  description = "";
  material = "";
  traits = 0;

  position: Vec3 = Vec3.zero;
  size: Vec3 = new Vec3(1, 1, 1);

  placement: Placement = "free";
  parentId: string | null = null;

  isOpen = false;
  isLocked = false;
  /** Id de l'entité qui déverrouille celle-ci. */
  keyId: string | null = null;

  /** Pour une porte : position/taille du battant quand elle est ouverte. */
  openPosition: Vec3 | null = null;
  openSize: Vec3 | null = null;
  /** Position/taille fermée, gardées tant qu'une porte est ouverte. */
  closedPositionStore: Vec3 = Vec3.zero;
  closedSizeStore: Vec3 = Vec3.zero;

  // ----- Lumière et carburant -----
  /** Portée de la lumière allumée, en mètres (0 : ce n'est pas une source de lumière). */
  lightRadius = 0;
  lit = false;
  /** Carburant restant, en secondes de flamme (null : inépuisable). */
  fuel: number | null = null;
  fuelCapacity = 0;
  /** Huile contenue, en secondes de flamme (burette, bidon) : de quoi remplir une lampe. */
  oil: number | null = null;
  /** Allumettes restantes : de quoi allumer une lampe. */
  matchCount: number | null = null;

  // ----- Outils d'escape game -----
  /** Texte qu'on peut lire dessus : donné tel quel au joueur. */
  readableText: string | null = null;
  /** Code (chiffres) d'un cadenas à code. */
  code: string | null = null;
  /** Cadran réglable : valeur actuelle, forme canonique « 4:10 ». */
  dialValue: string | null = null;
  /** La valeur qui résout l'énigme. */
  dialSolution: string | null = null;

  /** Pour une porte : les deux pièces qu'elle relie. */
  roomA: string | null = null;
  roomB: string | null = null;

  /** Parties d'une entité composée (boîte creuse…). Vide = une seule boîte pleine. */
  readonly parts: Part[] = [];

  constructor(init: EntityInit) {
    const { aliases, parts, ...rest } = init;
    this.id = init.id;
    this.name = init.name;
    Object.assign(this, rest);
    if (aliases) this.aliases.push(...aliases);
    if (parts) this.parts.push(...parts);
  }

  get isLight(): boolean { return this.lightRadius > 0; }
  get isDial(): boolean { return this.dialValue != null; }

  /** Portée réelle : elle recule quand le réservoir est presque vide (la flamme baisse). */
  get effectiveLightRadius(): number {
    if (!this.lit || !this.isLight) return 0;
    if (this.fuel == null || this.fuelCapacity <= 0) return this.lightRadius;
    const ratio = this.fuel / this.fuelCapacity;
    return ratio >= 0.2 ? this.lightRadius : this.lightRadius * (0.4 + 3 * ratio);
  }

  /** Position/taille de l'entité fermée (pour une porte : l'embrasure). */
  get closedPosition(): Vec3 { return this.isOpen && this.openPosition ? this.closedPositionStore : this.position; }
  get closedSize(): Vec3 { return this.isOpen && this.openSize ? this.closedSizeStore : this.size; }

  has(t: number): boolean { return (this.traits & t) === t; }

  /**
   * Calcule la position du battant ouvert d'une porte : pivot sur le bord +X (ou +Z), ouverte à fond
   * vers `towardRoomCenter`, à plat contre le mur.
   */
  setupDoorSwing(towardRoomCenter: Vec3): void {
    if (this.openPosition && this.openSize) return;
    const p = this.position, s = this.size;
    if (s.z <= s.x) {
      const w = s.x, t = s.z, side = towardRoomCenter.z >= p.z ? 1 : -1;
      this.openPosition = new Vec3(p.x + w, p.y, p.z + side * t);
    } else {
      const w = s.z, t = s.x, side = towardRoomCenter.x >= p.x ? 1 : -1;
      this.openPosition = new Vec3(p.x + side * t, p.y, p.z + w);
    }
    this.openSize = s;
  }

  /** Encombrement global (fermé), utilisé pour les relations et la portée. */
  get min(): Vec3 { return this.position.sub(this.size.scale(0.5)); }
  get max(): Vec3 { return this.position.add(this.size.scale(0.5)); }

  /** Les boîtes physiques réelles (celles que les rayons peuvent toucher), selon l'état ouvert/fermé. */
  boxes(): Box[] {
    if (this.parts.length === 0) return [{ min: this.min, max: this.max }];
    return this.parts.map((p) => partWorldBox(p, this.position, this.isOpen));
  }

  /** Hauteur du fond intérieur d'un contenant (dessus de la partie « fond », sinon le bas). */
  get interiorFloorY(): number {
    for (const part of this.parts)
      if (!part.hinge && part.offset.y < 0 && part.size.y < this.size.y / 4 && part.size.x >= this.size.x * 0.9)
        return this.position.y + part.offset.y + part.size.y / 2;
    return this.min.y;
  }

  setOpen(open: boolean): void {
    if (open === this.isOpen) return;
    if (this.has(Traits.Door) && this.openPosition && this.openSize) {
      if (open) {
        this.closedPositionStore = this.position;
        this.closedSizeStore = this.size;
        this.position = this.openPosition;
        this.size = this.openSize;
      } else {
        this.position = this.closedPositionStore;
        this.size = this.closedSizeStore;
      }
    }
    this.isOpen = open;
  }

  matches(normalizedWords: string): boolean {
    if (normalize(this.name) === normalizedWords) return true;
    return this.aliases.some((a) => normalize(a) === normalizedWords);
  }

  toString(): string { return this.id; }

  /** « 4 h 10 », « 4h10 », « 4:10 », « quatre heures dix » → « 4:10 ». */
  static canonicalDial(value: string): string {
    const groups = (wordsToDigits(normalize(value)).match(/\d+/g) ?? []).map((g) => String(parseInt(g, 10)));
    // « 4 h », « midi » : heure pile. (Solution et valeur passent par la même forme, donc « 7 » vaut « 7:00 ».)
    if (groups.length === 1) groups.push("0");
    return groups.map((g, i) => (i === 0 ? g : g.padStart(2, "0"))).join(":");
  }

  /** « 4:10 » → « 4 h 10 » ; « 12:00 » → « 12 h ». */
  static dialLabel(value: string): string {
    const parts = value.split(":");
    if (parts.length !== 2) return value;
    return parts[1] === "00" ? `${parts[0]} h` : `${parts[0]} h ${parts[1]}`;
  }

  /** « 4 1 3 », « 4-1-3 », « quatre un trois » → « 413 ». */
  static canonicalCode(value: string): string {
    return [...wordsToDigits(normalize(value))].filter((c) => c >= "0" && c <= "9").join("");
  }
}
