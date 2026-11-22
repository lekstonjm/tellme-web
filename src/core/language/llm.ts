/**
 * Réglages et clients LLM. Dans le navigateur, la clé vient des réglages du jeu (stockage local de l'appareil) ;
 * en ligne de commande, des variables d'environnement. Jamais du dépôt ni du code publié.
 */

export type LlmProvider = "None" | "Anthropic" | "Ollama" | "Groq";

export interface LlmClient {
  complete(system: string, user: string, maxTokens?: number, json?: boolean, signal?: AbortSignal): Promise<string>;
}

export class LlmConfig {
  static readonly defaultAnthropicModel = "claude-haiku-5-5";
  static readonly defaultOllamaModel = "mistral-nemo";
  static readonly defaultOllamaHost = "http://localhost:11434";
  static readonly defaultGroqModel = "openai/gpt-oss-120b";
  static readonly groqBaseUrl = "https://api.groq.com/openai/v1";
  static readonly savedSettingsLabel = "les réglages du jeu";

  provider: LlmProvider = "None";
  apiKey: string | null = null;
  model = LlmConfig.defaultAnthropicModel;
  ollamaHost = LlmConfig.defaultOllamaHost;
  groqUrl = LlmConfig.groqBaseUrl;
  /** D'où vient la configuration (pour le diagnostic affiché au joueur). */
  source = "";

  constructor(init: Partial<LlmConfig> = {}) { Object.assign(this, init); }

  get enabled(): boolean { return this.provider !== "None"; }

  describe(): string {
    switch (this.provider) {
      case "Anthropic": return `Narration par ${this.model} via l'API Anthropic (clé lue depuis ${this.source}).`;
      case "Ollama": return `Narration locale par ${this.model} via Ollama (${this.ollamaHost}).`;
      case "Groq": return `Narration par ${this.model} via Groq (clé lue depuis ${this.source}).`;
      default: return `Narration par gabarits : ${this.source}`;
    }
  }

  /**
   * Mêmes clés que la version C# : TELLME_LLM, ANTHROPIC_API_KEY, GROQ_API_KEY, TELLME_MODEL, OLLAMA_HOST, GROQ_BASE_URL.
   * `env` (variables d'environnement) est prioritaire sur `saved` (réglages du jeu).
   */
  static from(saved: Record<string, string> | null, env: Record<string, string | undefined> = {}): LlmConfig {
    const savedValue = (name: string) => (saved && saved[name] ? saved[name] : null);
    const get = (name: string) => (env[name] ? env[name]! : savedValue(name));
    const blank = (s: string | null | undefined) => !s || !s.trim();
    const model = get("TELLME_MODEL");
    const key = get("ANTHROPIC_API_KEY");
    const groqKey = get("GROQ_API_KEY");
    let choice = (get("TELLME_LLM") ?? "").trim().toLowerCase();
    if (choice === "" && blank(key) && !blank(groqKey)) choice = "groq";
    const keySource = (variable: string) =>
      env[variable] ? `la variable d'environnement ${variable}` : savedValue(variable) ? LlmConfig.savedSettingsLabel : "?";

    switch (choice) {
      case "off": case "none": case "non":
        return new LlmConfig({ provider: "None", source: "désactivée par TELLME_LLM=off." });
      case "ollama": case "local":
        return new LlmConfig({
          provider: "Ollama",
          model: blank(model) ? LlmConfig.defaultOllamaModel : model!,
          ollamaHost: normalizeHost(get("OLLAMA_HOST")),
          source: "TELLME_LLM=ollama",
        });
      case "groq":
        if (blank(groqKey))
          return new LlmConfig({ provider: "None", source: "TELLME_LLM=groq mais GROQ_API_KEY est vide (clé à créer sur console.groq.com)." });
        return new LlmConfig({
          provider: "Groq",
          apiKey: groqKey,
          groqUrl: blank(get("GROQ_BASE_URL")) ? LlmConfig.groqBaseUrl : get("GROQ_BASE_URL")!.trim(),
          model: blank(model) ? LlmConfig.defaultGroqModel : model!,
          source: keySource("GROQ_API_KEY"),
        });
      case "": case "anthropic": case "claude":
        if (!blank(key))
          return new LlmConfig({
            provider: "Anthropic",
            apiKey: key,
            model: blank(model) ? LlmConfig.defaultAnthropicModel : model!,
            source: keySource("ANTHROPIC_API_KEY"),
          });
        return new LlmConfig({
          provider: "None",
          source: (saved ? "aucune clé configurée dans les réglages du jeu." : "aucune clé (variable ANTHROPIC_API_KEY absente).")
            + " Alternatives : TELLME_LLM=groq (GROQ_API_KEY) ou TELLME_LLM=ollama (local).",
        });
      default:
        return new LlmConfig({ provider: "None", source: `valeur inconnue TELLME_LLM=${choice} (attendu : anthropic, groq, ollama ou off).` });
    }
  }

  /** Lit des lignes « CLE=valeur » (commentaires « # » et lignes vides ignorés). */
  static parseEnv(lines: Iterable<string>): Record<string, string> {
    const values: Record<string, string> = {};
    for (const raw of lines) {
      const line = raw.trim();
      if (line.length === 0 || line.startsWith("#")) continue;
      const eq = line.indexOf("=");
      if (eq > 0) values[line.substring(0, eq).trim()] = line.substring(eq + 1).trim().replace(/^"+|"+$/g, "");
    }
    return values;
  }
}

function normalizeHost(host: string | null): string {
  if (!host || !host.trim()) return LlmConfig.defaultOllamaHost;
  host = host.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(host)) host = "http://" + host;
  return host.replace("://0.0.0.0", "://localhost");
}

export function errorMessage(json: string): string | null {
  try {
    const node = JSON.parse(json)?.error;
    if (typeof node === "string") return node;
    if (node && typeof node === "object" && typeof node.message === "string") return node.message;
    return null;
  } catch { return null; }
}

export function stripThinking(text: string): string { return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim(); }

/** fetch avec délai maximal. */
async function post(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number, signal?: AbortSignal)
  : Promise<{ status: number; text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("timeout")), timeoutMs);
  const onAbort = () => ctrl.abort(signal?.reason);
  signal?.addEventListener("abort", onAbort);
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    return { status: res.status, text: await res.text() };
  } catch (e) {
    if (ctrl.signal.aborted && !signal?.aborted) throw new TimeoutError();
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

class TimeoutError extends Error {}

export class AnthropicClient implements LlmClient {
  static readonly thinkingHeadroom = 4096;
  private effortSupported = true;
  constructor(private readonly config: LlmConfig) {}

  async complete(system: string, user: string, maxTokens = 600, _json = false, signal?: AbortSignal): Promise<string> {
    let { status, text } = await this.send(system, user, maxTokens, this.effortSupported, signal);
    if (status === 400 && this.effortSupported && /effort|output_config/i.test(text)) {
      this.effortSupported = false;
      ({ status, text } = await this.send(system, user, maxTokens, false, signal));
    }
    if (status < 200 || status >= 300) throw new Error(AnthropicClient.explain(status, text));
    const doc = JSON.parse(text);
    const blockTypes: string[] = [];
    let result = "";
    for (const block of doc?.content ?? []) {
      const type = block?.type ?? "?";
      blockTypes.push(type);
      if (type === "text") result += block.text ?? "";
    }
    result = result.trim();
    if (result.length === 0) {
      const stop = doc?.stop_reason ?? "?";
      const why = stop === "max_tokens"
        ? "le modèle a épuisé son budget de tokens (sans doute en réfléchissant) avant de répondre"
        : stop === "refusal" ? "le modèle a refusé de répondre" : "aucun texte dans la réponse";
      throw new Error(`réponse vide : ${why} (stop_reason=${stop}, blocs=[${blockTypes.join(", ")}]).`);
    }
    return result;
  }

  private send(system: string, user: string, maxTokens: number, lowEffort: boolean, signal?: AbortSignal) {
    const body: Record<string, unknown> = {
      model: this.config.model,
      max_tokens: maxTokens + AnthropicClient.thinkingHeadroom,
      system,
      messages: [{ role: "user", content: user }],
    };
    if (lowEffort) body.output_config = { effort: "low" };
    return post("https://api.anthropic.com/v1/messages", {
      "x-api-key": this.config.apiKey ?? "",
      "anthropic-version": "2023-06-01",
      // Appel direct depuis le navigateur : la clé est celle du joueur, stockée sur son appareil.
      "anthropic-dangerous-direct-browser-access": "true",
    }, body, 90_000, signal);
  }

  static explain(status: number, json: string): string {
    const detail = errorMessage(json) ?? json;
    const hint =
      status === 401 ? "clé API invalide. Il faut une clé de la console Anthropic (console.anthropic.com), pas un abonnement claude.ai."
      : status === 403 ? "accès refusé pour cette clé."
      : status === 404 ? "modèle inconnu. Vérifie TELLME_MODEL."
      : status === 429 ? "trop de requêtes ou quota atteint, réessaie plus tard."
      : status === 400 && /credit/i.test(detail) ? "crédit API insuffisant sur le compte de la console Anthropic (l'abonnement claude.ai ne compte pas). Essaie TELLME_LLM=ollama pour un modèle local gratuit."
      : status >= 500 ? "erreur temporaire du service."
      : "requête refusée.";
    return `API ${status} — ${hint} (${detail})`;
  }
}

export class OllamaClient implements LlmClient {
  constructor(private readonly config: LlmConfig) {}

  async complete(system: string, user: string, maxTokens = 600, json = false, signal?: AbortSignal): Promise<string> {
    const body: Record<string, unknown> = {
      model: this.config.model,
      stream: false,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      options: { num_predict: maxTokens, temperature: json ? 0.0 : 0.7 },
    };
    if (json) body.format = "json";
    let res: { status: number; text: string };
    try {
      res = await post(this.config.ollamaHost + "/api/chat", {}, body, 180_000, signal);
    } catch (e) {
      if (e instanceof TimeoutError) throw new Error(`Ollama n'a pas répondu à temps avec ${this.config.model}. Le modèle est peut-être trop gros pour ta machine.`);
      if (signal?.aborted) throw e;
      throw new Error(`Ollama ne répond pas sur ${this.config.ollamaHost}. Est-il lancé ? (application Ollama ouverte, ou « ollama serve »)`);
    }
    if (res.status < 200 || res.status >= 300) {
      const detail = errorMessage(res.text) ?? res.text;
      const hint = res.status === 404 || /not found/i.test(detail)
        ? `modèle « ${this.config.model} » absent. Télécharge-le avec : ollama pull ${this.config.model}`
        : "requête refusée.";
      throw new Error(`Ollama ${res.status} — ${hint} (${detail})`);
    }
    return stripThinking(JSON.parse(res.text)?.message?.content ?? "");
  }
}

export class OpenAiCompatibleClient implements LlmClient {
  private readonly baseUrl: string;
  constructor(private readonly name: string, baseUrl: string, private readonly apiKey: string, private readonly model: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
  }

  async complete(system: string, user: string, maxTokens = 600, json = false, signal?: AbortSignal): Promise<string> {
    const reasoningModel = /gpt-oss/i.test(this.model);
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      temperature: json ? 0.0 : 0.7,
      max_tokens: reasoningModel ? maxTokens + 1500 : maxTokens,
    };
    if (reasoningModel) {
      body.reasoning_effort = "low";
      body.include_reasoning = false;
    }
    let res: { status: number; text: string };
    try {
      res = await post(this.baseUrl + "/chat/completions", { Authorization: "Bearer " + this.apiKey }, body, 60_000, signal);
    } catch (e) {
      if (e instanceof TimeoutError) throw new Error(`${this.name} n'a pas répondu à temps.`);
      if (signal?.aborted) throw e;
      throw new Error(`${this.name} injoignable (${(e as Error).message}). Vérifie ta connexion.`);
    }
    if (res.status < 200 || res.status >= 300) throw new Error(this.explain(res.status, res.text));
    return stripThinking(JSON.parse(res.text)?.choices?.[0]?.message?.content ?? "");
  }

  private explain(status: number, json: string): string {
    const detail = errorMessage(json) ?? json;
    const hint =
      status === 401 ? "clé API invalide."
      : status === 403 ? "accès refusé pour cette clé."
      : status === 404 ? `modèle « ${this.model} » inconnu. Vérifie TELLME_MODEL.`
      : status === 429 ? "limite de débit atteinte (offre gratuite) : attends un peu ou change de modèle."
      : status === 400 && /decommission|deprecat/i.test(detail) ? `le modèle « ${this.model} » a été retiré. Choisis-en un autre avec TELLME_MODEL.`
      : status >= 500 ? "erreur temporaire du service."
      : "requête refusée.";
    return `${this.name} ${status} — ${hint} (${detail})`;
  }
}

export function createClient(config: LlmConfig): LlmClient {
  switch (config.provider) {
    case "Anthropic": return new AnthropicClient(config);
    case "Ollama": return new OllamaClient(config);
    case "Groq": return new OpenAiCompatibleClient("Groq", config.groqUrl, config.apiKey!, config.model);
    default: throw new Error("Aucun fournisseur LLM configuré.");
  }
}
