import { test } from "vitest";
import { KeywordParser, ParseContext, parseDuration } from "../src/core/language/keywordParser";
import { LlmConfig } from "../src/core/language/llm";
import { LlmParser } from "../src/core/language/llmParser";
import { NarrationInput } from "../src/core/language/narrator";
import { VoiceTone } from "../src/core/language/voiceTone";
import { Vec3 } from "../src/core/math";
import { PerceptionAnalyzer, PerceptionMemory } from "../src/core/perception/analyzer";
import { AabbRaycaster, Eye } from "../src/core/perception/eye";
import { Hearing } from "../src/core/perception/hearing";
import { AmbientSimulation, NoticePriority, type WorldNotice, notice } from "../src/core/simulation/simulation";
import { WatcherSimulation } from "../src/core/simulation/watcher";
import { Entity, Traits } from "../src/core/world/entity";
import { horizontalDistance, rayAabb } from "../src/core/world/geometry";
import { Navigation } from "../src/core/world/navigation";
import { partWorldBox, rotate } from "../src/core/world/part";
import { definite, normalize } from "../src/core/world/text";
import type { WorldState } from "../src/core/world/worldState";
import { buildDemoWorld } from "../src/core/worlds/demoWorld";
import { OneShot, RecordingNarrator, checks, fmt, newGame, sameAction } from "./helpers";

const v = (x: number, y: number, z: number) => new Vec3(x, y, z);

/**
 * Pour les scénarios de traversée et d'obscurité : une lampe allumée au fond du couloir, de l'autre côté du gouffre
 * (dans le jeu, elle est vide sur l'établi).
 */
export function worldWithLampInCorridor(): WorldState {
  const w = buildDemoWorld();
  const lampe = w.get("lampe");
  lampe.placement = "free";
  lampe.parentId = null;
  lampe.position = v(0.3, 0.2, -8.3);
  lampe.lit = true;
  lampe.fuel = 480;
  return w;
}

test("Géométrie et texte", () => {
  const { check, done } = checks();
  const d = rayAabb(Vec3.zero, v(0, 0, -1), v(-1, -1, -5), v(1, 1, -3), 100);
  check(d != null && Math.abs(d - 3) < 1e-4, "un rayon vers -Z touche la boîte à 3 m");
  check(rayAabb(Vec3.zero, v(0, 0, 1), v(-1, -1, -5), v(1, 1, -3), 100) == null, "un rayon dans l'autre sens ne la touche pas");
  check(normalize("Prends l'Étagère !") === "prends l etagere", "normalisation");
  check(definite(new Entity({ id: "e", name: "étagère", feminine: true })) === "l'étagère", "élision de l'article");
  done();
});

test("Perception (position de départ)", () => {
  const { check, done } = checks();
  const world = buildDemoWorld();
  const analyzer = new PerceptionAnalyzer(world, new PerceptionMemory());
  const report = analyzer.analyze(new Eye().capture(world.player, new AabbRaycaster(world)));
  const ids = report.visible.map((x) => x.id);
  check(report.room === "l'atelier", "le joueur est dans l'atelier");
  check(report.facing === "le nord", "il regarde vers le nord");
  for (const id of ["table", "chaise", "boite", "porte"]) check(ids.includes(id), `« ${id} » est visible`, ids.join(","));
  check(!ids.includes("cle"), "la clé (dans la boîte fermée) est invisible");
  check(!ids.includes("veilleur"), "la silhouette (derrière la porte fermée) est invisible");
  const table = report.visible.find((x) => x.id === "table")!;
  check(table.partiallyHiddenBy === "la chaise", "la table est en partie cachée par la chaise", table.partiallyHiddenBy ?? "null");
  const boite = report.visible.find((x) => x.id === "boite")!;
  check(boite.relations.includes("sur la table en bois"), "la boîte est sur la table", boite.relations.join(","));
  check(boite.states.includes("fermée"), "la boîte est fermée");
  const porte = report.visible.find((x) => x.id === "porte")!;
  check(porte.states.includes("fermée à clé"), "la porte est fermée à clé");
  check(report.visible[0].salience >= report.visible[report.visible.length - 1].salience, "tri par saillance");
  const caisse = report.visible.find((x) => x.id === "caisse");
  check(caisse?.direction.includes("droite") === true, "la caisse est sur la droite", caisse?.direction);
  done();
});

test("Parseur à mots-clés et parseur LLM", () => {
  const { check, done } = checks();
  const ctx = new ParseContext();
  for (const e of buildDemoWorld().allEntities)
    ctx.candidates.push({ id: e.id, name: e.name, aliases: [...e.aliases], isVisible: true, isScenery: e.has(Traits.Scenery) });
  ctx.candidates.push({ id: "couloir", name: "couloir", aliases: [], isRoom: true });
  const kp = new KeywordParser();
  const p = (s: string) => kp.parseSync(s, ctx);
  check(sameAction(p("prends la clé"), { verb: "Take", target: "cle" }), "prends la clé");
  check(sameAction(p("Ouvre la boîte"), { verb: "Open", target: "boite" }), "ouvre la boîte");
  check(sameAction(p("pose la boite sur la caisse"), { verb: "PutOn", target: "boite", secondary: "caisse" }), "pose X sur Y");
  check(sameAction(p("mettre la clé dans la boîte"), { verb: "PutIn", target: "cle", secondary: "boite" }), "mettre X dans Y");
  check(sameAction(p("tourne à gauche"), { verb: "Turn", direction: "Left" }), "tourne à gauche");
  check(sameAction(p("demi-tour"), { verb: "Turn", direction: "Back" }), "demi-tour");
  check(sameAction(p("va vers la table"), { verb: "GoTo", target: "table" }), "va vers la table");
  check(sameAction(p("entrer dans le couloir"), { verb: "Enter", target: "couloir" }), "entrer dans le couloir");
  check(sameAction(p("ouvrir la porte avec la clé"), { verb: "Open", target: "porte" }), "ouvrir X avec Y");
  check(sameAction(p("examine la chaise"), { verb: "Examine", target: "chaise" }), "examine la chaise");
  check(p("danser la polka").verb === "Unknown", "commande inconnue");
  check(!p("prends le mur").parserMessage, "« mur » désigne un mur");

  const llmAction = LlmParser.interpret("Voici : {\"verb\":\"puton\",\"target\":\"boite\",\"secondary\":\"caisse\",\"direction\":null}", ctx);
  check(sameAction(llmAction, { verb: "PutOn", target: "boite", secondary: "caisse" }), "JSON → action", JSON.stringify(llmAction));
  check(LlmParser.interpret("{\"verb\":\"take\",\"target\":\"licorne\"}", ctx).target == null, "id inventé rejeté");
  done();
});

test("Ton de lecture (voix)", async () => {
  const { check, done } = checks();
  const s = VoiceTone.split("Le couvercle grince.\nQuelque chose bouge au fond.\nVOIX: mystérieux");
  check(s.text === "Le couvercle grince.\nQuelque chose bouge au fond." && s.tone?.name === "mystérieux", "ligne « VOIX: ton » séparée du texte", s.text);
  check(VoiceTone.split("Tu avances.\n**Voix : inquiète**").tone?.name === "inquiet", "tolère gras, espace, féminin");
  check(VoiceTone.split("Tu avances.").tone == null, "pas de ligne de voix : pas de ton");
  check(VoiceTone.split("Une voix lointaine : bonjour.\nVOIX: calme").text.includes("Une voix lointaine"), "le mot « voix » dans la prose reste");
  check(VoiceTone.find("murmure")?.name === "murmuré" && VoiceTone.find("licorne") == null, "tons reconnus, inconnus rejetés");
  const speech = VoiceTone.forSpeech("[Quête : Sortir de l'atelier] La porte **s'ouvre**.");
  check(speech === "Quête : Sortir de l'atelier. La porte s'ouvre.", "texte nettoyé pour la lecture", speech);

  const { game } = newGame(buildDemoWorld());
  const start = await game.start();
  check(start.voice?.name === "mystérieux", "sans IA : un événement de quête au début → mystérieux", start.voice?.name);
  const turn = await game.play("tourne à gauche");
  check(turn.voice?.name === "neutre", "un simple déplacement → neutre", turn.voice?.name);
  check((await game.play("inventaire")).voice == null, "réponse système : pas de ton");
  done();
});

test("Configuration LLM", () => {
  const { check, done } = checks();
  let c = LlmConfig.from(LlmConfig.parseEnv(["# local", "TELLME_LLM=ollama", "OLLAMA_HOST=0.0.0.0:11434"]));
  check(c.provider === "Ollama" && c.model === LlmConfig.defaultOllamaModel, "TELLME_LLM=ollama → Ollama, modèle par défaut");
  check(c.ollamaHost === "http://localhost:11434", "OLLAMA_HOST normalisé", c.ollamaHost);
  c = LlmConfig.from(LlmConfig.parseEnv(["ANTHROPIC_API_KEY=\"sk-ant-test\""]));
  check(c.provider === "Anthropic" && c.apiKey === "sk-ant-test", "clé Anthropic → API Anthropic");
  c = LlmConfig.from({ ANTHROPIC_API_KEY: "sk-ant-test", TELLME_LLM: "ollama", TELLME_MODEL: "gemma3:12b" });
  check(c.provider === "Ollama" && c.model === "gemma3:12b", "TELLME_LLM=ollama l'emporte sur la clé");
  c = LlmConfig.from({ GROQ_API_KEY: "gsk_test" });
  check(c.provider === "Groq" && c.model === LlmConfig.defaultGroqModel, "seule une clé Groq → Groq, modèle par défaut");
  c = LlmConfig.from({ TELLME_LLM: "groq" });
  check(c.provider === "None" && c.source.includes("GROQ_API_KEY"), "groq sans clé → gabarits, avec la raison");
  c = LlmConfig.from({ TELLME_LLM: "groq", GROQ_API_KEY: "gsk_saved" }, { TELLME_LLM: "ollama" });
  check(c.provider === "Ollama", "les variables d'environnement l'emportent sur les réglages", c.describe());
  c = LlmConfig.from({ TELLME_LLM: "groq", GROQ_API_KEY: "gsk_saved" });
  check(c.provider === "Groq" && c.apiKey === "gsk_saved" && c.source === LlmConfig.savedSettingsLabel, "clé lue dans les réglages du jeu", c.describe());
  c = LlmConfig.from({});
  check(c.provider === "None" && c.source.includes("réglages du jeu"), "sans réglage → gabarits, avec la raison", c.source);
  done();
});

test("Formes composées et perception honnête", async () => {
  const { check, done } = checks();
  const r = rotate(v(1, 0, 0), v(0, 1, 0), Math.PI / 2);
  check(Math.abs(r.z + 1) < 1e-4, "rotation dans le sens direct (comme Godot)");

  const world = buildDemoWorld();
  const boite = world.get("boite");
  check(boite.parts.length === 6, "la boîte est creuse : fond, 4 parois, couvercle");
  const lid = boite.parts[boite.parts.length - 1];
  const lidClosed = partWorldBox(lid, boite.position, false);
  const lidOpen = partWorldBox(lid, boite.position, true);
  check(lidClosed.max.y > boite.max.y - 0.001 && lidOpen.max.z < boite.min.z + 0.06,
    "ouvert, le couvercle quitte le dessus et se rabat derrière la boîte");

  const { game, play } = newGame(world);
  await game.start();
  await play("ouvre la boîte");
  check(game.leaning, "en ouvrant la boîte, on se penche au-dessus");

  world.player.position = v(0, 0, 2.2);
  world.player.yaw = 0;
  await play("tourne vers le nord");
  const far = game.perceive();
  check(far.visible.some((x) => x.id === "boite"), "de loin, on voit la boîte ouverte");
  check(!far.visible.some((x) => x.id === "cle"), "de loin, on ne voit pas la clé au fond de la boîte");
  check(far.visible.find((x) => x.id === "boite")!.contents.length === 0, "le contenu n'est pas « deviné » sans le voir");
  check(far.remembered.some((m) => m.id === "cle" && m.lastKnown === "dans la boîte en fer"), "mais on se souvient qu'elle est dans la boîte");

  let t = await play("examine la boîte");
  check(game.leaning && t.includes("clé"), "examiner la boîte : on s'approche, on se penche, on revoit la clé", t);
  await play("prends la clé");
  t = await play("regarde dans la boîte");
  check(t.includes("vide"), "après avoir pris la clé, on voit le fond : la boîte est vide", t);
  await play("mets la clé dans la boîte");
  await play("ferme la boîte");
  t = await play("prends la clé");
  check(t.includes("fermée"), "on ne prend pas une clé enfermée dans une boîte fermée", t);
  const closed = game.perceive();
  check(!closed.visible.some((x) => x.id === "cle"), "boîte fermée : la clé est invisible");
  check(closed.remembered.some((m) => m.id === "cle" && m.lastKnown === "dans la boîte en fer"), "on sait où on l'a rangée");
  await play("ouvre la boîte");
  t = await play("regarde dans la boîte");
  check(game.leaning && t.includes("clé"), "en regardant dans la boîte, on revoit la clé", t);
  done();
});

test("Pas de répétitions : seul ce qui change est raconté", async () => {
  const { check, done } = checks();
  const world = buildDemoWorld();
  const narrator = new RecordingNarrator();
  const { game, play } = newGame(world, narrator);
  await game.start();
  const last = () => narrator.last!;
  const described = () => last().toDescribe.filter((x) => !x.scenery).map((x) => x.id);

  check(last().mode === "Full" && last().toDescribe.some((x) => x.id === "table"), "au début : description complète");
  await play("demi-tour");
  let t = await play("demi-tour");
  check(last().mode === "View", "se retourner : mode vue");
  check(described().length === 0, "revenir face aux objets déjà décrits : rien n'est redécrit", described().join(","));
  check(last().alreadyDescribed.some((x) => x.id === "table"), "les objets déjà décrits restent nommables (pour situer)");
  check(!t.includes("table en bois,") && !t.includes("boîte en fer, fermée"), "le texte ne redécrit pas la table ni la boîte", t);

  t = await play("va vers la table");
  check(last().perception.visible.some((x) => x.id === "table" && x.cameIntoReach), "la table vient d'être à portée");
  check(t.includes("à portée de main"), "on le dit, sans redécrire la table", t);
  t = await play("ouvre la boîte");
  check(described().includes("boite") && t.includes("clé"), "ce qui change (boîte ouverte, clé) est décrit", t);
  t = await play("regarder");
  check(last().mode === "Full" && described().includes("table"), "« regarder » redonne la description complète");
  check(t.includes("Tu es dans l'atelier"), "avec le lieu", t);
  await play("décris");
  check(last().mode === "Full", "« décris » aussi");
  await play("où suis-je");
  check(last().mode === "Full", "« où suis-je » aussi");

  await play("prends la clé");
  await play("ouvre la porte");
  world.player.position = v(0, 0, -1.9);
  await play("regarder vers le nord");
  await play("passer la porte");
  check(world.currentRoom?.id === "couloir" && last().mode === "Full", "premier passage dans le couloir : description complète");
  await play("demi-tour");
  t = await play("passer la porte");
  check(world.currentRoom?.id === "atelier" && last().mode === "Return", "retour dans l'atelier : simple rappel", t);
  check(t.includes("de retour dans l'atelier") && !t.includes("Tu es dans l'atelier"), "sans redécrire la pièce", t);
  done();
});

test("Navigation (grille, sol, obstacles, gouffre)", () => {
  const { check, done } = checks();
  const world = buildDemoWorld();
  const nav = new Navigation(world);
  check(nav.isWalkable(v(0, 0, 2)), "on tient debout sur le sol de l'atelier");
  check(nav.probe(v(0, 0, -0.8)).by?.id === "table", "pas sous la table");
  check(nav.probe(v(0, 0, -3.05)).by?.id === "porte", "porte fermée : l'embrasure est bouchée");
  check(nav.probe(v(0, 0, -6.4)).kind === "chasm", "pas de sol au-dessus du gouffre");
  check(nav.isWalkable(v(-0.55, 0, -5.3)), "on peut marcher sur la planche (hauteur de marche)");
  check(nav.probe(v(0, 0, 9)).kind === "noFloor", "pas de sol hors du niveau");
  const caisse = world.get("caisse");
  const route = nav.findPath(v(0, 0, 2.2), (p) => horizontalDistance(p, caisse) <= 1.1, caisse.position, 1.1);
  check(route != null && route.points.every((p) => nav.isWalkable(p)), "chemin jusqu'à la caisse, uniquement sur des cases praticables");
  check(nav.findPath(v(0, 0, 2.2), (p) => p.z < -4, v(0, 0, -4.5)) == null, "porte fermée : pas de chemin vers le couloir");
  done();
});

test("Gouffre et planche : se déplacer d'une pièce à l'autre en marchant", async () => {
  const { check, done } = checks();
  const world = worldWithLampInCorridor();
  const { game, play } = newGame(world);
  await game.start();
  const lampe = world.get("lampe");
  const nearLamp = () => horizontalDistance(world.player.position, lampe) <= world.player.reach;

  await play("ouvre la boîte");
  await play("prends la clé");
  let t = await play("ouvre la porte");
  check(new Navigation(world).isWalkable(world.player.position), "la porte qui s'ouvre ne coince pas le joueur dans son battant", t);
  check(!(await play("recule")).includes("empêche"), "on peut reculer après avoir ouvert la porte");
  world.player.position = v(0, 0, -1.9);
  t += await play("regarder vers le nord");
  check(t.includes("lampe"), "porte ouverte : on voit la lampe au fond du couloir", t);

  const before = world.player.position;
  t = await play("va vers la lampe");
  check(t.includes("gouffre") && world.player.position.equals(before), "le gouffre sépare de la lampe (et on ne bouge pas)", t);
  t = await play("passer la porte");
  check(world.currentRoom?.id === "couloir", "on passe dans le couloir", t);
  check(t.includes("planche"), "en entrant, on voit la planche au bord du gouffre", t);
  check(!t.includes("caché par le sol"), "le gouffre n'est pas « caché par le sol »", t);
  let step = "";
  for (let i = 0; i < 8 && !step.includes("bord du gouffre") && !step.includes("s'ouvre juste devant toi"); i++) step = await play("avance");
  check(step.includes("bord du gouffre") || step.includes("s'ouvre juste devant toi"), "en avançant, on s'arrête au bord du gouffre", step);
  const edge = world.player.position;
  t = await play("avance");
  check(t.includes("s'ouvre juste devant toi") && world.player.position.equals(edge), "pas un pas de plus dans le vide", t);
  t = await play("prends la lampe");
  check(lampe.placement !== "carried" && t.includes("gouffre"), "impossible de prendre la lampe de l'autre côté", t);

  t = await play("pousse la planche vers le nord");
  check(t.includes("dépasse au-dessus du gouffre"), "première poussée : la planche surplombe le gouffre", t);
  check((await play("va vers la lampe")).includes("gouffre") && !nearLamp(), "pas encore de passage");
  t = await play("pousse la planche au-dessus du gouffre");
  check(t.includes("enjambe"), "seconde poussée (« au-dessus du gouffre ») : elle enjambe le gouffre", t);
  t = await play("va vers la lampe");
  check(nearLamp(), "on traverse sur la planche jusqu'à la lampe", t);
  check(t.includes("Tu traverses le gouffre sur la longue planche"), "la traversée est racontée", t);
  check(world.player.position.z < world.get("gouffre").min.z, "on est bien de l'autre côté");
  t = await play("prends la lampe");
  check(lampe.placement === "carried", "on prend la lampe", t);
  t = await play("passer la porte");
  check(world.currentRoom?.id === "atelier", "retour à l'atelier par la planche et la porte", t);
  check(world.quests.get("sortir")?.status === "Completed", "la quête est accomplie");
  done();
});

test("Horloge et monde asynchrone", async () => {
  const { check, done } = checks();
  check(parseDuration("30 secondes") === 30 && parseDuration("2 minutes") === 120 && parseDuration("une minute") === 60 && parseDuration("") == null,
    "durées : « 30 secondes », « 2 minutes », « une minute »");

  let world = buildDemoWorld();
  let { game, play } = newGame(world);
  await game.start();
  const tick = (dt: number) => game.tick(dt);

  check(world.clock.label === "3 h 00", "la nuit commence à 3 h 00", world.clock.label);
  let t0 = world.clock.seconds;
  await play("tourne à gauche");
  check(Math.abs(world.clock.seconds - t0 - 1) < 0.01, "tourner prend une seconde", String(world.clock.seconds));
  t0 = world.clock.seconds;
  const start = world.player.position;
  await play("va vers la caisse");
  const walked = Vec3.distance(start, world.player.position);
  check(world.clock.seconds - t0 >= walked / 1.2 - 0.3, `marcher prend du temps (≈ ${fmt(walked)} m → ${fmt(world.clock.seconds - t0)} s)`);
  t0 = world.clock.seconds;
  let t = await play("attends 2 minutes");
  check(Math.abs(world.clock.seconds - t0 - 120) < 0.01 && t.includes("attends"), "« attends 2 minutes » : deux minutes passent", t);
  check(t.includes("Dong… dong… dong…") && t.includes("horloge") && t.includes("à l'étage") && !t.includes("au-dessus"),
    "ce qui arrive pendant l'attente est raconté avec elle (horloge à l'étage, à 120 s)", t);
  check((await play("quelle heure est-il")).startsWith("Il est 3 h 0"), "« quelle heure est-il »");
  check((await tick(1)) == null, "une seconde sans événement : silence");

  game.simulations.push(new OneShot(world.clock.seconds + 5, notice("Un plancher grince à l'étage.")));
  let said = null;
  let waited = 0;
  for (; waited < 10 && said == null; waited++) said = await tick(1);
  check(said != null && said.unprompted === true && said.text.includes("plancher grince"), `avertissement raconté sans commande (${waited} s)`, said?.text);
  check((await tick(1)) == null, "et pas deux fois");

  world = buildDemoWorld();
  ({ game, play } = newGame(world));
  game.simulations.push(new AmbientSimulation(1, 4, 4));
  await game.start();
  const times: number[] = [];
  for (let i = 1; i <= 300; i++) {
    const amb = await game.tick(1);
    if (amb && amb.priority === NoticePriority.Ambiance) {
      times.push(i);
      check(world.rooms[0].ambientLines.some((l) => amb.text.includes(l)), "une phrase d'ambiance de la pièce", amb.text);
    }
  }
  check(times.length >= 2 && times[0] >= game.ambianceAfterIdle && times.slice(1).every((x, i) => x - times[i] >= game.ambianceInterval),
    `ambiance : pas avant ${game.ambianceAfterIdle} s d'inaction, au plus une fois toutes les ${game.ambianceInterval} s`, times.join(","));
  await game.play("tourne à droite");
  let tooSoon = false;
  for (let i = 0; i < 40; i++) tooSoon ||= (await game.tick(1)) != null;
  check(!tooSoon, "après une commande, l'inaction repart de zéro");
  const waitText = (await game.play("attends 2 minutes")).text;
  check(!world.rooms[0].ambientLines.some((l) => waitText.includes(l)), "l'ambiance ne se mêle pas au récit des actions", waitText);

  await game.play("tourne à gauche");
  game.simulations.push(new OneShot(world.clock.seconds + 1, notice("Quelque chose respire juste derrière toi.", NoticePriority.Urgent)));
  said = (await game.tick(1)) ?? (await game.tick(1));
  check(said?.priority === NoticePriority.Urgent && said.voice?.name === "urgent", "urgence racontée aussitôt, ton urgent", said?.text);
  done();
});

test("Lumière : pénombre, lampe, réservoir, allumettes, huile", async () => {
  const { check, done } = checks();
  const world = worldWithLampInCorridor();
  const { game, play } = newGame(world);
  const lampe = world.get("lampe");
  lampe.lit = false;
  const lanterne = world.get("lanterne");
  lanterne.lit = false;
  world.get("porte").setOpen(true);
  world.get("porte").isLocked = false;
  world.player.position = v(0, 0, -3.85);
  world.player.yaw = 0;
  const dark = game.perceive();
  let ids = dark.visible.map((x) => x.id);
  check(ids.includes("planche"), "pénombre : la planche, à moins de 2 m, se distingue", ids.join(","));
  check(!ids.includes("gouffre") && !ids.includes("lampe"), "lampe éteinte : ni le gouffre ni la lampe, plus loin, ne se voient", ids.join(","));
  check(dark.shapes.some((s) => s.includes("sol qui semble s'interrompre")), "on devine que le sol s'interrompt", dark.shapes.join(" | "));

  lampe.lit = true;
  lanterne.lit = true;
  const lit = game.perceive();
  ids = lit.visible.map((x) => x.id);
  check(ids.includes("lampe") && ids.includes("gouffre"), "lampe allumée au fond : on la voit, et le gouffre qu'elle éclaire", ids.join(","));
  check(lit.visible.find((x) => x.id === "lampe")!.states.includes("allumée"), "la lampe est « allumée »");

  lampe.placement = "carried";
  lampe.parentId = null;
  lampe.fuel = 480;
  const texts = (ns: WorldNotice[]) => ns.map((n) => n.text).join(" | ");
  let notices = game.advance(200);
  check(notices.some((n) => n.text.includes("faiblit")), "à mi-réservoir : la flamme faiblit", texts(notices));
  notices = game.advance(170);
  check(notices.some((n) => n.text.includes("baisse")) && lampe.effectiveLightRadius < lampe.lightRadius,
    "à 20 % : la flamme baisse et éclaire moins loin", String(lampe.effectiveLightRadius));
  notices = game.advance(200);
  check(!lampe.lit && notices.some((n) => n.text.includes("s'éteint") && n.priority === NoticePriority.Urgent),
    "réservoir vide : la lampe s'éteint (urgent dans la pénombre)", texts(notices));

  let t = await play("allume la lampe");
  check(!lampe.lit && t.includes("réservoir"), "réservoir vide : impossible de la rallumer", t);
  world.player.position = v(0, 0, -1.5);
  world.player.yaw = Math.PI;
  game.perceive();
  world.player.yaw = 0;
  await play("va vers la table");
  t = await play("verse l'huile dans la lampe");
  check((lampe.fuel ?? 0) > 500 && t.includes("réservoir est maintenant"), "« verse l'huile dans la lampe » remplit le réservoir", t);
  t = await play("allume la lampe");
  check(!lampe.lit && t.includes("allumettes"), "sans allumettes : impossible", t);
  await play("prends les allumettes");
  t = await play("allume la lampe");
  check(lampe.lit && world.get("allumettes").matchCount === 2 && t.includes("allumette"), "une allumette, et la lampe brûle", t);
  t = await play("éteins la lampe");
  check(!lampe.lit && t.includes("souffles"), "« éteins la lampe »", t);
  check((await play("allume")).includes("allumes") && lampe.lit, "« allume » tout court : la lampe qu'on porte");
  const json = new NarrationInput({ command: "x", mode: "View", perception: dark }).toJson();
  check(json.includes("\"obscurite\":true") && json.includes("formes_dans_le_noir"), "le narrateur sait qu'il fait noir", json);
  done();
});

test("Son : distance, direction, portes", async () => {
  const { check, done } = checks();
  const world = buildDemoWorld();
  world.player.position = v(0, 0, 2.2);
  world.player.yaw = 0;
  const hear = (where: Vec3, loudness = 55) => Hearing.hear(world, { position: where, loudness, description: "un grincement" });

  check(hear(v(0, 1, 2.9))?.where === "derrière toi", "un son dans la pièce, derrière : « derrière toi »", hear(v(0, 1, 2.9))?.where);
  check(hear(v(2.5, 1, 2.2))?.where === "sur ta droite", "à droite : « sur ta droite »");
  check(hear(v(0, 1, -1))?.where === "devant toi", "devant : « devant toi »");
  const closed = hear(v(0, 1, -6), 60);
  world.get("porte").setOpen(true);
  const open = hear(v(0, 1, -6), 60);
  check(closed != null && open != null && open.level - closed.level > 8 && closed.where === "derrière la porte",
    `porte fermée : plus faible qu'ouverte (${fmt(closed?.level, 0)} dB contre ${fmt(open?.level, 0)} dB), « derrière la porte »`);
  world.get("porte").setOpen(false);
  check(hear(v(0, 1, -8.5), 25) == null, "des pas feutrés au fond du couloir, porte fermée : on n'entend rien");
  check(hear(v(1, 4.5, 1), 75)?.where === "à l'étage", "au-dessus du plafond : « à l'étage »", hear(v(1, 4.5, 1), 75)?.where);
  check(hear(v(0, 2.8, 2.2), 40)?.where === "au-dessus de toi", "sous le plafond de la pièce : « au-dessus de toi »", hear(v(0, 2.8, 2.2), 40)?.where);
  check(hear(v(0, 1, 1.5), 75)?.strength === "fort", "un grand bruit tout près : fort");

  const { game } = newGame(world);
  await game.start();
  world.sounds.push({ position: v(0, 1, 2.9), loudness: 50, description: "un raclement", byPlayer: true });
  check(game.advance(1).length === 0, "ses propres bruits ne sont pas racontés au joueur");
  world.sounds.push({ position: v(0, 1, 2.9), loudness: 50, description: "un raclement" });
  const notices = game.advance(1);
  check(notices.some((n) => n.text.startsWith("Un raclement — derrière toi")), "un bruit qu'on n'a pas fait : « Un raclement — derrière toi ! »",
    notices.map((n) => n.text).join(" | "));
  check(world.sounds.length === 0, "les sons sont consommés à chaque pas de temps");
  await game.play("pousse la caisse");
  check(world.sounds.length === 0, "les bruits des actions du joueur aussi");
  done();
});

test("Le Veilleur", () => {
  const { check, done } = checks();
  const setup = () => {
    const w = worldWithLampInCorridor();
    w.get("porte").isLocked = false;
    w.get("porte").setOpen(true);
    w.get("planche").position = v(-0.55, 0.05, -6.3);
    const { game: g } = newGame(w);
    const watcher = new WatcherSimulation(w, "veilleur");
    g.simulations.push(watcher);
    return { world: w, game: g, watcher };
  };
  const distance = (w: WorldState) => horizontalDistance(w.player.position, w.get("veilleur"));
  const texts = (ns: WorldNotice[]) => ns.map((n) => n.text).join(" | ");

  // 1. Éclairé par la lampe qu'on tient, regardé : il ne bouge pas.
  let { world, game, watcher } = setup();
  world.get("lampe").placement = "carried";
  world.get("lampe").parentId = null;
  world.player.position = v(-0.6, 0, -5.6);
  world.player.yaw = 0;
  const lair = world.get("veilleur").position;
  check(watcher.isSeen(world), "face à lui, à la lumière de la lampe : on le voit");
  game.advance(20);
  check(world.get("veilleur").position.equals(lair), "regardé : il ne bouge pas d'un pouce");
  let report = game.perceive();
  check(report.visible.some((x) => x.id === "veilleur" && x.states.includes("immobile")), "le narrateur le voit « immobile »");

  // 2. On lui tourne le dos dans le noir : il avance, on entend ses pas, et il nous attrape.
  ({ world, game, watcher } = setup());
  world.get("lampe").lit = false;
  world.player.position = v(0, 0, -4.2);
  world.player.yaw = 0;
  const start = distance(world);
  check(!watcher.isSeen(world), "dans le noir, au-delà de deux mètres : on ne le voit pas");
  const notices = game.advance(3);
  check(distance(world) < start - 1, `invisible, il avance (${fmt(start)} m → ${fmt(distance(world))} m)`);
  notices.push(...game.advance(2));
  check(notices.some((n) => n.text.startsWith("Frrt… frrt… Des pas")), "on entend ses pas (« Frrt… frrt… Des pas… »)", texts(notices));
  for (let i = 0; i < 20 && distance(world) > 1.6; i++) game.advance(0.5);
  check(watcher.isSeen(world), `à ${fmt(distance(world))} m dans la pénombre, on le distingue : il se fige`);
  const frozen = world.get("veilleur").position;
  game.advance(5);
  check(world.get("veilleur").position.equals(frozen), "tant qu'on le regarde, il reste figé");
  report = game.perceive();
  check(report.visible.some((x) => x.id === "veilleur"), "il est dans ce qu'on voit");

  world.get("allumettes").placement = "carried";
  world.get("allumettes").parentId = null;
  world.player.yaw = Math.PI;
  const caught: WorldNotice[] = [];
  for (let i = 0; i < 10 && !caught.some((n) => n.text.includes("main glacée")); i++) caught.push(...game.advance(1));
  const faint = caught.find((n) => n.text.includes("main glacée"));
  check(faint?.priority === NoticePriority.Urgent, "dos tourné : il nous attrape (urgent)", texts(caught));
  check(world.currentRoom?.id === "atelier" && faint?.text.includes("reprends connaissance") === true, "on reprend connaissance dans l'atelier", faint?.text);
  check(world.get("veilleur").position.equals(lair), "il est retourné dans son antre");
  check(world.get("allumettes").placement === "free" && world.get("allumettes").position.z < -3, "la boîte d'allumettes est restée dans le couloir", faint?.text);
  check(world.clock.seconds >= 300, "cinq minutes ont passé");

  // 3. Avec la lampe allumée en main, il garde ses distances, même dos tourné.
  ({ world, game, watcher } = setup());
  let lampe = world.get("lampe");
  lampe.placement = "carried";
  lampe.parentId = null;
  world.player.position = v(0, 0, -4.2);
  world.player.yaw = Math.PI;
  let closest = Infinity;
  for (let i = 0; i < 40; i++) {
    game.advance(1);
    closest = Math.min(closest, distance(world));
  }
  check(closest > 1.8 && world.currentRoom?.id === "couloir", `lampe allumée : il ne s'approche pas à moins de 2 m (au plus près : ${fmt(closest)} m)`);
  check(closest < 3.8, `mais il rôde à la lisière de la lumière (${fmt(closest)} m)`);

  // 4. La lumière le repousse, même regardé ; acculé, il se fond dans l'ombre.
  ({ world, game, watcher } = setup());
  lampe = world.get("lampe");
  lampe.placement = "carried";
  lampe.parentId = null;
  world.player.position = v(-0.55, 0, -5.3);
  world.player.yaw = 0;
  const veilleur = world.get("veilleur");
  veilleur.position = v(-0.6, 0.95, -7.3);
  check(watcher.isSeen(world), "on le voit, dans la lumière");
  const d0 = distance(world);
  const fled = game.advance(2);
  check(distance(world) > d0 + 0.5 || veilleur.position.y < -50, `regardé mais éclairé : il recule quand même (${fmt(d0)} m → ${fmt(distance(world))} m)`, texts(fled));
  world.player.position = v(-0.55, 0, -7.1);
  fled.push(...game.advance(3));
  check(veilleur.position.y < -50 && fled.some((n) => n.text.includes("fond dans l'ombre")), "acculé dans la lumière : il se fond dans l'ombre", texts(fled));
  check(new Navigation(world).isWalkable(v(-0.6, 0, -8.6)), "son coin n'est plus encombré");
  world.player.position = v(0, 0, 1.5);
  game.advance(2);
  check(veilleur.position.equals(lair), "quand son antre retombe dans le noir, il y revient");
  done();
});

