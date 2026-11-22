/**
 * Le temps du jeu, en secondes depuis le début de la partie, et l'heure de la nuit qu'il représente.
 * Les actions coûtent du temps (marcher, ouvrir…) et le temps s'écoule aussi quand on attend.
 */
export class WorldClock {
  /** Secondes écoulées depuis le début de la partie. */
  seconds = 0;
  /** Heure affichée au début de la partie, en minutes après minuit (3 h 00 par défaut). */
  readonly startMinutes: number;
  /** Fin de la nuit (l'aube), en secondes de jeu ; null : pas de limite. */
  readonly dawnSeconds: number | null;

  constructor(options: { startMinutes?: number; dawnSeconds?: number | null } = {}) {
    this.startMinutes = options.startMinutes ?? 3 * 60;
    this.dawnSeconds = options.dawnSeconds ?? null;
  }

  get isDawn(): boolean { return this.dawnSeconds != null && this.seconds >= this.dawnSeconds; }

  /** « 3 h 42 ». */
  get label(): string {
    const minutes = (this.startMinutes + Math.trunc(this.seconds / 60)) % (24 * 60);
    return `${Math.trunc(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
  }

  /** Minutes avant l'aube (null sans aube). */
  get minutesToDawn(): number | null {
    return this.dawnSeconds != null ? Math.ceil(Math.max(0, this.dawnSeconds - this.seconds) / 60) : null;
  }
}
