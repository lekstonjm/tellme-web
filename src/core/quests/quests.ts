import type { Vec3 } from "../math";
import { type NoticePriority, NoticePriority as Priority, type WorldNotice, notice } from "../simulation/simulation";
import type { WorldState } from "../world/worldState";

export const eventKinds = [
  "Taken", "Dropped", "PlacedOn", "PlacedIn", "Opened", "Closed", "Unlocked", "Pushed", "EnteredRoom", "Examined",
  "Lit", "Extinguished", "Filled",
  /** Le joueur a lu un texte (subject). */
  "Read",
  /** Une énigme est résolue : bon code composé, cadran réglé sur la bonne valeur (subject). */
  "Solved",
  /** Un cadran a été réglé (subject), sur object (« 4:10 »). */
  "DialSet",
] as const;
export type EventKind = (typeof eventKinds)[number];

/** Quelque chose qui vient de se passer dans la simulation. */
export interface GameEvent {
  readonly kind: EventKind;
  readonly subject: string;
  readonly object?: string | null;
}
export function gameEvent(kind: EventKind, subject: string, object?: string | null): GameEvent {
  return { kind, subject, object: object ?? null };
}

export type QuestStatus = "Inactive" | "Active" | "Completed";

export interface Quest {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  status: QuestStatus;
}

export class QuestLog {
  readonly all: Quest[] = [];
  get(id: string): Quest | undefined { return this.all.find((q) => q.id === id); }
  get active(): Quest[] { return this.all.filter((q) => q.status === "Active"); }
}

/**
 * Déclencheur déclaratif : « quand [événement] sur [sujet] (avec [objet]), alors [message], [effets] et [quête] ».
 */
export interface TriggerDef {
  readonly id: string;
  readonly on?: EventKind;
  /** Id de l'entité (ou de la pièce pour EnteredRoom). Absent = n'importe laquelle. */
  readonly subject?: string | null;
  readonly object?: string | null;
  readonly message?: string;
  readonly questId?: string | null;
  readonly setQuestStatus?: QuestStatus | null;
  /** Une seule fois (par défaut). */
  readonly once?: boolean;
  /** Effets sur le monde : déverrouiller, ouvrir une entité. */
  readonly unlockId?: string | null;
  readonly openId?: string | null;
  /** Fin de partie déclenchée (« victoire »). */
  readonly ending?: string | null;
  /** Fait apparaître une entité (cachée dans un meuble) à cet endroit, posée librement. */
  readonly revealId?: string | null;
  readonly revealAt?: Vec3 | null;
  /** Déclencheur temporel : quand l'horloge du jeu atteint ce nombre de secondes. */
  readonly atSeconds?: number | null;
  /** Le message est un son émis ici : on l'entend, ou pas, selon la distance et les portes. */
  readonly soundPosition?: Vec3 | null;
  readonly onomatopoeia?: string | null;
  readonly loudness?: number;
  /** Importance du message quand il survient pendant que le joueur ne fait rien. */
  readonly priority?: NoticePriority;
  fired?: boolean;
}

export function triggerMatches(t: TriggerDef, ev: GameEvent): boolean {
  return t.atSeconds == null && ev.kind === t.on && (t.subject == null || t.subject === ev.subject) &&
    (t.object == null || t.object === ev.object);
}

function apply(world: WorldState, t: TriggerDef): void {
  if (t.ending != null) world.ending ??= t.ending;
  const revealed = world.find(t.revealId);
  if (revealed && t.revealAt) {
    revealed.placement = "free";
    revealed.parentId = null;
    revealed.position = t.revealAt;
  }
  const locked = world.find(t.unlockId);
  if (locked) locked.isLocked = false;
  const opened = world.find(t.openId);
  if (opened) {
    opened.isLocked = false;
    opened.setOpen(true);
  }
}

/** Applique les déclencheurs aux événements du tour. Renvoie les messages narratifs produits. */
export function processTriggers(world: WorldState, events: Iterable<GameEvent>): string[] {
  const messages: string[] = [];
  for (const ev of events) {
    for (const t of world.triggers) {
      if ((t.once ?? true) && t.fired) continue;
      if (!triggerMatches(t, ev)) continue;
      t.fired = true;
      apply(world, t);
      if (t.message && t.message.trim()) messages.push(t.message);
      const q = t.questId ? world.quests.get(t.questId) : undefined;
      if (q && t.setQuestStatus) {
        q.status = t.setQuestStatus;
        if (t.setQuestStatus === "Completed") messages.push(`[Quête accomplie : ${q.title}]`);
        if (t.setQuestStatus === "Active") messages.push(`[Nouvelle quête : ${q.title}]`);
      }
    }
  }
  return messages;
}

/** Déclencheurs temporels atteints entre deux instants : leurs messages, comme des avis. */
export function processTime(world: WorldState, from: number, to: number, notices: WorldNotice[]): void {
  for (const t of world.triggers) {
    const at = t.atSeconds;
    if (at == null || ((t.once ?? true) && t.fired) || at <= from || at > to) continue;
    t.fired = true;
    apply(world, t);
    const priority = t.priority ?? Priority.Avertissement;
    if (t.soundPosition)
      world.sounds.push({
        position: t.soundPosition, loudness: t.loudness ?? 60, description: t.message ?? "", sourceId: t.id,
        onomatopoeia: t.onomatopoeia ?? undefined,
      });
    else if (t.message && t.message.trim()) notices.push(notice(t.message, priority));
    const q = t.questId ? world.quests.get(t.questId) : undefined;
    if (q && t.setQuestStatus) {
      q.status = t.setQuestStatus;
      if (t.setQuestStatus === "Active") notices.push(notice(`[Nouvelle quête : ${q.title}]`, priority));
      if (t.setQuestStatus === "Completed") notices.push(notice(`[Quête accomplie : ${q.title}]`, priority));
    }
  }
}
