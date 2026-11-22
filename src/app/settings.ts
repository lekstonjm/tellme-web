/**
 * Réglages du joueur, gardés dans le stockage local du navigateur (sur l'appareil seulement).
 * La clé API ne quitte l'appareil que pour être envoyée au fournisseur choisi.
 */
import { LlmConfig } from "../core/language/llm";

export interface Settings {
  /** off | anthropic | groq | ollama */
  provider: "off" | "anthropic" | "groq" | "ollama";
  anthropicKey: string;
  groqKey: string;
  model: string;
  ollamaHost: string;
  /** Lecture à voix haute. */
  voice: boolean;
  voiceName: string;
  /** Débit de base de la voix (1 = normal). */
  voiceRate: number;
  /** Effets du texte : 0 aucun, 1 discrets, 2 complets. */
  effects: 0 | 1 | 2;
  /** Monde joué : verrier | demo | custom (le monde de l'éditeur). */
  world: "verrier" | "demo" | "custom";
  /** Mode debug : faits envoyés au narrateur, vue 3D. */
  debug: boolean;
}

const KEY = "tellme.settings";

export const defaults: Settings = {
  provider: "off", anthropicKey: "", groqKey: "", model: "", ollamaHost: "",
  voice: false, voiceName: "", voiceRate: 1, effects: 2, world: "verrier", debug: false,
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...defaults, ...JSON.parse(raw) } : { ...defaults };
  } catch {
    return { ...defaults };
  }
}

export function saveSettings(s: Settings): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* stockage indisponible (navigation privée) */ }
}

/** Les réglages, sous la forme attendue par le moteur (mêmes clés que la version Godot). */
export function llmConfig(s: Settings): LlmConfig {
  const saved: Record<string, string> = {
    TELLME_LLM: s.provider,
    ANTHROPIC_API_KEY: s.anthropicKey.trim(),
    GROQ_API_KEY: s.groqKey.trim(),
    TELLME_MODEL: s.model.trim(),
    OLLAMA_HOST: s.ollamaHost.trim(),
  };
  return LlmConfig.from(saved);
}

/** Commandes tapées qui ouvrent la page des paramètres. */
export function isSettingsCommand(command: string): boolean {
  return ["paramètres", "parametres", "paramètre", "parametre", "réglages", "reglages", "options", "settings"]
    .includes(command.trim().replace(/[.!]+$/, "").toLowerCase());
}
