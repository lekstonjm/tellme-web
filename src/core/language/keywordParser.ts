import { type GameAction, type TurnDirection, type Verb, action } from "../actions/action";
import { joinList, normalize } from "../world/text";

/** Quelque chose que le joueur peut nommer dans sa commande. */
export interface Candidate {
  readonly id: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly isRoom?: boolean;
  readonly isCarried?: boolean;
  readonly isVisible?: boolean;
  readonly isScenery?: boolean;
}

export class ParseContext {
  readonly candidates: Candidate[] = [];
  lastTarget: string | null = null;
}

export interface CommandParser {
  parse(input: string, context: ParseContext): Promise<GameAction>;
}

const verbTable: [string[], Verb][] = [
  // En tête : ces tournures commencent comme d'autres verbes (« tourne les aiguilles », « entre le code », « lis »).
  [["lire", "lis", "relire", "relis", "dechiffrer", "dechiffre"], "Read"],
  [["composer le code", "compose le code", "entrer le code", "entre le code", "taper le code", "tape le code",
    "essayer le code", "essaie le code", "composer", "compose", "taper", "tape", "code"], "EnterCode"],
  [["regler", "regle", "ajuster", "ajuste", "mettre les aiguilles", "mets les aiguilles", "tourner les aiguilles",
    "tourne les aiguilles", "bouger les aiguilles", "bouge les aiguilles"], "SetDial"],
  [["regarder autour", "regarde autour", "ou suis je", "ou je suis", "decrire la piece", "decris la piece", "decrire le lieu", "decris le lieu",
    "description", "decrire", "decris", "regarder", "regarde", "voir", "look", "l", "r"], "Look"],
  [["examiner", "examine", "x", "inspecter", "inspecte", "observer", "observe", "fouiller", "fouille"], "Examine"],
  [["s approcher de", "s approcher", "approche toi de", "approche toi", "approcher", "approche", "aller vers", "aller a", "aller", "va vers", "va a", "va", "vais", "marcher vers", "marche vers", "rejoindre", "rejoins"], "GoTo"],
  [["faire demi tour", "fais demi tour", "demi tour", "se retourner", "retourne toi", "me retourner", "retourne"], "Turn"],
  [["tourner", "tourne", "pivoter", "pivote", "se tourner", "tourne toi"], "Turn"],
  [["avancer", "avance", "marcher", "marche"], "Step"],
  [["reculer", "recule"], "Step"],
  [["prendre", "prends", "ramasser", "ramasse", "attraper", "attrape", "saisir", "saisis", "emporter", "recuperer", "recupere"], "Take"],
  [["poser", "pose", "deposer", "depose", "lacher", "lache", "mettre", "mets", "met", "ranger", "range", "placer", "place"], "PutOn"],
  [["deverrouiller", "deverrouille"], "Unlock"],
  [["ouvrir", "ouvre"], "Open"],
  [["fermer", "ferme", "refermer", "referme"], "Close"],
  [["pousser", "pousse", "deplacer", "deplace"], "Push"],
  [["entrer dans", "entrer", "entre dans", "entre", "passer", "passe", "franchir", "franchis", "sortir", "sors", "traverser", "traverse"], "Enter"],
  [["inventaire", "inv", "i"], "Inventory"],
  [["quetes", "quete", "objectifs", "q"], "Quests"],
  [["aide", "help", "?"], "Help"],
  [["quitter", "quit", "exit"], "Quit"],
  [["attendre", "attends", "attend", "patienter", "patiente", "wait", "z"], "Wait"],
  [["rallumer", "rallume", "allumer", "allume"], "Light"],
  [["eteindre", "eteins", "eteint", "souffler", "souffle"], "Extinguish"],
  [["remplir", "remplis", "recharger", "recharge", "verser", "verse"], "Fill"],
];

const determiners = new Set([
  "le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "ce", "cet", "cette", "ces", "mon", "ma", "mes", "a", "au", "aux",
  "en", "vers", "pres", "dans", "dedans", "interieur", "fond",
]);

function strip(s: string): string { return s.split(" ").filter((t) => t.length > 0 && !determiners.has(t)).join(" "); }

/** Score de correspondance entre les mots du joueur et un candidat (0 = aucun). */
function matchScore(words: string, c: Candidate): number {
  if (words.length === 0) return 0;
  const tokens = words.split(" ");
  let best = 0;
  for (const name of [c.name, ...c.aliases].map(normalize)) {
    if (name === words) return 100;
    const nameTokens = name.split(" ").filter((t) => !determiners.has(t));
    if (tokens.every((t) => nameTokens.includes(t)))
      best = Math.max(best, 10 + tokens.length * 5 + (nameTokens[0] === tokens[0] ? 5 : 0));
  }
  return best;
}

/** Résout des mots en un id de candidat ; un message s'il n'y en a pas, ou s'il y a une ambiguïté. */
function resolve(rest: string, ctx: ParseContext): { id: string | null; message: string | null } {
  const words = strip(rest);
  if (words.length === 0) return { id: null, message: null };
  if (["ca", "cela", "le", "la", "lui"].includes(words)) return { id: ctx.lastTarget, message: null };
  const scored = ctx.candidates.filter((c) => !c.isRoom)
    .map((c) => ({ c, score: matchScore(words, c) + (c.isVisible || c.isCarried ? 3 : 0) + (c.isScenery ? -2 : 0) }))
    .filter((t) => t.score > 3)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) return { id: null, message: `Tu ne vois pas de « ${rest} » ici.` };
  if (scored.length > 1 && scored[0].score === scored[1].score && scored[0].c.name !== scored[1].c.name) {
    const options = scored.filter((t) => t.score === scored[0].score).map((t) => "« " + t.c.name + " »");
    return { id: null, message: `Lequel : ${joinList(options)} ?` };
  }
  return { id: scored[0].c.id, message: null };
}

function splitPreposition(rest: string): { obj: string; prep: string | null; place: string | null } {
  for (const prep of ["sur", "dans", "avec", "par"]) {
    const marker = " " + prep + " ";
    const i = rest.indexOf(marker);
    if (i >= 0) return { obj: rest.substring(0, i), prep, place: rest.substring(i + marker.length) };
  }
  return { obj: rest, prep: null, place: null };
}

function parseDirection(s: string): TurnDirection | null {
  const t = " " + s + " ";
  if (t.includes(" gauche ")) return "Left";
  if (t.includes(" droite ")) return "Right";
  if (t.includes(" derriere ")) return "Back";
  if (t.includes(" nord ")) return "North";
  if (t.includes(" sud ")) return "South";
  if (t.includes(" est ")) return "East";
  if (t.includes(" ouest ")) return "West";
  return null;
}

/** « 30 secondes », « 2 minutes », « une minute », « un peu » : en secondes (null : durée par défaut). */
export function parseDuration(s: string): number | null {
  const tokens = s.split(" ").filter((t) => t.length > 0);
  let amount: number | null = null;
  for (const t of tokens) {
    if (/^[0-9]+(\.[0-9]+)?$/.test(t)) amount = parseFloat(t);
    else if (t === "une" || t === "un") amount ??= 1;
    else if (t === "deux") amount = 2;
    else if (t === "cinq") amount = 5;
    else if (t === "dix") amount = 10;
    else if (t === "trente") amount = 30;
  }
  const minutes = tokens.some((t) => t.startsWith("minute") || t === "min" || t === "mn");
  if (amount == null) return minutes ? 60 : null;
  return minutes ? amount * 60 : amount;
}

/**
 * Parseur classique à mots-clés, à la manière d'Inform. Rapide, gratuit, hors ligne.
 * Le parseur LLM prend le relais quand celui-ci ne comprend pas.
 */
export class KeywordParser implements CommandParser {
  async parse(input: string, context: ParseContext): Promise<GameAction> { return this.parseSync(input, context); }

  parseSync(input: string, ctx: ParseContext): GameAction {
    let text = normalize(input);
    for (const prefix of ["je ", "j ", "tu ", "il faut "]) if (text.startsWith(prefix)) text = text.substring(prefix.length);
    if (text.length === 0) return action("Look");

    // Directions seules : « nord », « gauche »…
    const onlyDir = parseDirection(text);
    if (onlyDir && text.split(" ").length <= 2) return action("Turn", { direction: onlyDir });

    for (const [words, verb] of verbTable)
      for (const w of [...words].sort((a, b) => b.length - a.length)) {
        if (text !== w && !text.startsWith(w + " ")) continue;
        return this.build(verb, w, text.substring(w.length).trim(), ctx);
      }
    return action("Unknown");
  }

  private targeted(verb: Verb, rest: string, ctx: ParseContext): GameAction {
    const { id, message } = resolve(rest, ctx);
    return action(verb, { target: id, parserMessage: message });
  }

  private build(verb: Verb, verbWord: string, rest: string, ctx: ParseContext): GameAction {
    switch (verb) {
      case "Look": {
        if (rest.startsWith("vers ") || parseDirection(rest)) {
          const d = parseDirection(rest);
          return d ? action("Turn", { direction: d }) : action("Look");
        }
        return rest.length === 0 ? action("Look") : this.targeted("Examine", rest, ctx);
      }
      case "Turn": {
        if (verbWord.includes("demi") || verbWord.includes("retourn")) return action("Turn", { direction: "Back" });
        const dir = parseDirection(rest);
        return dir ? action("Turn", { direction: dir }) : action("Turn", { parserMessage: "Tourner dans quelle direction ? (gauche, droite, nord…)" });
      }
      case "Step":
        if (verbWord.startsWith("rec")) return action("Step", { backward: true });
        if (rest.startsWith("vers ")) return this.targeted("GoTo", rest.substring(5), ctx);
        return action("Step");
      case "PutOn": {
        const { obj, prep, place } = splitPreposition(rest);
        if (place == null) return this.targeted("Drop", obj, ctx);
        const t = resolve(obj, ctx);
        if (t.message) return action("PutOn", { parserMessage: t.message });
        const s = resolve(place, ctx);
        if (s.message) return action("PutOn", { parserMessage: s.message });
        if (place.split(" ").some((w) => w === "sol" || w === "terre")) return action("Drop", { target: t.id });
        return action(prep === "dans" ? "PutIn" : "PutOn", { target: t.id, secondary: s.id });
      }
      case "GoTo":
      case "Enter": {
        const room = ctx.candidates.find((c) => c.isRoom && matchScore(strip(rest), c) > 0);
        if (room) return action("Enter", { target: room.id });
        if (verb === "Enter") return rest.length === 0 ? action("Enter") : this.targeted("Enter", rest, ctx);
        return this.targeted("GoTo", rest, ctx);
      }
      case "Push": {
        // « pousse la planche vers le nord », « … au-dessus du gouffre », « … sur le gouffre »
        for (const marker of [" vers ", " au dessus ", " en travers ", " par dessus ", " sur ", " a "]) {
          const i = rest.indexOf(marker);
          if (i < 0) continue;
          const obj = rest.substring(0, i), where = rest.substring(i + marker.length);
          const t = resolve(obj, ctx);
          if (t.message) return action("Push", { parserMessage: t.message });
          const d = parseDirection(where);
          if (d) return action("Push", { target: t.id, direction: d });
          const toward = resolve(where, ctx).id;
          if (toward) return action("Push", { target: t.id, secondary: toward });
        }
        return this.targeted(verb, rest, ctx);
      }
      case "Open":
      case "Unlock":
        return this.targeted(verb, splitPreposition(rest).obj, ctx); // « ouvrir la porte avec la clé »
      case "Light":
      case "Extinguish": {
        const { obj } = splitPreposition(rest); // « allume la lampe avec une allumette »
        return obj.length === 0 ? action(verb) : this.targeted(verb, obj, ctx);
      }
      case "Fill": {
        const { obj, prep, place } = splitPreposition(rest);
        if (obj.length === 0) return action("Fill");
        const first = resolve(obj, ctx);
        if (first.message) return action("Fill", { parserMessage: first.message });
        if (place == null) return action("Fill", { target: first.id });
        const second = resolve(place, ctx);
        if (second.message) return action("Fill", { parserMessage: second.message });
        // « verse l'huile dans la lampe » : la lampe est la cible ; « remplis la lampe avec la burette » : l'huile vient après.
        return prep === "dans" ? action("Fill", { target: second.id, secondary: first.id }) : action("Fill", { target: first.id, secondary: second.id });
      }
      case "Wait":
        return action("Wait", { amount: parseDuration(rest) });
      case "Read":
        return rest.length === 0 ? action("Read") : this.targeted("Read", rest, ctx);
      case "EnterCode": {
        // « compose 413 sur le cadenas », « entre le code 4 1 3 », « code 413 »
        const { obj: value, place } = splitPreposition(rest);
        if (place == null) return action("EnterCode", { value });
        const t = resolve(place, ctx);
        return action("EnterCode", { target: t.id, value, parserMessage: t.message });
      }
      case "SetDial": {
        // « règle l'horloge sur 4 h 10 », « règle les aiguilles de l'horloge à quatre heures dix », « tourne les aiguilles sur 4h10 »
        let at = rest.indexOf(" sur "), len = 5;
        if (at < 0) { at = rest.lastIndexOf(" a "); len = 3; }
        if (at < 0 && rest.startsWith("sur ")) { at = 0; len = 4; }
        if (at < 0 && rest.startsWith("a ")) { at = 0; len = 2; }
        let thing = at < 0 ? rest : rest.substring(0, at);
        const value = at < 0 ? "" : rest.substring(at + len);
        thing = thing.split(" ").filter((t) => !["aiguilles", "aiguille", "de", "du", "des"].includes(t)).join(" ");
        if (strip(thing).length === 0) return action("SetDial", { value });
        const t = resolve(thing, ctx);
        return action("SetDial", { target: t.id, value, parserMessage: t.message });
      }
      case "Inventory":
      case "Quests":
      case "Help":
      case "Quit":
        return action(verb);
      default:
        return this.targeted(verb, rest, ctx);
    }
  }
}
