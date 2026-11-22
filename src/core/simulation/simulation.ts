import type { WorldState } from "../world/worldState";

/** Importance d'un avis : décide s'il interrompt le silence du joueur, et comment il est lu. */
export const NoticePriority = {
  /** Atmosphère : seulement si le joueur attend depuis un moment, et rarement. */
  Ambiance: 0,
  /** À dire tout de suite (« la flamme baisse », « une horloge sonne »). */
  Avertissement: 1,
  /** À dire tout de suite et en coupant la voix. */
  Urgent: 2,
} as const;
export type NoticePriority = (typeof NoticePriority)[keyof typeof NoticePriority];
export const priorityNames: Record<NoticePriority, string> = { 0: "Ambiance", 1: "Avertissement", 2: "Urgent" };

/** Quelque chose que le monde a fait sans le joueur et qui mérite d'être dit. */
export interface WorldNotice {
  readonly text: string;
  readonly priority: NoticePriority;
  readonly tone?: string;
  /** Identité de l'avis (« son:veilleur:net:derrière la porte ») : le même n'est pas redit avant un moment. */
  readonly key?: string;
}

export function notice(text: string, priority: NoticePriority = NoticePriority.Avertissement, tone?: string, key?: string): WorldNotice {
  return { text, priority, tone, key };
}

/** Un système qui fait vivre le monde avec le temps : carburant d'une lampe, créature, sons, ambiance… */
export interface Simulation {
  /** dt : secondes de jeu écoulées depuis le dernier appel (petits pas, une seconde au plus). */
  tick(world: WorldState, dt: number, notices: WorldNotice[]): void;
}

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
export class SeededRandom {
  private state: number;
  constructor(seed: number) { this.state = seed >>> 0; }
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  nextInt(max: number): number { return Math.floor(this.next() * max); }
}

/**
 * Ambiance : de temps en temps, une phrase d'atmosphère propre à la pièce où se trouve le joueur.
 * Tirage reproductible (graine fixe), jamais deux fois la même d'affilée.
 */
export class AmbientSimulation implements Simulation {
  private readonly random: SeededRandom;
  private nextIn: number;
  private last: string | null = null;

  constructor(seed = 7, private readonly minInterval = 90, private readonly maxInterval = 180) {
    this.random = new SeededRandom(seed);
    this.nextIn = this.nextDelay();
  }

  private nextDelay(): number { return this.minInterval + this.random.next() * (this.maxInterval - this.minInterval); }

  tick(world: WorldState, dt: number, notices: WorldNotice[]): void {
    this.nextIn -= dt;
    if (this.nextIn > 0) return;
    this.nextIn = this.nextDelay();
    const lines = world.currentRoom?.ambientLines;
    if (!lines || lines.length === 0) return;
    let choices = lines.filter((l) => l !== this.last);
    if (choices.length === 0) choices = lines;
    this.last = choices[this.random.nextInt(choices.length)];
    notices.push(notice(this.last, NoticePriority.Ambiance, "mystérieux"));
  }
}
