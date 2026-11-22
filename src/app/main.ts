/** La PWA : le jeu dans le navigateur. Équivalent de Main.cs (Godot). */
import { Game, type TurnOutput } from "../core/game";
import { Vec3 } from "../core/math";
import { AabbRaycaster } from "../core/perception/eye";
import { Lighting } from "../core/perception/lighting";
import { NoticePriority } from "../core/simulation/simulation";
import { Traits } from "../core/world/entity";
import { horizontalDistance } from "../core/world/geometry";
import { worldFromJson } from "../core/world/worldJson";
import type { WorldState } from "../core/world/worldState";
import { buildDemoWorld } from "../core/worlds/demoWorld";
import { buildVerrierHouse } from "../core/worlds/verrierHouse";
import { type Effects, StoryConsole } from "./console";
import { type Settings, isSettingsCommand, llmConfig, loadSettings, saveSettings } from "./settings";
import { Microphone, Voice } from "./speech";
import { customWorldKey, getItem, removeItem, saveKey, setItem } from "./storage";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const ui = {
  story: $("story"), scroller: $("scroller"), clock: $("clock"), title: $("title"),
  form: $<HTMLFormElement>("prompt"), input: $<HTMLInputElement>("command"), send: $<HTMLButtonElement>("btn-send"),
  mic: $<HTMLButtonElement>("btn-mic"), voice: $<HTMLButtonElement>("btn-voice"), settings: $<HTMLButtonElement>("btn-settings"),
  debug: $<HTMLButtonElement>("btn-debug"), debugPanel: $("debug-panel"),
  dialog: $<HTMLDialogElement>("settings"), settingsForm: $<HTMLFormElement>("settings-form"),
  llmStatus: $("llm-status"), testLlm: $<HTMLButtonElement>("btn-test-llm"), newGame: $<HTMLButtonElement>("btn-new-game"),
  ending: $("ending"), endingTitle: $("ending-title"), endingText: $("ending-text"), restart: $<HTMLButtonElement>("btn-restart"),
  faint: $("faint"),
};

const params = new URLSearchParams(location.search);
/**
 * « Jouer ici » depuis l'éditeur (adresse #essai) : le monde de l'éditeur, le joueur à l'endroit choisi, sans sauvegarde.
 * L'endroit passe par le stockage local plutôt que par l'adresse (certains hébergeurs ne transmettent pas les paramètres).
 */
const playtest = location.hash === "#essai" || params.has("at");
function playtestStart(): string {
  try { return params.get("at") ?? localStorage.getItem("tellme.playtest") ?? ""; } catch { return params.get("at") ?? ""; }
}

let settings: Settings = loadSettings();
const voice = new Voice();
const mic = new Microphone();
const story = new StoryConsole(ui.story, ui.scroller);

/** La partie en cours (lue aussi par la vue de débogage). */
export const session = {
  game: null as Game | null,
  world: null as WorldState | null,
  worldId: "verrier",
  busy: false,
  paused: false,
  listeners: new Set<() => void>(),
  changed() { for (const l of this.listeners) l(); },
};
(globalThis as Record<string, unknown>).tellme = session;

// ---------------------------------------------------------------- Monde et partie

async function buildWorld(id: string): Promise<{ world: WorldState; id: string; note?: string }> {
  if (id === "demo") return { world: buildDemoWorld(), id };
  if (id === "custom") {
    const json = await getItem(customWorldKey);
    if (json) {
      try { return { world: worldFromJson(json), id }; } catch (e) {
        return { world: buildVerrierHouse(), id: "verrier", note: "Le monde de l'éditeur est illisible : " + (e as Error).message };
      }
    }
    return { world: buildVerrierHouse(), id: "verrier", note: "Aucun monde dans l'éditeur pour l'instant : voici la Maison Verrier." };
  }
  return { world: buildVerrierHouse(), id: "verrier" };
}

function worldTitle(id: string): string {
  return id === "demo" ? "L'atelier" : id === "custom" ? "Mon monde" : "La Maison Verrier";
}

async function startGame(fresh = false): Promise<void> {
  voice.stop();
  story.clear();
  hideEnding();
  const wanted = playtest ? "custom" : params.get("world") ?? settings.world;
  const built = await buildWorld(wanted);
  const world = built.world;
  const game = Game.create(world, new AabbRaycaster(world), llmConfig(settings), (m) => console.warn(m));
  game.debug = settings.debug;
  session.game = game;
  session.world = world;
  session.worldId = built.id;
  ui.title.textContent = worldTitle(built.id);
  if (built.note) story.system(built.note);

  if (playtest) {
    const [x, z, yaw] = playtestStart().split(",").map(Number);
    if (Number.isFinite(x) && Number.isFinite(z)) world.player.position = new Vec3(x, 0, z);
    if (Number.isFinite(yaw)) world.player.yaw = yaw;
    story.system("Essai depuis l'éditeur : la partie n'est pas sauvegardée.");
  } else if (fresh) {
    await removeItem(saveKey(built.id));
  } else {
    const saved = await getItem(saveKey(built.id));
    if (saved && !game.load(saved)) story.system("La sauvegarde était illisible : nouvelle partie.");
  }
  if (game.llmConfig && !game.llmConfig.enabled && settings.provider !== "off") story.system(game.llmConfig.describe());
  session.changed();
  await render(await game.start());
  await autosave();
  ui.input.focus({ preventScroll: true });
}

async function autosave(): Promise<void> {
  if (playtest || !session.game) return;
  try { await setItem(saveKey(session.worldId), session.game.save()); } catch (e) { console.warn("sauvegarde impossible", e); }
}

// ---------------------------------------------------------------- Rendu d'un tour

/**
 * Affiche un tour. L'apparition progressive du texte continue après le retour : le joueur peut déjà taper
 * la commande suivante (qui termine l'apparition d'un coup).
 */
async function render(out: TurnOutput): Promise<void> {
  if (out.factsJson && settings.debug) story.debug(out.factsJson);
  if (out.clock) ui.clock.textContent = out.clock;
  if (out.fainted) await faint();
  let shown: Promise<void>;
  if (out.unprompted) {
    const urgent = out.priority === NoticePriority.Urgent;
    voice.say(out.text, out.voice, urgent);
    shown = story.event(out.text, out.voice, out.clock ?? "");
  } else if (!out.voice) {
    story.system(out.text);
    shown = Promise.resolve();
  } else {
    let text = out.text;
    const read = out.readText;
    if (read) {
      const quoted = "\n« " + read + " »";
      if (text.endsWith(quoted)) text = text.substring(0, text.length - quoted.length);
    }
    voice.say(read ? text + "\n" + read : text, out.voice);
    shown = story.narration(text, out.voice);
    if (read) shown = story.handwriting(read);
  }
  session.changed();
  if (out.ending) {
    const ending = out.ending, text = out.text;
    void shown.then(() => showEnding(ending, text));
  }
}

async function faint(): Promise<void> {
  ui.faint.classList.add("on");
  await new Promise((r) => setTimeout(r, 1600));
  ui.faint.classList.remove("on");
}

function showEnding(ending: string, text: string): void {
  ui.ending.hidden = false;
  ui.ending.className = ending;
  ui.endingTitle.textContent = ending === "victoire" ? "Dehors" : ending === "aube" ? "L'aube" : "Fin";
  ui.endingText.textContent = ending === "victoire" ? "Tu as quitté la maison Verrier avant le jour."
    : ending === "aube" ? "Le jour s'est levé. La maison t'a gardé." : text;
}

function hideEnding(): void { ui.ending.hidden = true; }

// ---------------------------------------------------------------- Commandes

async function submit(command: string): Promise<void> {
  command = command.trim();
  if (!command || !session.game) return;
  ui.input.value = "";
  story.skip();
  if (isSettingsCommand(command)) return openSettings();
  if (["nouvelle partie", "recommencer", "recommence"].includes(command.toLowerCase())) return startGame(true);
  story.command(command);
  session.busy = true;
  ui.send.disabled = true;
  try {
    const out = await session.game.play(command);
    await render(out);
    await autosave();
  } catch (e) {
    story.system("Erreur : " + (e as Error).message);
    console.error(e);
  } finally {
    session.busy = false;
    ui.send.disabled = false;
  }
}

ui.form.addEventListener("submit", (e) => {
  e.preventDefault();
  void submit(ui.input.value);
});

// Historique des commandes (flèches haut / bas).
const history: string[] = [];
let historyIndex = -1;
ui.form.addEventListener("submit", () => { if (ui.input.value.trim()) history.unshift(ui.input.value.trim()); historyIndex = -1; }, { capture: true });
ui.input.addEventListener("keydown", (e) => {
  if (e.key === "ArrowUp" && history.length) {
    historyIndex = Math.min(history.length - 1, historyIndex + 1);
    ui.input.value = history[historyIndex];
    e.preventDefault();
  } else if (e.key === "ArrowDown") {
    historyIndex = Math.max(-1, historyIndex - 1);
    ui.input.value = historyIndex >= 0 ? history[historyIndex] : "";
    e.preventDefault();
  }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") story.skip(); });

// ---------------------------------------------------------------- Le temps qui passe

let lastTick = performance.now();
setInterval(async () => {
  const now = performance.now();
  const dt = Math.min(2, (now - lastTick) / 1000);
  lastTick = now;
  const game = session.game;
  if (!game || session.busy || session.paused || document.hidden || ui.dialog.open || !ui.ending.hidden) return;
  session.busy = true;
  try {
    const out = await game.tick(dt);
    if (out) {
      await render(out);
      await autosave();
    } else {
      session.changed();
    }
  } finally {
    session.busy = false;
  }
}, 1000);

document.addEventListener("visibilitychange", () => { if (document.hidden) { voice.stop(); void autosave(); } });
window.addEventListener("pagehide", () => void autosave());

// ---------------------------------------------------------------- Ambiance du texte

const root = document.documentElement;
let flicker = 0, danger = 0;

function updateAtmosphere(): void {
  const world = session.world;
  if (!world || settings.effects === 0) {
    root.style.setProperty("--light", "1");
    flicker = danger = 0;
    return;
  }
  const player = world.player;
  const room = world.currentRoom;
  const light = Lighting.roomLight(world, player.position) ? 1 : room && room.visibility > 0 ? 0.3 : 0.1;
  flicker = 0;
  for (const lamp of world.carried)
    if (lamp.isLight && lamp.lit && lamp.fuelCapacity > 0 && lamp.fuel != null)
      flicker = Math.max(flicker, Math.min(1, Math.max(0, (0.2 - lamp.fuel / lamp.fuelCapacity) / 0.2)));
  danger = 0;
  for (const c of world.allEntities) {
    if (!c.has(Traits.Creature) || c.position.y < -50) continue;
    const d = horizontalDistance(player.position, c);
    danger = Math.max(danger, Math.min(1, Math.max(0, (3.5 - d) / 3.5)));
  }
  danger *= danger;
  const strength = settings.effects === 2 ? 1 : 0.5;
  root.style.setProperty("--light", String(1 - (1 - light) * strength));
  flicker *= strength;
  danger *= strength;
  root.style.setProperty("--danger", danger.toFixed(3));
}
setInterval(updateAtmosphere, 300);

const hash = (n: number) => { const x = Math.sin(n) * 43758.5453; return x - Math.floor(x); };
function animate(t: number): void {
  const s = t / 1000;
  const f = 1 - flicker * (0.32 * hash(Math.floor(s * 11)) + 0.12 * (0.5 + 0.5 * Math.sin(s * 27)));
  root.style.setProperty("--flick", f.toFixed(3));
  root.style.setProperty("--beat", danger > 0 ? Math.pow(0.5 + 0.5 * Math.sin(s * 7), 3).toFixed(3) : "0");
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

// ---------------------------------------------------------------- Voix et micro

function applyVoiceSettings(): void {
  voice.enabled = settings.voice;
  voice.rate = settings.voiceRate;
  voice.voiceName = settings.voiceName;
  ui.voice.classList.toggle("on", settings.voice);
  ui.voice.hidden = !voice.available;
}

ui.voice.addEventListener("click", () => {
  settings.voice = !settings.voice;
  saveSettings(settings);
  applyVoiceSettings();
  if (!settings.voice) voice.stop();
});

ui.mic.hidden = !Microphone.supported;
ui.mic.addEventListener("click", () => {
  if (mic.listening) return mic.stop();
  voice.stop();
  ui.mic.classList.add("listening");
  mic.listen((text, final) => {
    ui.input.value = text;
    if (final) void submit(text);
  }, (error) => {
    ui.mic.classList.remove("listening");
    if (error && error !== "no-speech" && error !== "aborted") story.system("Micro : " + error);
  });
});

// ---------------------------------------------------------------- Paramètres

function fillSettingsForm(): void {
  const f = ui.settingsForm.elements as unknown as Record<string, HTMLInputElement & HTMLSelectElement>;
  f.provider.value = settings.provider;
  f.anthropicKey.value = settings.anthropicKey;
  f.groqKey.value = settings.groqKey;
  f.ollamaHost.value = settings.ollamaHost;
  f.model.value = settings.model;
  f.voice.checked = settings.voice;
  f.voiceRate.value = String(settings.voiceRate);
  f.effects.value = String(settings.effects);
  f.world.value = settings.world;
  f.debug.checked = settings.debug;
  const voices = voice.voices();
  f.voiceName.replaceChildren(new Option("Par défaut", ""), ...voices.map((v) => new Option(`${v.name} (${v.lang})`, v.name)));
  f.voiceName.value = settings.voiceName;
  showProviderFields();
  ui.llmStatus.textContent = llmConfig(settings).describe();
}

function readSettingsForm(): Settings {
  const f = ui.settingsForm.elements as unknown as Record<string, HTMLInputElement & HTMLSelectElement>;
  return {
    provider: f.provider.value as Settings["provider"],
    anthropicKey: f.anthropicKey.value.trim(),
    groqKey: f.groqKey.value.trim(),
    ollamaHost: f.ollamaHost.value.trim(),
    model: f.model.value.trim(),
    voice: f.voice.checked,
    voiceName: f.voiceName.value,
    voiceRate: Number(f.voiceRate.value) || 1,
    effects: Number(f.effects.value) as Effects,
    world: f.world.value as Settings["world"],
    debug: f.debug.checked,
  };
}

function showProviderFields(): void {
  const provider = (ui.settingsForm.elements.namedItem("provider") as HTMLSelectElement).value;
  for (const label of ui.settingsForm.querySelectorAll<HTMLElement>("label[data-for]"))
    label.hidden = !label.dataset.for!.split(" ").includes(provider);
  ui.testLlm.hidden = provider === "off";
}

function openSettings(): void {
  session.paused = true;
  fillSettingsForm();
  ui.dialog.showModal();
}

ui.settings.addEventListener("click", openSettings);
ui.settingsForm.addEventListener("change", () => {
  showProviderFields();
  ui.llmStatus.textContent = llmConfig(readSettingsForm()).describe();
});
ui.dialog.addEventListener("close", () => {
  const before = settings;
  settings = readSettingsForm();
  saveSettings(settings);
  applySettings();
  session.paused = false;
  const llmChanged = ["provider", "anthropicKey", "groqKey", "ollamaHost", "model"].some((k) => before[k as keyof Settings] !== settings[k as keyof Settings]);
  if (llmChanged && session.game) {
    session.game.configureLlm(llmConfig(settings), (m) => console.warn(m));
    story.system(session.game.llmConfig?.describe() ?? "");
  }
  if (before.world !== settings.world && !playtest) void startGame();
});
ui.testLlm.addEventListener("click", async () => {
  const candidate = readSettingsForm();
  ui.llmStatus.textContent = "Test en cours…";
  const probe = Game.create(buildDemoWorld(), new AabbRaycaster(buildDemoWorld()), llmConfig(candidate));
  ui.llmStatus.textContent = (await probe.play("llm")).text;
});
// Deux temps (pas de confirm(), refusé par certains cadres) : « Nouvelle partie », puis « Vraiment ? ».
let confirmTimer = 0;
ui.newGame.addEventListener("click", () => {
  if (!ui.newGame.classList.contains("armed")) {
    ui.newGame.classList.add("armed");
    ui.newGame.textContent = "Effacer la partie en cours ?";
    clearTimeout(confirmTimer);
    confirmTimer = window.setTimeout(() => { ui.newGame.classList.remove("armed"); ui.newGame.textContent = "Nouvelle partie"; }, 4000);
    return;
  }
  ui.newGame.classList.remove("armed");
  ui.newGame.textContent = "Nouvelle partie";
  ui.dialog.close();
  void startGame(true);
});
ui.restart.addEventListener("click", () => void startGame(true));

function applySettings(): void {
  story.effects = settings.effects;
  applyVoiceSettings();
  ui.debug.hidden = !settings.debug;
  if (session.game) session.game.debug = settings.debug;
  if (!settings.debug) setDebugPanel(false);
}

// ---------------------------------------------------------------- Vue de débogage (three.js, chargée à la demande)

let debugView: { dispose(): void } | null = null;
async function setDebugPanel(open: boolean): Promise<void> {
  ui.debugPanel.hidden = !open;
  $("app").classList.toggle("debugging", open);
  ui.debug.classList.toggle("on", open);
  if (open && !debugView) {
    const { mountDebugView } = await import("../debug/debugView");
    debugView = mountDebugView(ui.debugPanel, session);
  } else if (!open && debugView) {
    debugView.dispose();
    debugView = null;
  }
}
ui.debug.addEventListener("click", () => void setDebugPanel(ui.debugPanel.hidden !== false));

// ---------------------------------------------------------------- Démarrage

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register("./sw.js").catch((e) => console.warn("service worker", e));
}
if (typeof speechSynthesis !== "undefined") speechSynthesis.addEventListener?.("voiceschanged", () => { if (ui.dialog.open) fillSettingsForm(); });

applySettings();
void startGame();
