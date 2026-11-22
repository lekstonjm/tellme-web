import { expect } from "vitest";
import type { GameAction } from "../src/core/actions/action";
import { Game } from "../src/core/game";
import { HybridParser } from "../src/core/language/llmParser";
import { type NarrationInput, type Narrator, TemplateNarrator } from "../src/core/language/narrator";
import { AabbRaycaster } from "../src/core/perception/eye";
import type { Simulation, WorldNotice } from "../src/core/simulation/simulation";
import type { WorldState } from "../src/core/world/worldState";

/**
 * Les tests reprennent ceux de la version C# : beaucoup de petites vérifications nommées par scénario.
 * Elles sont toutes faites, puis le test échoue avec la liste de celles qui ont raté.
 */
export function checks() {
  const failures: string[] = [];
  let count = 0;
  const check = (condition: boolean, name: string, detail?: string | null) => {
    count++;
    if (!condition) failures.push(name + (detail != null ? " — " + detail : ""));
  };
  const done = () => {
    expect(failures, `${failures.length} vérification(s) ratée(s) sur ${count}`).toEqual([]);
  };
  return { check, done };
}

export function newGame(world: WorldState, narrator: Narrator = new TemplateNarrator()) {
  const game = new Game(world, new AabbRaycaster(world), new HybridParser(null), narrator);
  const play = async (cmd: string) => (await game.play(cmd)).text;
  return { game, play };
}

/** Garde la dernière entrée du narrateur pour vérifier ce qu'on lui demande de décrire. */
export class RecordingNarrator implements Narrator {
  private readonly inner = new TemplateNarrator();
  last: NarrationInput | null = null;
  narrate(input: NarrationInput): Promise<string> {
    this.last = input;
    return this.inner.narrate(input);
  }
}

/** Simulation de test : émet un avis à un instant donné. */
export class OneShot implements Simulation {
  private done = false;
  constructor(private readonly at: number, private readonly notice: WorldNotice) {}
  tick(world: WorldState, _dt: number, notices: WorldNotice[]): void {
    if (this.done || world.clock.seconds < this.at) return;
    this.done = true;
    notices.push(this.notice);
  }
}

/** Égalité d'actions comme celle des records C# (champs absents = valeurs par défaut). */
export function sameAction(a: GameAction, b: Partial<GameAction> & Pick<GameAction, "verb">): boolean {
  return a.verb === b.verb && (a.target ?? null) === (b.target ?? null) && (a.secondary ?? null) === (b.secondary ?? null)
    && (a.direction ?? null) === (b.direction ?? null) && !!a.backward === !!b.backward && (a.amount ?? null) === (b.amount ?? null)
    && (a.value ?? null) === (b.value ?? null) && (a.parserMessage ?? null) === (b.parserMessage ?? null);
}

export const fmt = (x: number | null | undefined, decimals = 1) => (x == null ? "null" : x.toFixed(decimals));
