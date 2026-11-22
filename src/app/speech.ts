/** La voix (synthèse du navigateur) et le micro (reconnaissance vocale), en français. */
import { type Tone, VoiceTone } from "../core/language/voiceTone";

export class Voice {
  enabled = false;
  rate = 1;
  voiceName = "";

  get available(): boolean { return typeof speechSynthesis !== "undefined"; }

  voices(): SpeechSynthesisVoice[] {
    if (!this.available) return [];
    return speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith("fr"));
  }

  /** Lit un texte avec un ton. `interrupt` : coupe ce qui est en cours (une urgence). */
  say(text: string, tone: Tone | null | undefined, interrupt = false): void {
    if (!this.enabled || !this.available) return;
    const clean = VoiceTone.forSpeech(text);
    if (!clean) return;
    if (interrupt) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    u.lang = "fr-FR";
    const voice = this.voices().find((v) => v.name === this.voiceName) ?? this.voices()[0];
    if (voice) u.voice = voice;
    const t = tone ?? VoiceTone.neutral;
    u.pitch = Math.min(2, Math.max(0, t.pitch));
    u.rate = Math.min(3, Math.max(0.3, t.rate * this.rate));
    u.volume = Math.min(1, Math.max(0, t.volume));
    speechSynthesis.speak(u);
  }

  stop(): void { if (this.available) speechSynthesis.cancel(); }
}

type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void;
};

export class Microphone {
  private rec: Recognition | null = null;
  listening = false;

  static get supported(): boolean {
    const w = globalThis as unknown as Record<string, unknown>;
    return typeof w.SpeechRecognition === "function" || typeof w.webkitSpeechRecognition === "function";
  }

  /** Écoute une phrase ; `onText` reçoit le texte reconnu (partiel puis final). */
  listen(onText: (text: string, final: boolean) => void, onEnd: (error?: string) => void): void {
    const w = globalThis as unknown as Record<string, new () => Recognition>;
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return onEnd("reconnaissance vocale indisponible dans ce navigateur");
    const rec = new Ctor();
    rec.lang = "fr-FR";
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    let error: string | undefined;
    rec.onresult = (e) => {
      const r = e.results[e.results.length - 1];
      onText(r[0].transcript, r.isFinal);
    };
    rec.onerror = (e) => { error = e.error === "not-allowed" ? "micro refusé (autorise-le dans le navigateur)" : e.error; };
    rec.onend = () => { this.listening = false; this.rec = null; onEnd(error); };
    this.rec = rec;
    this.listening = true;
    rec.start();
  }

  stop(): void { this.rec?.stop(); }
}
