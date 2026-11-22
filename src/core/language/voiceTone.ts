import { normalize } from "../world/text";
import type { NarrationInput } from "./narrator";

/** Un ton de lecture et son rendu sur une voix de synthèse simple : hauteur, débit, volume (1 = normal). */
export interface Tone { readonly name: string; readonly pitch: number; readonly rate: number; readonly volume: number }

const tone = (name: string, pitch: number, rate: number, volume: number): Tone => ({ name, pitch, rate, volume });

/**
 * Le ton de lecture d'une narration : le narrateur LLM le donne sur une dernière ligne « VOIX: ton » ;
 * sans IA, il est déduit des faits du tour.
 */
export const VoiceTone = {
  all: [
    tone("neutre", 1.0, 1.0, 1.0),
    tone("calme", 0.97, 0.92, 0.95),
    tone("mystérieux", 0.9, 0.86, 0.9),
    tone("tendu", 1.0, 1.08, 1.0),
    tone("inquiet", 1.06, 1.04, 0.95),
    tone("joyeux", 1.1, 1.08, 1.0),
    tone("solennel", 0.88, 0.84, 1.0),
    tone("urgent", 1.05, 1.2, 1.0),
    tone("murmuré", 0.95, 0.85, 0.7),
  ] as readonly Tone[],

  get neutral(): Tone { return this.all[0]; },

  /** Liste pour la consigne du narrateur : « neutre, calme, mystérieux… ». */
  get names(): string { return this.all.map((t) => t.name).join(", "); },

  /** Retrouve un ton, avec ou sans accents, au masculin ou au féminin (« mystérieuse », « murmure »). */
  find(name: string | null | undefined): Tone | null {
    if (!name || !name.trim()) return null;
    const n = normalize(name);
    return this.all.find((t) => normalize(t.name) === n)
      ?? this.all.find((t) => n.length >= 4 && normalize(t.name).startsWith(n.substring(0, Math.min(n.length, 6))))
      ?? null;
  },

  /** Sépare la narration de la ligne « VOIX: ton » (où qu'elle soit), et la retire du texte. */
  split(text: string): { text: string; tone: Tone | null } {
    const m = /^[ \t]*[*_[(]*[ \t]*voix[ \t]*[:：][ \t]*([^\])*\n]+?)[ \t]*[*_\])]*[ \t]*$/im.exec(text);
    if (!m) return { text: text.trim(), tone: null };
    const clean = (text.substring(0, m.index) + text.substring(m.index + m[0].length)).trim();
    return { text: clean, tone: this.find(m[1].split(/[,; ]/)[0]) };
  },

  /** Sans IA : un ton plausible d'après les faits du tour. */
  guess(input: NarrationInput): Tone {
    if (input.storyEvents.some((e) => e.toLowerCase().includes("accomplie"))) return this.find("joyeux")!;
    if (input.storyEvents.length > 0) return this.find("mystérieux")!;
    if (!input.success) return this.neutral;
    return input.mode === "Full" ? this.find("calme")! : this.neutral;
  },

  /** Texte prêt à lire : sans crochets ni marques de mise en forme. */
  forSpeech(text: string): string {
    let s = text.replace(/\[([^\]]*)\]\s*/g, (_m, inner: string) => inner.replace(/[. ]+$/, "") + ". ");
    s = s.replace(/[*_#`>]+/g, "");
    s = s.replace(/\s*\n+\s*/g, " ");
    return s.replace(/\s{2,}/g, " ").trim();
  },
};
