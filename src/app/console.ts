/**
 * Le texte du jeu : narration habillée selon le ton, apparition progressive, écriture manuscrite des textes lus,
 * récits spontanés horodatés. Équivalent de TextConsole + TextAtmosphere (Godot).
 */
import type { Tone } from "../core/language/voiceTone";

export type Effects = 0 | 1 | 2;

/** Vitesse d'apparition (caractères par seconde) selon le ton. */
export function revealSpeed(tone: Tone | null | undefined, effects: Effects): number {
  if (effects === 0) return Infinity;
  const name = tone?.name;
  const speed = name === "urgent" ? 160 : name === "tendu" || name === "inquiet" ? 85 : name === "murmuré" ? 32
    : name === "mystérieux" || name === "solennel" ? 45 : 60;
  return effects >= 2 ? speed : speed * 2.5;
}

/** « Frrt… frrt… », « Dong… dong… dong… » en tête d'un récit : l'onomatopée. */
const onomatopoeia = /^(\p{L}+…(?:\s+\p{L}+…)*)(\s*)/u;

interface Reveal { chars: HTMLElement[]; index: number; speed: number; carry: number; done: () => void }

export class StoryConsole {
  effects: Effects = 2;
  private readonly queue: Reveal[] = [];
  private current: Reveal | null = null;
  private last = 0;
  private raf = 0;

  constructor(private readonly root: HTMLElement, private readonly scroller: HTMLElement) {
    root.addEventListener("click", () => this.skip());
  }

  /** Termine d'un coup l'apparition en cours (et celles en attente). */
  skip(): void {
    for (const r of [this.current, ...this.queue]) {
      if (!r) continue;
      for (const c of r.chars) c.classList.remove("hidden");
      r.done();
    }
    this.current = null;
    this.queue.length = 0;
    this.scrollToEnd();
  }

  get revealing(): boolean { return this.current != null || this.queue.length > 0; }

  command(text: string): void {
    const p = this.block("command");
    p.textContent = "› " + text;
    this.scrollToEnd();
  }

  system(text: string): void {
    const p = this.block("system");
    p.textContent = text;
    this.scrollToEnd();
  }

  debug(text: string): void {
    const pre = document.createElement("pre");
    pre.className = "entry debug";
    pre.textContent = text;
    this.root.append(pre);
    this.scrollToEnd();
  }

  /** Une narration, habillée selon son ton. */
  narration(text: string, tone: Tone | null | undefined): Promise<void> {
    const p = this.block("narration");
    const name = this.effects > 0 ? tone?.name : undefined;
    if (name) p.dataset.tone = name;
    if (name === "urgent" && this.effects >= 2) p.classList.add("shake");
    for (const [i, line] of text.split("\n").entries()) {
      if (i > 0) p.append(document.createElement("br"));
      this.appendChars(p, line);
    }
    return this.reveal(p, revealSpeed(tone, this.effects));
  }

  /** Un récit spontané (le monde a bougé tout seul) : horodaté, l'onomatopée ondule. */
  event(text: string, tone: Tone | null | undefined, clock: string): Promise<void> {
    const p = this.block("event");
    if (this.effects > 0 && tone) p.dataset.tone = tone.name;
    const time = document.createElement("span");
    time.className = "clock";
    time.textContent = clock;
    p.append(time);
    const m = onomatopoeia.exec(text);
    if (m && this.effects > 0) {
      const sound = document.createElement("b");
      sound.className = this.effects >= 2 ? "sound wave" : "sound";
      this.appendChars(sound, m[1], true);
      p.append(sound);
      this.appendChars(p, m[2] + text.substring(m[0].length));
    } else {
      this.appendChars(p, text);
    }
    return this.reveal(p, revealSpeed(tone, this.effects));
  }

  /** Un texte lu (carnet, note) : l'écriture de Verrier, encre sombre sur papier jauni. */
  handwriting(text: string): Promise<void> {
    const p = this.block("hand");
    this.appendChars(p, text);
    return this.reveal(p, this.effects === 0 ? Infinity : 40);
  }

  clear(): void {
    this.skip();
    this.root.replaceChildren();
  }

  private block(cls: string): HTMLElement {
    const p = document.createElement("p");
    p.className = "entry " + cls;
    this.root.append(p);
    return p;
  }

  private appendChars(parent: HTMLElement, text: string, wave = false): void {
    let i = 0;
    for (const ch of text) {
      const s = document.createElement("span");
      s.textContent = ch;
      s.className = /\s/.test(ch) ? "c sp hidden" : "c hidden";
      if (wave) s.style.setProperty("--i", String(i++));
      parent.append(s);
    }
  }

  private reveal(block: HTMLElement, speed: number): Promise<void> {
    const chars = [...block.querySelectorAll<HTMLElement>(".c.hidden")];
    if (!Number.isFinite(speed) || chars.length === 0) {
      for (const c of chars) c.classList.remove("hidden");
      this.scrollToEnd();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.queue.push({ chars, index: 0, speed, carry: 0, done: resolve });
      if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame((t) => this.frame(t)); }
    });
  }

  private frame(now: number): void {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (!this.current) this.current = this.queue.shift() ?? null;
    const r = this.current;
    if (r) {
      r.carry += dt * r.speed;
      while (r.carry >= 1 && r.index < r.chars.length) {
        r.chars[r.index++].classList.remove("hidden");
        r.carry -= 1;
      }
      if (r.index >= r.chars.length) {
        r.done();
        this.current = null;
      }
      this.scrollToEnd();
    }
    this.raf = this.current || this.queue.length ? requestAnimationFrame((t) => this.frame(t)) : 0;
  }

  private scrollToEnd(): void { this.scroller.scrollTop = this.scroller.scrollHeight; }
}
