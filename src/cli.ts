/**
 * npm run cli                         → partie interactive (LLM si ANTHROPIC_API_KEY ou GROQ_API_KEY est défini)
 * npm run cli -- --play "cmd1;cmd2"   → joue une suite de commandes et affiche tout
 * npm run cli -- --demo               → le petit niveau de démonstration (sinon : la Maison Verrier)
 * npm run cli -- --world fichier.json → un monde au format JSON (celui de l'éditeur)
 */
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Game, type TurnOutput } from "./core/game";
import { LlmConfig } from "./core/language/llm";
import { AabbRaycaster } from "./core/perception/eye";
import { worldFromJson } from "./core/world/worldJson";
import { buildDemoWorld } from "./core/worlds/demoWorld";
import { buildVerrierHouse } from "./core/worlds/verrierHouse";

const args = process.argv.slice(2);
const worldIndex = args.indexOf("--world");
const world = worldIndex >= 0 ? worldFromJson(readFileSync(args[worldIndex + 1], "utf8"))
  : args.includes("--demo") ? buildDemoWorld() : buildVerrierHouse();
const config = LlmConfig.from(null, process.env);
const game = Game.create(world, new AabbRaycaster(world), config, (m) => console.error(m));
game.debug = args.includes("--debug");

function print(output: TurnOutput): void {
  if (output.factsJson) console.log("\x1b[90m" + output.factsJson + "\x1b[0m");
  console.log(output.text);
}

console.log("TellMe — " + config.describe());
console.log("Tape « aide » pour la liste des commandes.\n");
print(await game.start());

const playIndex = args.indexOf("--play");
if (playIndex >= 0 && playIndex + 1 < args.length) {
  for (const cmd of args[playIndex + 1].split(";").map((c) => c.trim()).filter((c) => c)) {
    console.log(`\n> ${cmd}`);
    const output = await game.play(cmd);
    print(output);
    if (output.quit) break;
  }
} else {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  for (;;) {
    let line: string;
    try { line = await rl.question("\n> "); } catch { break; }
    if (!line.trim()) continue;
    const output = await game.play(line);
    print(output);
    if (output.quit) break;
  }
  rl.close();
}
