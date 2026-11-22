import type { PerceivedEntity, PerceptionReport } from "../perception/report";
import { capitalize, joinList, meters, normalize } from "../world/text";
import type { LlmClient } from "./llm";
import { VoiceTone } from "./voiceTone";

export type NarrationMode =
  /** Description complète (arrivée, « regarder »). */
  | "Full"
  /** La vue a changé : décrire ce qui est maintenant visible. */
  | "View"
  /** Examen détaillé d'une chose. */
  | "Examine"
  /** Seulement le résultat de l'action et ce qui a changé. */
  | "Outcome"
  /** Retour dans un lieu déjà visité. */
  | "Return"
  /** Le joueur n'a rien fait : le monde a bougé tout seul. */
  | "Event";

/** Tout ce que le narrateur a le droit de dire. Rien d'autre. */
export class NarrationInput {
  command = "";
  mode: NarrationMode = "Full";
  success = true;
  outcomes: string[] = [];
  storyEvents: string[] = [];
  perception!: PerceptionReport;
  examined: PerceivedEntity | null = null;
  clock = "";
  readText: string | null = null;

  constructor(init: Partial<NarrationInput> & { perception: PerceptionReport }) { Object.assign(this, init); }

  get exhaustive(): boolean { return this.mode === "Full" || this.mode === "Examine"; }

  get toDescribe(): PerceivedEntity[] {
    return this.exhaustive ? this.perception.visible : this.perception.visible.filter((v) => v.fresh);
  }

  get alreadyDescribed(): PerceivedEntity[] {
    return this.exhaustive ? [] : this.perception.visible.filter((v) => !v.fresh && !v.scenery);
  }

  toJson(): string {
    const p = this.perception;
    const already = this.alreadyDescribed;
    const orNull = <T>(v: T | null | undefined) => (v === null || v === undefined ? undefined : v);
    const x = this.examined;
    return JSON.stringify({
      commande: this.command,
      mode: this.mode === "Return" ? "retour" : this.mode === "Event" ? "evenement" : this.mode.toLowerCase(),
      heure: this.clock ? this.clock : undefined,
      reussite: this.success,
      resultats: this.outcomes,
      evenements: this.storyEvents,
      lieu: p.room,
      description_lieu: this.mode === "Full" ? p.roomDescription : undefined,
      regard: p.facing,
      regarde_de_pres: orNull(p.focus),
      examine: x ? perceivedJson(x) : undefined,
      visible: this.toDescribe.map((v) => ({
        id: v.id,
        nom: v.name,
        material: v.material,
        decor: v.scenery,
        part_du_champ: Math.round(v.fieldRatio * 1000) / 1000,
        distance_m: v.distance,
        direction: v.direction,
        a_portee: v.withinReach,
        etats: v.states,
        relations: v.relations,
        partiellement_cache_par: orNull(v.partiallyHiddenBy),
        contenu: v.contents,
        dessus: v.onTop,
        vu_de_pres: v.seenUpClose ? true : undefined,
        nouveau: v.isNew,
        change: v.changed,
      })),
      deja_decrits: already.length > 0
        ? already.map((v) => ({
          nom: v.definiteName,
          direction: v.direction,
          distance_m: v.distance,
          vient_d_etre_a_portee: v.cameIntoReach ? true : undefined,
        }))
        : undefined,
      obscurite: p.dark ? true : undefined,
      formes_dans_le_noir: p.shapes.length > 0 ? p.shapes : undefined,
      souvenirs: this.exhaustive && p.remembered.length > 0
        ? p.remembered.map((r) => ({ nom: r.name, derniere_position_connue: orNull(r.lastKnown) }))
        : undefined,
      inventaire: p.inventory,
      texte_lu: orNull(this.readText),
    });
  }
}

/** Sérialisation d'une chose examinée, comme System.Text.Json en camelCase (C#). */
function perceivedJson(v: PerceivedEntity) {
  return {
    id: v.id, name: v.name, definiteName: v.definiteName, material: v.material, scenery: v.scenery, feminine: v.feminine,
    fieldRatio: v.fieldRatio, distance: v.distance, azimuthDegrees: v.azimuthDegrees, direction: v.direction,
    withinReach: v.withinReach, states: v.states, relations: v.relations, partiallyHiddenBy: v.partiallyHiddenBy ?? undefined,
    contents: v.contents, onTop: v.onTop, description: v.description, seenUpClose: v.seenUpClose, isNew: v.isNew,
    changed: v.changed, cameIntoReach: v.cameIntoReach, salience: v.salience, fresh: v.fresh,
  };
}

export interface Narrator {
  narrate(input: NarrationInput): Promise<string>;
}

/** Narrateur sans IA : phrases à trous. Sert de secours et de référence. */
export class TemplateNarrator implements Narrator {
  narrate(input: NarrationInput): Promise<string> { return Promise.resolve(this.narrateSync(input)); }

  narrateSync(input: NarrationInput): string {
    const lines: string[] = [];
    const line = (s: string) => { if (s && s.trim()) lines.push(s); };

    for (const o of input.outcomes) line(o);
    for (const e of input.storyEvents) line(e);
    const p = input.perception;
    const darkness = () => {
      for (const shape of p.shapes) line(`Dans le noir, tu devines ${shape}.`);
      if (p.dark && !p.visible.some((v) => !v.scenery)) line("Il fait trop sombre pour distinguer quoi que ce soit.");
    };
    const things = p.visible.filter((v) => !v.scenery);
    const changes = (orientIfNothing: boolean) => {
      const fresh = input.toDescribe.filter((v) => !v.scenery);
      for (const v of fresh.slice(0, 6)) line(sentence(v));
      const reach = input.alreadyDescribed.filter((v) => v.cameIntoReach).map((v) => v.definiteName);
      if (reach.length > 0) line(capitalize(joinList(reach)) + (reach.length > 1 ? " sont" : " est") + " à portée de main.");
      if (fresh.length > 0 || reach.length > 0 || !orientIfNothing) return;
      const ahead = input.alreadyDescribed.filter((v) => v.direction.startsWith("devant")).slice(0, 3).map((v) => v.definiteName);
      line(ahead.length > 0 ? "Devant toi : " + joinList(ahead) + "." : "Rien de nouveau de ce côté.");
    };

    switch (input.mode) {
      case "Full": {
        line(`Tu es dans ${p.room}. ${p.roomDescription}`.trim());
        line(`Tu regardes vers ${p.facing}.`);
        for (const v of things) line(sentence(v));
        const scenery = [...new Set(p.visible.filter((v) => v.scenery).map((v) => v.definiteName))];
        if (scenery.length > 0) line("Autour : " + joinList(scenery) + ".");
        if (things.length === 0 && !p.dark) line("Rien de particulier devant toi.");
        darkness();
        if (p.remembered.length > 0)
          line("Hors de vue, tu te souviens de : " + joinList(p.remembered.map((r) => (r.lastKnown != null ? `${r.name} (${r.lastKnown})` : r.name))) + ".");
        break;
      }
      case "View":
        changes(input.outcomes.length === 0 && !p.dark);
        darkness();
        break;
      case "Return":
        line(`Tu es de retour dans ${p.room}.`);
        changes(false);
        break;
      case "Examine": {
        const x = input.examined;
        if (!x) break;
        line(capitalize(x.definiteName) + (!x.description || !x.description.trim() ? "." : " : " + x.description));
        const details: string[] = [];
        if (x.states.length > 0) details.push(capitalize(x.states.join(", ")) + ".");
        if (x.contents.length > 0) details.push("Dedans : " + joinList(x.contents) + ".");
        if (x.onTop.length > 0) details.push("Dessus : " + joinList(x.onTop) + ".");
        if (x.relations.length > 0) details.push(capitalize(x.relations.join(", ")) + ".");
        line(details.join(" "));
        break;
      }
      case "Outcome":
      case "Event":
        changes(false);
        break;
    }
    return lines.join("\n");
  }
}

function sentence(v: PerceivedEntity): string {
  const where = v.relations.find((r) => r.startsWith("sur ") || r.startsWith("dans "));
  let s = capitalize(v.direction);
  s += v.distance > 0 ? `, à ${meters(v.distance)}, ` : ", ";
  s += v.name;
  if (v.states.length > 0) s += ", " + v.states.join(", ");
  if (where !== undefined) s += ", " + where;
  const other = v.relations.filter((r) => r !== where);
  if (other.length > 0) s += ", " + other.join(", ");
  if (v.partiallyHiddenBy != null) s += (v.feminine ? ", en partie cachée par " : ", en partie caché par ") + v.partiallyHiddenBy;
  s += ".";
  if (v.contents.length > 0) s += " Dedans : " + joinList(v.contents) + ".";
  return s;
}

const narratorPrompt = `Tu es le narrateur d'un jeu d'aventure textuel en français, à la deuxième personne du singulier (« tu »).
La simulation du jeu t'envoie, en JSON, les faits exacts du tour : l'action du joueur, son résultat,
les événements du scénario et ce que le joueur perçoit (avec direction, distance, états, relations).
Ton rôle est de transformer ces faits en une prose vivante, sobre et précise.

Règles impératives :
- N'invente AUCUN objet, sortie, personnage ou propriété physique absent des faits. En mode "full" seulement,
  tu peux ajouter une touche d'ambiance (lumière, odeur, sensation) qui ne crée rien d'utilisable.
- NE TE RÉPÈTE PAS. Tes dernières narrations te sont rappelées : n'en reprends ni les phrases, ni les images,
  ni les sensations (froid, odeur, silence, ombre…), ni les objets déjà décrits. Hors mode "full", pas d'ambiance
  ni de rappel de ce que le joueur sait déjà : seulement ce qui est NOUVEAU. Peu de nouveau = une phrase courte.
- Si "reussite" est false, explique simplement pourquoi l'action échoue, à partir des résultats.
- Mentionne toujours les "evenements" s'il y en a ; recopie tel quel le texte entre crochets [ ... ].
- mode "full" (arrivée dans un lieu nouveau, ou « regarder ») : le joueur a fait un tour sur lui-même ; décris le lieu
  et tout ce qui est visible autour de lui, du plus saillant au moins saillant (ordre de la liste), en suivant les
  directions données par rapport à son regard ("regard") : devant, à gauche, à droite, derrière toi.
  C'est le seul mode où l'on décrit tout.
- mode "view" (le joueur s'est déplacé ou tourné) : raconte le mouvement en une phrase, puis décris SEULEMENT
  les éléments de "visible" (nouveaux ou changés). S'il n'y en a pas, une ou deux phrases suffisent.
- mode "retour" (lieu déjà visité) : rappelle le lieu en une courte phrase, puis seulement ce qui est dans "visible".
- mode "examine" : décris en détail la chose de "examine" (sa description d'auteur fait foi).
- mode "evenement" : le joueur n'a RIEN fait, le monde a bougé tout seul. Raconte seulement les "evenements"
  (et ce qui a changé dans "visible"), en 1 ou 2 phrases, sans redécrire le lieu ni inventer d'action du joueur.
- "obscurite" : il fait noir. Ne nomme et ne décris QUE ce qui est dans "visible" (éclairé). Les "formes_dans_le_noir"
  sont indistinctes : évoque-les sans jamais dire ce qu'elles sont. Le noir se raconte par les sens (froid, odeur, bruits).
- Une lumière "allumée" éclaire ce qui l'entoure ; si son réservoir baisse, la lumière se fait plus faible.
- Une créature (le Veilleur, une « silhouette ») reste AMBIGUË : ne la décris jamais nettement, ne lui prête ni
  visage ni intention, ne dis pas ce qu'elle est. Elle est « immobile » quand on la regarde ; si elle est
  « plus proche que tout à l'heure », fais-le sentir sans l'expliquer. C'est de l'angoisse, pas du gore.
- Un événement de la forme « Frrt… frrt… Des pas — derrière la porte. » est un SON : reprends-le tel quel ou presque
  (onomatopée et direction), en une phrase, sans l'expliquer ni le dramatiser.
- "texte_lu" : le joueur lit ce texte ; il sera affiché et lu TEL QUEL juste après ta narration. Ne le recopie pas,
  ne le résume pas, ne l'interprète pas : une courte phrase pour l'introduire (le papier, l'écriture) suffit.
- "heure" est l'heure de la nuit ; ne la donne que si c'est utile (l'aube approche, une horloge sonne).
- mode "outcome" : raconte le résultat de l'action et ce qui a changé, sans redécrire la pièce, en 1 ou 2 phrases.
- "resultats" : ne les paraphrase pas longuement ; un déplacement en plusieurs étapes (ouvrir une porte, traverser,
  s'approcher) se dit en une seule phrase fluide.
- "deja_decrits" ont déjà été décrits au joueur : NE LES REDÉCRIS PAS et ne les nomme pas, sauf si l'action s'y
  rapporte ou qu'une chose "vient_d_etre_a_portee" (« la table est maintenant à portée de main »).
- Les éléments "decor" (murs, sol) ne se mentionnent que brièvement.
- Utilise les distances et directions de manière naturelle (« à deux pas sur ta gauche »), pas de chiffres précis.
- Si un objet est "partiellement_cache_par" un autre, dis-le.
- Où se trouve une chose : SEULEMENT d'après ses "relations" (« sur la table », « suspendue au plafond »,
  « accrochée au mur »). Sans relation, ne dis pas qu'elle est posée, ni où ; "distance_m" est mesurée au sol.
- "visible" ne contient QUE ce que le joueur voit réellement. Un objet "vu_de_pres" n'a été remarqué
  qu'en regardant attentivement "regarde_de_pres" : présente-le comme un détail découvert de près.
- "souvenirs" sont des choses que le joueur ne voit PAS en ce moment. Ne les décris jamais comme visibles ;
  mentionne-les seulement si c'est utile (mode full, ou si l'action s'y rapporte), comme des souvenirs.
- Pas de listes, pas de titres, pas de markdown. Ne propose pas d'actions au joueur.
- Longueur : mode "full" 3 à 5 phrases ; mode "examine" 2 à 4 ; autres modes 1 à 2 phrases, sans remplissage.
- Ta narration sera aussi lue à voix haute. Termine TOUJOURS par une ligne seule « VOIX: ton », le ton de lecture
  qui convient à ce moment, choisi parmi : {TONES}.
  Exemples : une découverte inquiétante → mystérieux ; un danger → tendu ; une quête accomplie → joyeux ou solennel.`;

/** Le LLM comme « moteur de rendu » : il met en prose les faits, sans rien inventer de concret. */
export class LlmNarrator implements Narrator {
  static readonly systemPrompt = narratorPrompt;
  private readonly fallback = new TemplateNarrator();
  private readonly recent: string[] = [];
  onError: ((message: string) => void) | null = null;

  constructor(private readonly client: LlmClient) {}

  /** Retire les phrases déjà dites telles quelles dans les dernières narrations (en gardant au moins une phrase). */
  static withoutRepeats(text: string, recent: Iterable<string>): string {
    const sentences = (s: string) => s.trim().split(/(?<=[.!?…])\s+/).filter((x) => x.trim().length > 0);
    const said = new Set([...recent].flatMap(sentences).map(normalize).filter((k) => k.length > 12));
    const kept = sentences(text).filter((x) => !said.has(normalize(x)));
    return kept.length === 0 ? text.trim() : kept.join(" ");
  }

  async narrate(input: NarrationInput): Promise<string> {
    try {
      const history = this.recent.length > 0
        ? "Tes dernières narrations (évite de te répéter) :\n" + this.recent.join("\n---\n") + "\n\n"
        : "";
      const text = await this.client.complete(narratorPrompt.replace("{TONES}", VoiceTone.names), history + "Faits du tour :\n" + input.toJson(), 500);
      if (!text || !text.trim()) {
        this.onError?.("réponse vide du modèle");
        return this.fallback.narrateSync(input);
      }
      const split = VoiceTone.split(text);
      const body = LlmNarrator.withoutRepeats(split.text, this.recent);
      this.recent.push(body);
      while (this.recent.length > 4) this.recent.shift();
      return split.tone ? body + "\nVOIX: " + split.tone.name : body;
    } catch (e) {
      this.onError?.((e as Error).message);
      return this.fallback.narrateSync(input);
    }
  }
}
