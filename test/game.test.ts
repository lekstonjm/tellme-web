import { test } from "vitest";
import { Game, type TurnOutput } from "../src/core/game";
import { KeywordParser, ParseContext } from "../src/core/language/keywordParser";
import { LlmNarrator } from "../src/core/language/narrator";
import { Vec3, ieeeRemainder } from "../src/core/math";
import { Lighting } from "../src/core/perception/lighting";
import { notice } from "../src/core/simulation/simulation";
import { WatcherSimulation } from "../src/core/simulation/watcher";
import { Entity, Traits } from "../src/core/world/entity";
import { relativeAzimuth } from "../src/core/world/geometry";
import { Navigation } from "../src/core/world/navigation";
import { normalize } from "../src/core/world/text";
import { Room } from "../src/core/world/worldState";
import { buildDemoWorld } from "../src/core/worlds/demoWorld";
import { buildVerrierHouse, verrierDawn } from "../src/core/worlds/verrierHouse";
import { OneShot, checks, fmt, newGame } from "./helpers";

const v = (x: number, y: number, z: number) => new Vec3(x, y, z);

test("Fluidité : portes, récits spontanés, redites", async () => {
  const { check, done } = checks();
  // 1. Une porte fermée (non verrouillée) sur le chemin s'ouvre toute seule.
  let world = buildDemoWorld();
  let { game, play } = newGame(world);
  await game.start();
  world.get("porte").isLocked = false;
  let t = await play("va dans le couloir");
  check(world.currentRoom?.id === "couloir" && world.get("porte").isOpen, "« va dans le couloir » : la porte s'ouvre en passant", t);
  check(t.includes("Tu ouvres la porte"), "et on le dit", t);

  // 2. Verrouillée, avec la clé en poche.
  world = buildDemoWorld();
  ({ game, play } = newGame(world));
  await game.start();
  await play("ouvre la boîte");
  await play("prends la clé");
  t = await play("passe la porte");
  check(world.currentRoom?.id === "couloir" && !world.get("porte").isLocked, "porte verrouillée, clé en poche : « passe la porte » suffit", t);
  world = buildDemoWorld();
  ({ game, play } = newGame(world));
  await game.start();
  t = await play("va dans le couloir");
  check(world.currentRoom?.id === "atelier" && t.includes("à clé"), "sans la clé : « fermée à clé »", t);

  // 3. Le battant ouvert ne gêne plus.
  world = buildDemoWorld();
  world.get("porte").isLocked = false;
  world.get("porte").setOpen(true);
  const nav = new Navigation(world);
  const leaf = world.get("porte");
  check(leaf.max.z < -2.85 && leaf.size.x > leaf.size.z, "ouverte à fond, la porte est à plat contre le mur");
  check(nav.isWalkable(v(leaf.position.x, 0, leaf.max.z + 0.3)), "on circule juste devant le battant");

  // 4. Les pas du Veilleur ne sont pas répétés à chaque pas.
  world = buildDemoWorld();
  world.get("porte").isLocked = false;
  world.get("porte").setOpen(true);
  world.get("lampe").lit = false;
  world.get("planche").position = v(-0.55, 0.05, -6.3);
  world.player.position = v(0, 0, -3.6);
  world.player.yaw = Math.PI;
  ({ game, play } = newGame(world));
  const slow = new WatcherSimulation(world, "veilleur");
  slow.speed = 0.2;
  game.simulations.push(slow);
  const heard = game.advance(20).filter((n) => n.text.includes("Frrt"));
  check(heard.length >= 1 && heard.length <= 3, `20 s de pas du Veilleur : ${heard.length} récit(s), pas un toutes les 2,5 s`,
    heard.map((n) => n.text).join(" | "));

  // 5. Deux avertissements rapprochés : un seul récit, qui les regroupe.
  world = buildDemoWorld();
  ({ game, play } = newGame(world));
  await game.start();
  game.simulations.push(new OneShot(world.clock.seconds + 1, notice("Crac. Un volet.")));
  game.simulations.push(new OneShot(world.clock.seconds + 3, notice("Toc. Une branche.")));
  game.simulations.push(new OneShot(world.clock.seconds + 5, notice("Clac. Une fenêtre.")));
  const told: string[] = [];
  for (let i = 0; i < 20; i++) {
    const said = await game.tick(1);
    if (said) told.push(said.text);
  }
  check(told.length === 2 && told[0] === "Crac. Un volet." && told[1] === "Toc. Une branche. Clac. Une fenêtre.",
    "récits spontanés : au plus un toutes les 10 s, regroupés, tels quels", told.join(" | "));

  // 4 bis. « va à la porte » : devant le passage.
  world = buildDemoWorld();
  world.get("porte").isLocked = false;
  world.get("porte").setOpen(true);
  ({ game, play } = newGame(world));
  await game.start();
  t = await play("va à la porte");
  const toDoorway = Math.hypot(world.player.position.x, world.player.position.z + 3.05);
  check(toDoorway <= 1.0 && world.currentRoom?.id === "atelier" && t.includes("devant la porte"),
    `« va à la porte » : devant le passage (${fmt(toDoorway)} m de l'embrasure)`, t);
  check(normalize(t).includes("vers le couloir"), "on dit où elle mène", t);
  t = await play("va à la porte du couloir");
  check(world.currentRoom?.id === "atelier" && t.includes("devant la porte"), "« la porte du couloir » désigne la porte (sans la franchir)", t);
  t = await play("sors");
  check(world.currentRoom?.id === "couloir", "« sors » : une seule sortie, on la prend", t);

  // 4 ter. Deux portes : « sors » demande laquelle.
  world = buildDemoWorld();
  world.entities.delete("mur_est");
  const scen = (id: string, name: string, position: Vec3, size: Vec3) => world.add(new Entity({ id, name, traits: Traits.Scenery, position, size }));
  scen("mur_est_s", "mur de briques", v(3.05, 1.5, 1.825), v(0.1, 3, 2.55));
  scen("mur_est_n", "mur de briques", v(3.05, 1.5, -1.825), v(0.1, 3, 2.55));
  scen("seuil_cuisine", "sol en béton", v(3.05, -0.05, 0), v(0.1, 0.1, 1));
  scen("sol_cuisine", "sol en carreaux", v(5.1, -0.05, 0), v(4, 0.1, 4));
  world.rooms.push(new Room({ id: "cuisine", name: "cuisine", feminine: true, min: v(3.1, 0, -2), max: v(7.1, 3, 2) }));
  const porte2 = world.add(new Entity({
    id: "porte_cuisine", name: "porte vitrée", feminine: true, traits: Traits.Openable | Traits.Door,
    position: v(3.05, 1.05, 0), size: v(0.1, 2.1, 1), roomA: "atelier", roomB: "cuisine",
  }));
  porte2.setupDoorSwing(v(0, 0, 0));
  ({ game, play } = newGame(world));
  await game.start();
  t = await play("sors");
  check(world.currentRoom?.id === "atelier" && t.startsWith("Par où ?") && t.includes("vers le couloir") && t.includes("vers la cuisine"),
    "deux portes : « sors » demande par où", t);
  t = await play("va dans la cuisine");
  check(world.currentRoom?.id === "cuisine" && porte2.isOpen, "« va dans la cuisine » : ouvre la porte vitrée et passe", t);
  check(porte2.max.x < 3.05 && porte2.size.z > porte2.size.x, "la porte vitrée, ouverte à fond, est à plat contre le mur de l'atelier");

  // 6. Filet anti-redites du narrateur.
  const cleaned = LlmNarrator.withoutRepeats("Le froid te mord les doigts. La porte est ouverte.", ["Tu avances. Le froid te mord les doigts."]);
  check(cleaned === "La porte est ouverte.", "une phrase déjà dite n'est pas redite", cleaned);
  done();
});

test("Escape game : lire, code, cadran, sauvegarde", async () => {
  const { check, done } = checks();
  check(["4 h 10", "4h10", "4:10", "quatre heures dix", "4 heures 10"].every((x) => Entity.canonicalDial(x) === "4:10"),
    "« 4 h 10 », « 4h10 », « quatre heures dix »… → 4:10");
  check(Entity.canonicalDial("midi") === "12:00" && Entity.canonicalDial("trois heures et quart") === "3:15" && Entity.canonicalDial("vingt et une heures") === "21:00",
    "« midi », « trois heures et quart », « vingt et une heures »",
    `${Entity.canonicalDial("midi")} ${Entity.canonicalDial("trois heures et quart")} ${Entity.canonicalDial("vingt et une heures")}`);
  check(Entity.canonicalCode("quatre un trois") === "413" && Entity.canonicalCode("4-1-3") === "413", "codes : « quatre un trois », « 4-1-3 » → 413");

  let world = buildDemoWorld();
  let { game, play } = newGame(world);
  await game.start();
  const parser = new KeywordParser();
  const ctx = () => {
    const c = new ParseContext();
    for (const e of world.allEntities) c.candidates.push({ id: e.id, name: e.name, aliases: [...e.aliases], isVisible: true });
    return c;
  };
  let p = parser.parseSync("compose 413 sur le cadenas", ctx());
  check(p.verb === "EnterCode" && p.target === "coffret" && p.value === "413", "« compose 413 sur le cadenas »", `${p.verb} ${p.target} ${p.value}`);
  p = parser.parseSync("entre le code 4 1 3", ctx());
  check(p.verb === "EnterCode" && p.target == null && Entity.canonicalCode(p.value!) === "413", "« entre le code 4 1 3 » (pas « entrer »)", `${p.verb} ${p.value}`);
  p = parser.parseSync("règle la pendule sur 4 h 10", ctx());
  check(p.verb === "SetDial" && p.target === "pendule" && Entity.canonicalDial(p.value!) === "4:10", "« règle la pendule sur 4 h 10 »", `${p.verb} ${p.target} ${p.value}`);
  p = parser.parseSync("règle les aiguilles de l'horloge à quatre heures dix", ctx());
  check(p.verb === "SetDial" && p.target === "pendule" && Entity.canonicalDial(p.value!) === "4:10", "« règle les aiguilles de l'horloge à quatre heures dix »",
    `${p.verb} ${p.target} ${p.value} ${p.parserMessage}`);
  p = parser.parseSync("tourne les aiguilles sur 4h10", ctx());
  check(p.verb === "SetDial" && p.target == null, "« tourne les aiguilles sur 4h10 » (pas « tourner »)", `${p.verb} ${p.value}`);
  p = parser.parseSync("lis le carnet", ctx());
  check(p.verb === "Read" && p.target === "carnet", "« lis le carnet »");

  let t = await play("va vers la table");
  check(t.includes("carnet"), "près de la table, on remarque le carnet", t);
  t = await play("lis le carnet");
  check(t.includes("« Le coffret : quatre, un, trois. Ne l'oublie plus."), "le texte lu est donné mot pour mot", t);
  t = await play("ouvre le coffret");
  check(world.get("coffret").isLocked && t.includes("cadenas"), "le coffret résiste : cadenas à code", t);
  t = await play("compose 412 sur le cadenas");
  check(world.get("coffret").isLocked && t.includes("ne s'ouvre pas"), "mauvais code : rien", t);
  t = await play("compose quatre un trois");
  check(!world.get("coffret").isLocked && t.includes("4-1-3"), "bon code : le cadenas s'ouvre", t);
  await play("ouvre le coffret");
  await play("prends la note");
  t = await play("lis la note");
  check(t.includes("quatre heures dix"), "on lit la note qu'on tient", t);
  t = await play("regarde vers l'ouest");
  check(t.includes("pendule"), "à l'ouest, la pendule", t);
  t = await play("ouvre le tiroir");
  check(!world.get("tiroir").isOpen && t.includes("bloqué"), "le tiroir sous la pendule est bloqué", t);
  t = await play("règle la pendule sur 3 h");
  check(!world.get("tiroir").isOpen && world.get("pendule").dialValue === "3:00", "mauvaise heure : rien", t);
  t = await play("règle la pendule sur quatre heures dix");
  check(world.get("tiroir").isOpen && t.includes("déclic"), "4 h 10 : déclic, le tiroir s'ouvre", t);
  t = await play("regarde dans le tiroir");
  check(t.includes("flacon"), "dans le tiroir : un flacon", t);
  t = await play("prends le flacon");
  check(world.isCarriedByPlayer(world.get("flacon")), "on prend le flacon d'huile", t);

  await play("ouvre la boîte");
  await play("prends la clé");
  await play("passe la porte");
  const json = game.save();
  const position = world.player.position;
  const clock = world.clock.seconds;
  const world2 = buildDemoWorld();
  const { game: game2 } = newGame(world2);
  check(game2.load(json), "la sauvegarde se relit");
  check(world2.player.position.equals(position) && world2.clock.seconds === clock && world2.currentRoom?.id === "couloir", "même endroit, même heure");
  check(world2.get("porte").isOpen && world2.get("porte").position.equals(world.get("porte").position) && !world2.get("porte").isLocked,
    "la porte ouverte, battant à sa place");
  check(!world2.get("coffret").isLocked && world2.get("pendule").dialValue === "4:10" && world2.get("tiroir").isOpen, "énigmes résolues conservées");
  check(world2.isCarriedByPlayer(world2.get("flacon")) && world2.isCarriedByPlayer(world2.get("cle")), "inventaire conservé");
  check(world2.triggers.find((tr) => tr.id === "pendule_reglee")!.fired === true, "déclencheurs déjà passés conservés");
  check(game2.memory.all.length === game.memory.all.length, "mémoire du joueur conservée");
  t = (await game2.start()).text;
  check(t.includes("Partie reprise"), "la reprise est annoncée", t);
  check(!game2.load("{pas du json"), "une sauvegarde abîmée est refusée");

  world = buildDemoWorld();
  ({ game, play } = newGame(world));
  await game.start();
  world.get("carnet").placement = "carried";
  world.get("carnet").parentId = null;
  world.get("lampe").lit = false;
  world.player.position = v(0, 0, -4.2);
  t = await play("lis le carnet");
  check(!t.includes("« Le coffret") && t.includes("trop sombre"), "dans le couloir sans lumière : trop sombre pour lire", t);
  world.get("lampe").lit = true;
  world.get("lampe").placement = "carried";
  world.get("lampe").parentId = null;
  t = await play("lis le carnet");
  check(t.includes("« Le coffret"), "lampe allumée en main : on lit", t);
  done();
});

test("Déplacements : axes cardinaux, se centrer, pousser de derrière", async () => {
  const { check, done } = checks();
  const cardinal = (yaw: number) => Math.abs(ieeeRemainder(yaw, Math.PI / 2)) < 1e-3;
  const deg = (rad: number) => (rad * 180) / Math.PI;

  let world = buildDemoWorld();
  let { game, play } = newGame(world);
  await game.start();
  let P = world.player;

  let t = await play("va vers la caisse");
  const caisse = world.get("caisse");
  const az = deg(relativeAzimuth(P, caisse.position));
  check(cardinal(P.yaw) && Math.abs(az) < 3, `« va vers la caisse » : face à elle, droit devant (écart ${fmt(az, 0)} °), regard cardinal`, t);
  check(Math.abs(P.position.x - caisse.position.x) < 0.01 || Math.abs(P.position.z - caisse.position.z) < 0.01, "et dans son axe");

  P.yaw = 0.3;
  await play("tourne à gauche");
  check(Math.abs(ieeeRemainder(P.yaw - Math.PI / 2, 2 * Math.PI)) < 1e-3, `« tourne à gauche » depuis un regard de travers : plein ouest (${fmt(deg(P.yaw), 0)} °)`);
  P.yaw = 0.2;
  await play("avance");
  check(cardinal(P.yaw), "« avance » : on marche droit, le long d'un axe");

  await play("va à la porte");
  check(Math.abs(P.position.x) < 0.01 && Math.abs(ieeeRemainder(P.yaw, 2 * Math.PI)) < 1e-3,
    `« va à la porte » : centré face au passage (x = ${fmt(P.position.x, 2)}, regard ${fmt(deg(P.yaw), 0)} °)`);

  world = buildDemoWorld();
  world.get("porte").isLocked = false;
  world.get("porte").setOpen(true);
  ({ game, play } = newGame(world));
  await game.start();
  P = world.player;
  P.position = v(0.4, 0, -3.6);
  P.yaw = Math.PI / 2;
  await play("regarde vers le nord");
  const planche = world.get("planche");
  t = await play("pousse la planche vers le nord");
  check(Math.abs(P.position.x - planche.position.x) < 0.01 && P.position.z > planche.max.z && cardinal(P.yaw) && Math.abs(P.yaw) < 1e-3,
    `on se place derrière la planche, dans son axe, face au nord (${fmt(P.position.x, 2)}, ${fmt(P.position.z, 2)})`, t);
  const after1 = P.position;
  t = await play("pousse la planche vers le nord");
  check(!t.includes("places derrière") && P.position.z < after1.z - 0.4, "deuxième poussée : on est déjà derrière, on la suit", t);
  check(t.includes("enjambe"), "la planche enjambe le gouffre", t);
  t = await play("avance");
  t += await play("avance");
  check(P.position.z < -6.4, `« avance » deux fois : on traverse sur la planche, droit devant (z = ${fmt(P.position.z)})`, t);
  done();
});

test("La lanterne de l'atelier", async () => {
  const { check, done } = checks();
  const world = buildDemoWorld();
  const { game, play } = newGame(world);
  let t = (await game.start()).text;
  check(t.includes("lanterne"), "au départ, on voit la lanterne au plafond", t);
  let report = game.perceive();
  check(report.visible.some((x) => x.id === "table") && !report.dark, "la lanterne éclaire l'atelier : la table se voit");
  t = await play("examine la lanterne");
  check(t.includes("chaîne"), "on peut l'examiner", t);
  const seen = game.perceive().visible.find((x) => x.id === "lanterne");
  check(seen?.relations.includes("suspendue au plafond") === true, "elle est « suspendue au plafond » (pas « posée »)", seen?.relations.join(", "));
  world.player.yaw = Math.PI / 2;
  const pendule = game.perceive().visible.find((x) => x.id === "pendule");
  check(pendule?.relations.includes("accrochée au mur") === true, "la pendule est « accrochée au mur »", pendule?.relations.join(", "));
  t = await play("éteins la lanterne");
  check(!world.get("lanterne").lit && t.includes("souffles"), "on peut la souffler", t);
  world.player.position = v(0, 0, 2.2);
  world.player.yaw = 0;
  report = game.perceive();
  check(report.dark && !report.visible.some((x) => x.id === "table"), "lanterne soufflée : l'atelier est dans le noir, la table ne se voit plus",
    report.visible.map((x) => x.id).join(","));
  check(!Lighting.roomLight(world, v(0, 0, 1)), "plus de lumière dans l'atelier (lecture, créature)");
  world.get("lanterne").lit = true;
  check(Lighting.roomLight(world, v(2, 0, 2)), "rallumée, elle éclaire jusqu'aux coins");
  check(!Lighting.roomLight(world, v(0, 0, -4)), "mais pas le couloir, derrière le mur (pour la créature)");
  done();
});

test("Regarder : un tour sur soi-même", async () => {
  const { check, done } = checks();
  const world = buildDemoWorld();
  const { game, play } = newGame(world);
  let t = (await game.start()).text;
  check(t.includes("pendule") && t.includes("caisse") && t.includes("table"), "au départ, un tour sur soi : la pendule (mur ouest) est vue aussi", t);
  const report = game.perceive(true);
  const pendule = report.visible.find((x) => x.id === "pendule");
  check(pendule?.direction.includes("gauche") === true, `la pendule est « à gauche » (regard vers le nord) : ${pendule?.direction}`);
  check(report.facing === "le nord", "le regard reste celui de départ", report.facing);
  check(Math.abs(world.player.yaw) < 1e-4, "le joueur n'a pas tourné pour de bon");
  t = await play("tourne à gauche");
  check(!t.includes("pendule"), "en se tournant vers elle ensuite : déjà vue, pas redécrite", t);
  world.player.yaw = Math.PI;
  t = await play("regarder");
  check(t.includes("Derrière toi, à 5,2 m, une porte"), "« regarder » dos à la porte : elle est « derrière toi »", t);
  done();
});

test("La lampe : vide sur l'établi, à remplir et allumer", async () => {
  const { check, done } = checks();
  const world = buildDemoWorld();
  const { game, play } = newGame(world);
  let t = (await game.start()).text;
  const lampe = world.get("lampe");
  check(t.includes("lampe") && !lampe.lit && lampe.fuel === 0, "au départ, la lampe est sur l'établi, éteinte et vide", t);
  t = await play("allume la lampe");
  check(!lampe.lit && t.includes("réservoir"), "vide : on ne peut pas l'allumer", t);
  t = await play("remplis la lampe avec la burette");
  check((lampe.fuel ?? 0) > 0, "on la remplit avec la burette", t);
  await play("prends les allumettes");
  t = await play("allume la lampe");
  check(lampe.lit, "puis on l'allume", t);
  t = await play("prends la lampe");
  check(world.isCarriedByPlayer(lampe) && lampe.lit, "et on l'emporte, allumée", t);
  done();
});

test("La Maison Verrier : partie complète, aube, reprise", async () => {
  const { check, done } = checks();
  let world = buildVerrierHouse();
  let { game, play } = newGame(world);
  let t = (await game.start()).text;
  check(t.includes("Sortir de l'atelier") && t.includes("lampe"), "début : l'atelier, la lampe sur l'établi", t);
  let log = "";
  const step = async (cmd: string) => {
    const o = await play(cmd);
    log += "\n> " + cmd + "\n" + o;
    return o;
  };

  for (const cmd of ["remplis la lampe avec la burette", "prends les allumettes", "allume la lampe", "prends la lampe",
    "ouvre la boîte", "prends la clé", "va dans le couloir"]) await step(cmd);
  check(world.currentRoom?.id === "couloir" && world.get("lampe").lit && world.isCarriedByPlayer(world.get("lampe")),
    "dans le couloir, lampe allumée en main", log);
  check(world.quests.get("fuir")?.status === "Active", "nouvelle quête : fuir avant l'aube");
  await step("pousse la planche vers le nord");
  await step("pousse la planche vers le nord");
  await step("avance");
  await step("avance");
  check(world.player.position.z < -6.8, "le gouffre franchi sur la planche", log);

  await step("va dans la cuisine");
  t = await step("lis le bocal");
  check(t.includes("I — 2"), "cuisine : le bocal porte « I — 2 »", t);
  await step("ouvre le placard");
  await step("prends la bouteille");
  await step("prends le paquet");
  check(world.isCarriedByPlayer(world.get("bouteille")) && world.isCarriedByPlayer(world.get("paquet_allumettes")), "huile et allumettes de la cuisine", log);

  t = await step("va dans la bibliothèque");
  check(world.currentRoom?.id === "bibliotheque", "« va dans la bibliothèque » depuis la cuisine : par le couloir, deux portes", t);
  await step("allume la bougie");
  await step("regarder");
  t = await step("lis le journal");
  check(t.includes("quatre heures dix"), "le journal de Verrier : l'heure de sa venue", t);
  await step("prends le livre");
  t = await step("lis le livre");
  check(t.includes("II — 7"), "le livre rouge cache « II — 7 »", t);

  await step("va dans le salon");
  t = await step("règle l'horloge sur quatre heures dix");
  check(world.get("gaine").isOpen && t.includes("tinte"), "l'horloge réglée : la gaine s'ouvre, une clé tombe", t);
  await step("regarder");
  await step("prends la clé de fer");
  check(world.isCarriedByPlayer(world.get("cle_cave")), "on ramasse la clé de la cave", log);

  t = await step("va dans la cave");
  check(world.currentRoom?.id === "cave" && !world.get("porte_cave").isLocked, "la cave : déverrouillée en passant", t);
  await step("regarder");
  t = await step("lis le tonneau");
  check(t.includes("III — 5"), "le tonneau gravé : « III — 5 »", t);
  const before = world.get("lampe").fuel ?? 0;
  await step("remplis la lampe avec le bidon");
  check((world.get("lampe").fuel ?? 0) > before, "le bidon de la cave remplit la lampe", log);

  const json = game.save();
  t = await step("va dans l'entrée");
  check(world.currentRoom?.id === "entree", "« va dans l'entrée » depuis la cave : par le salon", t);
  const output = await game.play("compose 275 sur le cadenas");
  check(output.ending === "victoire" && output.text.includes("Tu es dehors"), "2-7-5 : la grande porte s'ouvre, on est dehors", output.text);
  check((await game.play("regarder")).ending === "victoire", "partie finie : plus rien ne bouge");
  check(world.clock.seconds < verrierDawn, `tout cela bien avant l'aube (${world.clock.label})`);

  const world2 = buildVerrierHouse();
  const { game: game2 } = newGame(world2);
  check(game2.load(json) && world2.ending == null && world2.isCarriedByPlayer(world2.get("cle_cave")), "sauvegarde à la cave : pas de fin, clé en poche");

  world = buildVerrierHouse();
  ({ game, play } = newGame(world));
  await game.start();
  let last: TurnOutput | null = null;
  let warned = false;
  for (let i = 0; i < 80 && last?.ending == null; i++) {
    const o = await game.tick(60);
    if (o) {
      warned ||= o.text.includes("L'aube approche");
      last = o;
    }
  }
  check(warned, "un quart d'heure avant : « L'aube approche »");
  check(last?.ending === "aube" && last.text.includes("aube"), "à l'aube, encore dedans : la partie est perdue", last?.text);
  const dawnSave = game.save();
  const world3 = buildVerrierHouse();
  newGame(world3).game.load(dawnSave);
  check(world3.ending === "aube", "une partie perdue à l'aube le reste après reprise");
  done();
});

test("Partie complète (simulation + déclencheurs)", async () => {
  const { check, done } = checks();
  const world = buildDemoWorld();
  const { game, play } = newGame(world);
  await game.start();

  let t = await play("ouvrir la porte");
  check(t.includes("fermée à clé"), "la porte résiste sans la clé", t);
  check(world.get("porte").isLocked, "la porte reste verrouillée");
  t = await play("prendre la clé");
  check(world.get("cle").placement === "in", "on ne peut pas prendre la clé invisible", t);
  t = await play("ouvre la boîte");
  check(world.get("boite").isOpen, "la boîte s'ouvre", t);
  check(t.includes("clé en laiton"), "on voit la clé dans la boîte", t);
  check(t.includes("brille"), "le déclencheur « boîte ouverte » se déclenche", t);
  t = await play("prends la clé");
  check(world.get("cle").placement === "carried", "on prend la clé", t);
  check(t.includes("porte nord"), "déclencheur « clé prise »", t);

  t = await play("remplis la lampe avec la burette");
  check((world.get("lampe").fuel ?? 0) > 0, "on remplit la lampe avec la burette", t);
  await play("prends les allumettes");
  await play("allume la lampe");
  t = await play("prends la lampe");
  check(world.isCarriedByPlayer(world.get("lampe")) && world.get("lampe").lit, "lampe allumée en main", t);
  t = await play("pousse la caisse");
  check(t.includes("pousses") || t.includes("bute"), "pousser la caisse donne un résultat physique", t);
  t = await play("ouvre la porte");
  check(!world.get("porte").isLocked && world.get("porte").isOpen, "la porte se déverrouille et s'ouvre", t);
  check(t.includes("claquement"), "déclencheur « porte déverrouillée »", t);
  t = await play("passer la porte");
  check(world.currentRoom?.id === "couloir", "on entre dans le couloir", t);
  check(world.quests.get("sortir")?.status === "Completed", "la quête est accomplie", t);
  check(t.includes("Quête accomplie"), "le joueur est prévenu", t);
  check(t.includes("planche"), "à la lumière de la lampe, on voit la planche", t);
  await play("pousse la planche vers le nord");
  t = await play("pousse la planche vers le nord");
  check(t.includes("enjambe"), "la planche enjambe le gouffre", t);
  await play("avance");
  t = await play("avance");
  check(world.player.position.z < world.get("gouffre").min.z, "on traverse le gouffre sur la planche, lampe en main", t);
  await play("demi-tour");
  t = await play("passer la porte");
  check(world.currentRoom?.id === "atelier", "on revient dans l'atelier", t);
  t = await play("pose la lampe sur la table");
  check(world.get("lampe").placement === "on" && world.get("lampe").parentId === "table", "poser la lampe sur la table", t);
  t = await play("mets la clé dans la boîte");
  check(world.get("cle").parentId === "boite", "ranger la clé dans la boîte", t);
  t = await play("inventaire");
  check(t.includes("allumettes") && !t.includes("lampe") && !t.includes("clé"), "il ne reste que les allumettes", t);
  done();
});

test("Format JSON du monde : aller-retour identique", async () => {
  const { check, done } = checks();
  const { worldToJson, worldFromJson } = await import("../src/core/world/worldJson");
  for (const build of [buildDemoWorld, buildVerrierHouse]) {
    const original = build();
    const json = worldToJson(original);
    const copy = worldFromJson(json);
    check(worldToJson(copy) === json, `${build.name} : relu puis réécrit, le JSON est identique`);
    // La même partie se joue de la même façon sur le monde relu.
    const cmds = ["regarder", "remplis la lampe avec la burette", "prends les allumettes", "allume la lampe", "ouvre la boîte",
      "prends la clé", "va dans le couloir", "pousse la planche vers le nord", "pousse la planche vers le nord", "avance", "avance", "attends 30 secondes"];
    const run = async (w: ReturnType<typeof build>) => {
      const g = new Game(w, new (await import("../src/core/perception/eye")).AabbRaycaster(w),
        new (await import("../src/core/language/llmParser")).HybridParser(null), new (await import("../src/core/language/narrator")).TemplateNarrator());
      let out = (await g.start()).text;
      for (const c of cmds) out += "\n> " + c + "\n" + (await g.play(c)).text;
      return out;
    };
    const a = await run(build()), b = await run(worldFromJson(json));
    check(a === b, `${build.name} : même partie sur le monde relu`, a === b ? null : b.slice(0, 600));
  }
  done();
});
