import { ActionResolver } from "./actions/resolver";
import { type CommandParser, ParseContext, type Candidate } from "./language/keywordParser";
import { type LlmClient, LlmConfig, createClient } from "./language/llm";
import { HybridParser, LlmParser } from "./language/llmParser";
import { LlmNarrator, NarrationInput, type NarrationMode, type Narrator, TemplateNarrator } from "./language/narrator";
import { type Tone, VoiceTone } from "./language/voiceTone";
import { Vec3, clamp } from "./math";
import { PerceptionAnalyzer, PerceptionMemory } from "./perception/analyzer";
import { Eye, type Raycaster, Retina } from "./perception/eye";
import { Hearing } from "./perception/hearing";
import { Lighting } from "./perception/lighting";
import type { PerceptionReport } from "./perception/report";
import { SaveData } from "./persistence/saveData";
import { processTime, processTriggers } from "./quests/quests";
import { LightSimulation } from "./simulation/light";
import { AmbientSimulation, NoticePriority, type Simulation, type WorldNotice, notice, priorityNames } from "./simulation/simulation";
import { WatcherSimulation } from "./simulation/watcher";
import { type Entity, Traits } from "./world/entity";
import { horizontalDistance } from "./world/geometry";
import { definite, indefinite, normalize, ofDefinite } from "./world/text";
import type { WorldState } from "./world/worldState";

export interface TurnOutput {
  readonly text: string;
  readonly quit?: boolean;
  /** Les faits envoyés au narrateur (mode debug). */
  readonly factsJson?: string | null;
  /** Ton de lecture à voix haute (null : réponse système, lue sans effet). */
  readonly voice?: Tone | null;
  /** Raconté sans commande du joueur : le monde a bougé tout seul. */
  readonly unprompted?: boolean;
  readonly priority?: NoticePriority;
  readonly clock?: string;
  /** Texte lu ce tour, mot pour mot. */
  readonly readText?: string | null;
  /** La partie vient de finir (ou est finie) : « victoire », « aube »… */
  readonly ending?: string | null;
  /** Le joueur vient de perdre connaissance (attrapé). */
  readonly fainted?: boolean;
}

/**
 * La boucle de jeu : commande → action → simulation → déclencheurs → perception → narration.
 * Indépendante du rendu : le raycaster est fourni (AABB en pur TypeScript par défaut).
 */
export class Game {
  readonly eye = new Eye();
  readonly memory = new PerceptionMemory();
  debug = false;
  /** Appelé après chaque action et avant de percevoir (ex. : la vue 3D se met à jour). */
  beforePerception: (() => Promise<void> | void) | null = null;
  /** Ce qui fait vivre le monde avec le temps (ambiance, carburant, créature…). */
  readonly simulations: Simulation[] = [];

  ambianceAfterIdle = 45;
  ambianceInterval = 90;
  eventInterval = 10;
  repeatAfter = 60;

  llmConfig: LlmConfig | null = null;
  focusId: string | null = null;
  leaning = false;
  lookFrom: Vec3 | null = null;
  lookAt: Vec3 | null = null;
  resumed = false;
  /** Dernière perception (pour la vue de débogage). */
  get lastReport(): PerceptionReport | null { return this.last; }

  private parser: CommandParser;
  private narrator: Narrator;
  private llm: LlmClient | null = null;
  private readonly analyzer: PerceptionAnalyzer;
  private readonly lighting: Lighting;
  private readonly resolver: ActionResolver;
  private last: PerceptionReport | null = null;
  private lastTarget: string | null = null;
  private readonly pending: WorldNotice[] = [];
  private idle = 0;
  private sinceAmbiance = Number.MAX_VALUE;
  private sinceEvent = Number.MAX_VALUE;
  private readonly toldAt = new Map<string, number>();
  private readonly visited = new Set<string>();
  private fainted = false;

  constructor(readonly world: WorldState, private readonly raycaster: Raycaster, parser: CommandParser, narrator: Narrator) {
    this.parser = parser;
    this.narrator = narrator;
    this.analyzer = new PerceptionAnalyzer(world, this.memory);
    this.lighting = new Lighting(world, raycaster);
    this.simulations.push(new LightSimulation());
    this.resolver = new ActionResolver(world, (e) => this.canReference(e));
    Game.nameDoorsByDestination(world);
  }

  /** « la porte du couloir », « la sortie vers le couloir »… */
  private static nameDoorsByDestination(world: WorldState): void {
    for (const door of world.allEntities.filter((d) => d.has(Traits.Door)))
      for (const room of world.rooms.filter((r) => r.id === door.roomA || r.id === door.roomB))
        for (const alias of [`porte ${ofDefinite(room)}`, `porte vers ${room.definite}`, `sortie vers ${room.definite}`,
          `passage vers ${room.definite}`, "sortie", "passage"])
          if (!door.aliases.includes(alias)) door.aliases.push(alias);
  }

  /** Construit un jeu avec le LLM si une clé est disponible, sinon en mode gabarits. */
  static create(world: WorldState, raycaster: Raycaster, config: LlmConfig, log?: (s: string) => void): Game {
    const { parser, narrator, client } = Game.buildLanguage(config, log);
    const game = new Game(world, raycaster, parser, narrator);
    game.llmConfig = config;
    game.llm = client;
    game.simulations.push(new AmbientSimulation());
    for (const creature of world.allEntities.filter((e) => e.has(Traits.Creature)))
      game.simulations.push(new WatcherSimulation(world, creature.id));
    return game;
  }

  /** Change de LLM en cours de partie : le monde et la mémoire sont conservés. */
  configureLlm(config: LlmConfig, log?: (s: string) => void): void {
    const { parser, narrator, client } = Game.buildLanguage(config, log);
    this.parser = parser;
    this.narrator = narrator;
    this.llm = client;
    this.llmConfig = config;
  }

  private static buildLanguage(config: LlmConfig, log?: (s: string) => void) {
    if (!config.enabled) return { parser: new HybridParser(null) as CommandParser, narrator: new TemplateNarrator() as Narrator, client: null };
    const client = createClient(config);
    const parser = new HybridParser(new LlmParser(client));
    parser.onLlmError = (e) => log?.("[LLM parseur] " + e);
    const narrator = new LlmNarrator(client);
    narrator.onError = (e) => log?.("[LLM narrateur] " + e);
    return { parser: parser as CommandParser, narrator: narrator as Narrator, client: client as LlmClient | null };
  }

  private async testLlm(): Promise<string> {
    if (!this.llmConfig || !this.llm) return (this.llmConfig?.describe() ?? "Narration par gabarits.") + "\nAucun LLM n'est appelé.";
    const start = performance.now();
    try {
      const answer = await this.llm.complete("Tu réponds en une seule courte phrase, en français.", "Dis bonjour au joueur.", 100);
      const secs = ((performance.now() - start) / 1000).toFixed(1).replace(".", ",");
      return this.llmConfig.describe() + `\nTest réussi en ${secs} s. Réponse : « ${answer} »` +
        (!answer.trim() ? "\n(Réponse vide : le modèle n'a rien renvoyé.)" : "");
    } catch (e) {
      return this.llmConfig.describe() + "\nÉchec du test : " + (e as Error).message;
    }
  }

  private canReference(e: Entity): boolean {
    if (this.last && this.last.visible.some((v) => v.id === e.id)) return true;
    const room = this.world.currentRoom;
    return this.memory.hasSeen(e.id) && room != null && this.world.isInRoom(e, room);
  }

  /**
   * around : faire un tour sur soi-même (les quatre directions), en entrant quelque part ou en disant « regarder ».
   * Les directions restent données par rapport au regard de départ.
   */
  perceive(around = false): PerceptionReport {
    const world = this.world;
    let main: Retina;
    if (around) {
      const player = world.player;
      const yaw = player.yaw;
      const views: Retina[] = [];
      const offsets = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
      for (const offset of offsets) {
        player.yaw = yaw + offset;
        const view = this.eye.capture(player, this.raycaster);
        this.lighting.mark(view);
        views.push(view);
      }
      player.yaw = yaw;
      main = Retina.merge(views, offsets);
    } else {
      main = this.eye.capture(world.player, this.raycaster);
    }
    let focus: Retina | null = null;
    this.leaning = false;
    this.lookFrom = this.lookAt = null;
    const target = world.find(this.focusId);
    const room = world.currentRoom;
    if (target && world.isPresent(target) && room && world.isInRoom(target, room)) {
      const player = world.player;
      let eye = player.eye;
      const horizontal = horizontalDistance(player.position, target);
      if (horizontal <= 5) {
        const small = Math.max(target.size.x, target.size.y, target.size.z) < 0.6;
        if (horizontal <= player.reach && (target.has(Traits.Container) || small)) {
          const toward = new Vec3(target.position.x - player.position.x, 0, target.position.z - player.position.z);
          const flat = toward.length();
          const edge = Math.max(target.size.x, target.size.z) / 2 + 0.1;
          const lean = Math.min(0.7, Math.max(0, flat - edge));
          if (lean > 0.05 && flat > 1e-3) {
            eye = eye.add(toward.scale(lean / flat)).sub(new Vec3(0, 0.2, 0));
            this.leaning = true;
          }
        }
        const radius = target.size.length() / 2;
        const dist = Math.max(0.1, Vec3.distance(eye, target.position));
        const half = clamp(Math.atan(radius / dist) * 1.3, (3 * Math.PI) / 180, (25 * Math.PI) / 180);
        focus = this.eye.captureFocus(this.raycaster, eye, target.position, half);
        this.lookFrom = eye;
        this.lookAt = target.position;
      }
    }
    if (!around) this.lighting.mark(main);
    if (focus) this.lighting.mark(focus);
    return (this.last = this.analyzer.analyze(main, focus, focus ? this.focusId : null, this.leaning));
  }

  /** Fait avancer le monde, par pas d'au plus une seconde. Renvoie ce qui mérite d'être dit. */
  advance(seconds: number): WorldNotice[] {
    const world = this.world;
    const notices: WorldNotice[] = [];
    while (seconds > 1e-4 && world.ending == null) {
      const dt = Math.min(1, seconds);
      const from = world.clock.seconds;
      world.clock.seconds += dt;
      seconds -= dt;
      const step: WorldNotice[] = [];
      processTime(world, from, world.clock.seconds, step);
      if (world.ending == null && world.clock.isDawn) {
        world.ending = "aube";
        step.push(notice(world.dawnText, NoticePriority.Urgent, "solennel", "aube"));
      }
      for (const sim of this.simulations) sim.tick(world, dt, step);
      for (const sound of world.sounds) {
        if (sound.byPlayer) continue;
        const heard = Hearing.hear(world, sound);
        if (heard)
          step.push(notice(heard.sentence, heard.strength === "fort" ? NoticePriority.Urgent : NoticePriority.Avertissement,
            heard.strength === "faible" ? "murmuré" : "inquiet", heard.key));
      }
      world.sounds.length = 0;
      if (step.some((n) => n.key?.startsWith("evanoui:"))) this.fainted = true;
      for (const n of step) {
        const key = n.key ?? n.text;
        const told = this.toldAt.get(key);
        if (told !== undefined && world.clock.seconds - told < this.repeatAfter) continue;
        this.toldAt.set(key, world.clock.seconds);
        notices.push(n);
      }
    }
    return notices;
  }

  /** Le temps passe sans que le joueur agisse. Renvoie un récit seulement si le monde a quelque chose à dire. */
  async tick(seconds: number): Promise<TurnOutput | null> {
    this.idle += seconds;
    this.sinceAmbiance += seconds;
    this.sinceEvent += seconds;
    this.pending.push(...this.advance(seconds));
    if (this.pending.length === 0) return null;

    const top = Math.max(...this.pending.map((n) => n.priority)) as NoticePriority;
    if (top === NoticePriority.Avertissement && this.sinceEvent < this.eventInterval) return null;
    if (top === NoticePriority.Ambiance && (this.idle < this.ambianceAfterIdle || this.sinceAmbiance < this.ambianceInterval)) {
      const latest = this.pending[this.pending.length - 1];
      this.pending.length = 0;
      this.pending.push(latest);
      return null;
    }
    if (top === NoticePriority.Ambiance) this.sinceAmbiance = 0;

    const chosen = top === NoticePriority.Ambiance ? this.pending.slice(-1) : this.pending.filter((n) => n.priority > NoticePriority.Ambiance);
    const seen = new Set<string>();
    const notices = chosen.filter((n) => (seen.has(n.text) ? false : (seen.add(n.text), true)));
    this.pending.length = 0;
    this.sinceEvent = 0;
    const text = notices.map((n) => n.text).join(" ");
    const suggested = [...notices].filter((n) => n.tone != null)
      .sort((a, b) => b.priority - a.priority).map((n) => VoiceTone.find(n.tone))[0] ?? null;
    return {
      text,
      factsJson: this.debug ? notices.map((n) => `[${priorityNames[n.priority]}] ${n.key ?? "-"} : ${n.text}`).join("\n") : null,
      voice: suggested ?? (top === NoticePriority.Urgent ? VoiceTone.find("urgent") : VoiceTone.find("mystérieux")),
      unprompted: true,
      priority: top,
      clock: this.world.clock.label,
      ending: this.world.ending,
      fainted: this.consumeFainted(),
    };
  }

  private consumeFainted(): boolean {
    const f = this.fainted;
    this.fainted = false;
    return f;
  }

  /** La partie en cours, à écrire où l'on veut (navigateur : IndexedDB). */
  save(): string { return SaveData.capture(this.world, this.memory, this.visited).toJson(); }

  /** Reprend une partie sauvegardée sur ce monde (fraîchement construit). Faux si la sauvegarde est illisible. */
  load(json: string): boolean {
    const data = SaveData.fromJson(json);
    if (!data) return false;
    data.applyTo(this.world, this.memory);
    this.visited.clear();
    for (const room of data.visited) this.visited.add(room);
    this.last = null;
    this.focusId = null;
    this.lastTarget = null;
    this.pending.length = 0;
    this.toldAt.clear();
    this.idle = 0;
    this.resumed = true;
    return true;
  }

  async start(): Promise<TurnOutput> {
    if (this.beforePerception) await this.beforePerception();
    const report = this.perceive(true);
    const story = this.world.quests.active.map((q) => `[Quête : ${q.title}] ${q.description}`);
    if (this.resumed) story.unshift(`[Partie reprise : il est ${this.world.clock.label}]`);
    const input = new NarrationInput({
      command: this.resumed ? "(reprise de la partie)" : "(début de la partie)",
      mode: "Full",
      perception: report,
      clock: this.world.clock.label,
      storyEvents: story,
    });
    const { text, tone } = VoiceTone.split(await this.narrator.narrate(input));
    this.memory.commit(report.visible, this.world.currentRoom?.id ?? null);
    const startRoom = this.world.currentRoom?.id;
    if (startRoom) this.visited.add(startRoom);
    return { text, factsJson: this.debug ? input.toJson() : null, voice: tone ?? VoiceTone.guess(input) };
  }

  async play(command: string): Promise<TurnOutput> {
    const world = this.world;
    command = command.trim();
    if (command.toLowerCase() === "debug") {
      this.debug = !this.debug;
      return { text: this.debug ? "Mode debug activé : les faits envoyés au narrateur seront affichés." : "Mode debug désactivé." };
    }
    if (command.toLowerCase() === "llm") return { text: await this.testLlm() };
    const n = normalize(command);
    if (["heure", "l heure", "quelle heure", "quelle heure est il", "quelle heure il est"].includes(n)) {
      const m = world.clock.minutesToDawn;
      return {
        text: `Il est ${world.clock.label}.` + (m != null ? ` L'aube, dans ${m} minute${m > 1 ? "s" : ""}.` : ""),
        clock: world.clock.label,
      };
    }
    if (world.ending != null)
      return {
        text: world.ending === "victoire" ? "Tu es sorti de la maison Verrier. Tape « nouvelle partie » pour recommencer."
          : "La partie est terminée. Tape « nouvelle partie » pour recommencer.",
        ending: world.ending,
      };

    this.last ??= this.perceive();
    const before = this.last;
    const roomBefore = world.currentRoom?.id;
    const action = await this.parser.parse(command, this.buildContext());
    const result = this.resolver.apply(action);
    if (result.quit) return { text: "À bientôt !", quit: true };
    if (result.system) return { text: result.outcomes.join("\n") };

    if (action.target != null && result.success) this.lastTarget = action.target;
    if (result.focusId != null) this.focusId = result.focusId;
    else if (result.viewChanged || result.fullLook) this.focusId = null;
    const wasLeaning = this.leaning;

    for (const ev of result.events) {
      const moved = world.find(ev.subject);
      if (!moved) continue;
      const support = world.find(ev.object);
      const where = ev.kind === "PlacedIn" && support ? "dans " + definite(support)
        : ev.kind === "PlacedOn" && support ? "sur " + definite(support)
        : ev.kind === "Dropped" ? "par terre" : null;
      if (where != null) this.memory.note(moved.id, indefinite(moved), where, world.currentRoom?.id ?? null);
    }

    const story = processTriggers(world, result.events);
    world.turn++;
    this.pending.push(...this.advance(result.duration));
    story.push(...this.pending.filter((p) => p.priority > NoticePriority.Ambiance).map((p) => p.text));
    this.pending.length = 0;
    this.idle = 0;

    if (this.beforePerception) await this.beforePerception();
    const room = world.currentRoom?.id ?? null;
    const movedRoom = room != null && room !== roomBefore;
    const firstVisit = movedRoom && !this.visited.has(room!);
    if (firstVisit) this.visited.add(room!);
    const fullLook = result.fullLook || firstVisit;
    const report = this.perceive(fullLook);
    const leanedOver = world.find(this.focusId);
    if (this.leaning && !wasLeaning && leanedOver) result.outcomes.push(`Tu te penches au-dessus ${ofDefinite(leanedOver)}.`);
    const examined = result.examinedId != null ? this.analyzer.describe(world.get(result.examinedId)) : null;
    for (const v of report.visible)
      v.cameIntoReach = v.withinReach && before.visible.find((b) => b.id === v.id)?.withinReach !== true;

    const mode: NarrationMode = fullLook ? "Full"
      : examined ? "Examine"
      : movedRoom ? "Return"
      : result.viewChanged && result.success ? "View"
      : "Outcome";
    const input = new NarrationInput({
      command, mode, success: result.success, outcomes: result.outcomes, storyEvents: story,
      perception: report, examined, clock: world.clock.label, readText: result.readText,
    });
    let { text, tone } = VoiceTone.split(await this.narrator.narrate(input));
    if (result.readText != null) text = text.trimEnd() + "\n« " + result.readText.trim() + " »";
    this.memory.commit(report.visible, world.currentRoom?.id ?? null);
    return {
      text, factsJson: this.debug ? input.toJson() : null, voice: tone ?? VoiceTone.guess(input), clock: world.clock.label,
      readText: result.readText?.trim() ?? null,
      ending: world.ending,
      fainted: this.consumeFainted(),
    };
  }

  private buildContext(): ParseContext {
    const ctx = new ParseContext();
    ctx.lastTarget = this.lastTarget;
    for (const e of this.world.allEntities) {
      const carried = this.world.isCarriedByPlayer(e);
      const visible = this.last?.visible.some((v) => v.id === e.id) === true;
      if (!carried && !(this.world.isPresent(e) && this.canReference(e))) continue;
      const c: Candidate = { id: e.id, name: e.name, aliases: [...e.aliases], isCarried: carried, isVisible: visible, isScenery: e.has(Traits.Scenery) };
      ctx.candidates.push(c);
    }
    for (const r of this.world.rooms) ctx.candidates.push({ id: r.id, name: r.name, aliases: [], isRoom: true });
    return ctx;
  }
}
