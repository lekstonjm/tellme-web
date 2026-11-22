import { type GameAction, type TurnDirection, type Verb, action } from "../actions/action";
import { type CommandParser, KeywordParser, type ParseContext } from "./keywordParser";
import type { LlmClient } from "./llm";

const systemPrompt = `Tu es l'analyseur de commandes d'un jeu d'aventure textuel en français.
Tu reçois la phrase du joueur et la liste des choses qu'il peut désigner (avec leur id).
Réponds UNIQUEMENT par un objet JSON, sans texte autour, de la forme :
{"verb": "...", "target": "id ou null", "secondary": "id ou null", "direction": "left|right|back|north|south|east|west ou null", "backward": false, "amount": null, "value": null}

Verbes possibles :
- look : regarder autour de soi, description complète du lieu (« regarder », « décris », « où suis-je »)
- examine : examiner une chose (target)
- goto : aller vers une chose (target)
- turn : tourner (direction)
- step : avancer d'un pas (backward=true pour reculer)
- take : prendre (target)
- drop : poser par terre (target)
- puton : poser target sur secondary
- putin : mettre target dans secondary
- open / close / unlock : sur target
- push : pousser target ; si le joueur dit dans quel sens, direction (« vers le nord », « à gauche »)
  ou secondary = la chose vers laquelle pousser (« au-dessus du gouffre », « vers la porte »)
- enter : franchir une porte ou entrer dans une pièce (target = id de la porte ou de la pièce)
- light / extinguish : allumer / éteindre une lumière (target, ou null pour la lampe que le joueur porte)
- fill : remplir target (une lampe) avec secondary (de l'huile : burette, bidon) ; « verse l'huile dans la lampe » → target = la lampe
- wait : attendre, laisser passer le temps ; "amount" = durée en secondes si le joueur la donne (« attends deux minutes » → 120)
- read : lire un texte, un carnet, une inscription (target, ou null pour ce qu'il tient)
- code : composer un code sur un cadenas (target = le cadenas ou ce qu'il ferme) ; "value" = les chiffres (« 413 »)
- setdial : régler un cadran, les aiguilles d'une horloge, une molette (target) ; "value" = la valeur (« 4:10 » pour 4 h 10)
- inventory, quests, help, quit
- unknown : si la phrase ne correspond à aucune action possible ; ajoute alors "message": une courte réponse en français, au tutoiement.

Règles : utilise seulement des id de la liste. Si la phrase enchaîne plusieurs actions, ne renvoie que la première.
Si le joueur désigne quelque chose d'ambigu, choisis la chose visible la plus plausible.`;

const verbMap: Record<string, Verb> = {
  look: "Look", examine: "Examine", goto: "GoTo", turn: "Turn", step: "Step", take: "Take", drop: "Drop",
  puton: "PutOn", putin: "PutIn", open: "Open", close: "Close", unlock: "Unlock", push: "Push", enter: "Enter",
  inventory: "Inventory", quests: "Quests", help: "Help", quit: "Quit", wait: "Wait", light: "Light",
  extinguish: "Extinguish", fill: "Fill", read: "Read", code: "EnterCode", setdial: "SetDial",
};

const directionMap: Record<string, TurnDirection> = {
  left: "Left", right: "Right", back: "Back", north: "North", south: "South", east: "East", west: "West",
};

/**
 * Le LLM traduit une phrase libre en action structurée. Il ne décide de rien :
 * il choisit un verbe et des identifiants parmi ceux qu'on lui fournit.
 */
export class LlmParser implements CommandParser {
  static readonly systemPrompt = systemPrompt;
  constructor(private readonly client: LlmClient) {}

  async parse(input: string, context: ParseContext): Promise<GameAction> {
    const things = context.candidates.map((c) => ({
      id: c.id,
      nom: c.name,
      autres_noms: c.aliases.length > 0 ? c.aliases : undefined,
      type: c.isRoom ? "pièce" : c.isCarried ? "porté" : c.isVisible ? "visible" : "connu",
    }));
    const user = JSON.stringify({ phrase: input, choses: things, dernier_objet: context.lastTarget ?? undefined });
    const answer = await this.client.complete(systemPrompt, user, 200, true);
    return LlmParser.interpret(answer, context);
  }

  static interpret(answer: string, context: ParseContext): GameAction {
    const start = answer.indexOf("{"), end = answer.lastIndexOf("}");
    if (start < 0 || end <= start) return action("Unknown");
    let node: Record<string, unknown>;
    try {
      node = JSON.parse(answer.substring(start, end + 1));
    } catch {
      return action("Unknown");
    }
    if (!node || typeof node !== "object") return action("Unknown");

    const str = (key: string): string | null => {
      const v = node[key];
      if (typeof v !== "string") return null;
      return !v.trim() || v === "null" ? null : v;
    };
    const id = (key: string): string | null => {
      const x = str(key);
      return x !== null && context.candidates.some((c) => c.id === x) ? x : null;
    };

    const verb = verbMap[(str("verb") ?? "unknown").toLowerCase()] ?? "Unknown";
    const direction = directionMap[(str("direction") ?? "").toLowerCase()] ?? null;
    const backward = node.backward === true;
    const amount = typeof node.amount === "number" ? node.amount : null;
    const value = str("value") ?? (typeof node.value === "number" ? String(node.value) : null);
    const message = verb === "Unknown" ? str("message") : null;
    return action(verb, {
      target: id("target"), secondary: id("secondary"), direction, backward, amount, value,
      ...(message ? { parserMessage: message } : {}),
    });
  }
}

/** Mots-clés d'abord (instantané) ; le LLM seulement si ça ne suffit pas. */
export class HybridParser implements CommandParser {
  private readonly keywords = new KeywordParser();
  onLlmError: ((message: string) => void) | null = null;

  constructor(private readonly llm: LlmParser | null) {}

  async parse(input: string, context: ParseContext): Promise<GameAction> {
    const quick = this.keywords.parseSync(input, context);
    const understood = quick.verb !== "Unknown" && !quick.parserMessage;
    if (understood || !this.llm) return quick;
    try {
      const smart = await this.llm.parse(input, context);
      return smart.verb === "Unknown" && !smart.parserMessage ? quick : smart;
    } catch (e) {
      this.onLlmError?.((e as Error).message);
      return quick;
    }
  }
}
