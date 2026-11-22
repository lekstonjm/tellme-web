import type { Vec3 } from "../math";
import type { GameEvent } from "../quests/quests";

export const verbs = [
  "Unknown", "Look", "Examine", "GoTo", "Turn", "Step", "Take", "Drop", "PutOn", "PutIn", "Open", "Close", "Unlock",
  "Push", "Enter", "Inventory", "Quests", "Help", "Quit",
  /** Laisser passer le temps (amount secondes, 10 par défaut). */
  "Wait",
  /** Allumer une lumière (il faut des allumettes). */
  "Light", "Extinguish",
  /** Remplir target (une lampe) avec secondary (de l'huile). */
  "Fill",
  /** Lire un texte (target) : il est donné tel quel. */
  "Read",
  /** Composer un code (value) sur un cadenas (target). */
  "EnterCode",
  /** Régler un cadran (target) sur une valeur (value : « 4 h 10 »). */
  "SetDial",
] as const;
export type Verb = (typeof verbs)[number];

export type TurnDirection = "Left" | "Right" | "Back" | "North" | "South" | "East" | "West";

/** Action structurée, produite par le parseur (mots-clés ou LLM) et validée par la simulation. */
export interface GameAction {
  readonly verb: Verb;
  readonly target?: string | null;
  readonly secondary?: string | null;
  readonly direction?: TurnDirection | null;
  readonly backward?: boolean;
  readonly amount?: number | null;
  readonly value?: string | null;
  /** Message du parseur quand il n'a pas compris ou hésite (« Quelle boîte ? »). */
  readonly parserMessage?: string | null;
}

export function action(verb: Verb, fields: Omit<GameAction, "verb"> = {}): GameAction {
  return { verb, ...fields };
}

export interface Noise { readonly where: Vec3; readonly loudness: number; readonly what: string }

export class ActionResult {
  success = false;
  /** Faits produits par la simulation, en français simple. Le narrateur les reformule. */
  readonly outcomes: string[] = [];
  readonly events: GameEvent[] = [];
  /** Le joueur demande une description complète de ce qu'il voit. */
  fullLook = false;
  /** Entité examinée en détail. */
  examinedId: string | null = null;
  /** Ce que le joueur se met à regarder attentivement (vision fovéale). */
  focusId: string | null = null;
  /** La vue a changé (déplacement, rotation) : redécrire la scène. */
  viewChanged = false;
  quit = false;
  /** Réponse « méta » qui ne passe pas par la narration (aide, inventaire…). */
  system = false;
  /** Texte lu (verbe lire) : affiché et lu tel quel, après la narration. */
  readText: string | null = null;
  /** Temps de jeu que prend l'action, en secondes (marche comprise). */
  duration = 0;
  /** Bruits que fait le joueur. */
  readonly noises: Noise[] = [];

  constructor(init: Partial<Pick<ActionResult, "success" | "fullLook" | "viewChanged" | "focusId" | "examinedId" | "quit" | "system" | "duration">> = {}) {
    Object.assign(this, init);
  }

  static ok(init: ConstructorParameters<typeof ActionResult>[0] = {}): ActionResult {
    return new ActionResult({ success: true, ...init });
  }

  static fail(message: string): ActionResult {
    const r = new ActionResult({ success: false });
    r.outcomes.push(message);
    return r;
  }
}
