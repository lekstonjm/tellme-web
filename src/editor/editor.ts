/**
 * Éditeur de monde : pièces, objets, portes, déclencheurs, au format JSON du moteur.
 * Le document JSON est la seule source de vérité ; le monde du moteur en est reconstruit à chaque modification,
 * ce qui garantit que ce qu'on voit est exactement ce que le jeu chargera.
 */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { Vec3 } from "../core/math";
import { Traits, traitNames } from "../core/world/entity";
import { Navigation } from "../core/world/navigation";
import { type EntityJson, type RoomJson, type V3, type WorldJson, worldFromJsonObject, worldToJsonObject } from "../core/world/worldJson";
import type { WorldState } from "../core/world/worldState";
import { buildDemoWorld } from "../core/worlds/demoWorld";
import { buildVerrierHouse } from "../core/worlds/verrierHouse";
import { customWorldKey, getItem, setItem } from "../app/storage";
import { WorldMeshes, createStage, entityColor, playerMarker, palette } from "../debug/worldScene";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type Selection = { kind: "entity" | "room"; id: string } | { kind: "player" } | null;
type Tool = "select" | "move" | "size";

// ---------------------------------------------------------------- État

let doc: WorldJson = emptyWorld();
let world: WorldState = worldFromJsonObject(doc);
let selection: Selection = null;
let tool: Tool = "select";
const undo: string[] = [];
const redo: string[] = [];

function emptyWorld(): WorldJson {
  return {
    format: "tellme-world", version: 1, title: "Mon monde",
    clock: { startMinutes: 180, dawnSeconds: null },
    player: { position: [0, 0, 1.5], yaw: 0 }, safeSpot: [0, 0, 1.5],
    rooms: [{ id: "piece", name: "pièce", feminine: true, min: [-3, 0, -3], max: [3, 3, 3], description: "Une pièce vide.", visibility: null }],
    entities: [
      { id: "sol", name: "sol", traits: ["Scenery"], position: [0, -0.05, 0], size: [6, 0.1, 6], material: "bois" },
    ],
    quests: [], triggers: [],
  };
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const snapStep = () => Number(($("snap") as HTMLSelectElement).value) || 0;
const snap = (x: number) => { const s = snapStep(); return r3(s > 0 ? Math.round(x / s) * s : x); };

// ---------------------------------------------------------------- Scène

const viewport = $("viewport");
const stage = createStage(viewport);
const { scene, camera, renderer } = stage;
const labels = new CSS2DRenderer();
labels.domElement.style.position = "absolute";
labels.domElement.style.inset = "0";
labels.domElement.style.pointerEvents = "none";
viewport.append(labels.domElement);
const hud = document.createElement("div");
hud.className = "hud";
viewport.append(hud);

const orbit = new OrbitControls(camera, renderer.domElement);
orbit.enableDamping = true;
camera.position.set(0, 14, 12);

const gizmo = new TransformControls(camera, renderer.domElement);
const proxy = new THREE.Object3D();
scene.add(proxy);
scene.add(gizmo.getHelper());
gizmo.addEventListener("dragging-changed", (e) => { orbit.enabled = !(e as unknown as { value: boolean }).value; });

let meshes = new WorldMeshes(world, { sceneryOpacity: 0.22 });
scene.add(meshes.root);
const player = playerMarker();
scene.add(player);
const roomFloors = new THREE.Group();
const labelGroup = new THREE.Group();
scene.add(roomFloors, labelGroup);
const selectionBox = new THREE.Box3Helper(new THREE.Box3(), palette.selection);
scene.add(selectionBox);

function renderWorld(): void {
  try {
    world = worldFromJsonObject(doc);
  } catch (e) {
    status("Monde invalide : " + (e as Error).message);
    return;
  }
  meshes.rebuild(world);
  // Sols des pièces (pour les sélectionner) et étiquettes.
  roomFloors.clear();
  labelGroup.clear();
  for (const r of world.rooms) {
    const w = r.max.x - r.min.x, d = r.max.z - r.min.z;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: palette.room, transparent: true, opacity: isSelected("room", r.id) ? 0.35 : 0.08, depthWrite: false }));
    plane.position.set((r.min.x + r.max.x) / 2, 0.005, (r.min.z + r.max.z) / 2);
    plane.userData.roomId = r.id;
    roomFloors.add(plane);
    labelGroup.add(label(r.name.toUpperCase(), plane.position.x, 0.05, plane.position.z, "#7fbf9f"));
  }
  for (const e of world.allEntities)
    if (!e.has(Traits.Scenery) && e.position.y > -50)
      labelGroup.add(label(e.name, e.position.x, e.max.y + 0.15, e.position.z, "#" + entityColor(e).toString(16).padStart(6, "0")));
  player.position.set(...doc.player.position);
  player.rotation.y = doc.player.yaw;
  updateSelectionVisual();
  validate();
}

function label(text: string, x: number, y: number, z: number, color: string): CSS2DObject {
  const div = document.createElement("div");
  div.className = "label3d";
  div.textContent = text;
  div.style.color = color;
  const o = new CSS2DObject(div);
  o.position.set(x, y, z);
  return o;
}

const isSelected = (kind: string, id: string) => selection != null && selection.kind === kind && "id" in selection && selection.id === id;

function updateSelectionVisual(): void {
  for (const m of meshes.byId.values()) { m.selected = isSelected("entity", m.entity.id); m.update(); }
  selectionBox.visible = false;
  gizmo.detach();
  if (!selection) return;
  if (selection.kind === "entity") {
    const e = world.find(selection.id);
    if (!e) return;
    selectionBox.box.set(new THREE.Vector3(e.min.x, e.min.y, e.min.z), new THREE.Vector3(e.max.x, e.max.y, e.max.z));
    selectionBox.visible = true;
    proxy.position.set(e.closedPosition.x, e.closedPosition.y, e.closedPosition.z);
    proxy.scale.set(e.closedSize.x, e.closedSize.y, e.closedSize.z);
  } else if (selection.kind === "room") {
    const r = doc.rooms.find((x) => x.id === (selection as { id: string }).id);
    if (!r) return;
    proxy.position.set((r.min[0] + r.max[0]) / 2, 0, (r.min[2] + r.max[2]) / 2);
    proxy.scale.set(r.max[0] - r.min[0], r.max[1] - r.min[1], r.max[2] - r.min[2]);
    selectionBox.box.set(new THREE.Vector3(...r.min), new THREE.Vector3(...r.max));
    selectionBox.visible = true;
  } else {
    proxy.position.set(...doc.player.position);
    proxy.scale.set(1, 1, 1);
  }
  if (tool !== "select" && !(selection.kind === "player" && tool === "size")) {
    gizmo.setMode(tool === "move" ? "translate" : "scale");
    gizmo.showY = !(selection.kind === "room" || selection.kind === "player");
    gizmo.attach(proxy);
  }
}

// Pendant le glisser : aperçu immédiat ; au lâcher : modification du document (annulable).
gizmo.addEventListener("objectChange", () => {
  if (!selection) return;
  if (selection.kind === "entity") {
    const e = world.find(selection.id);
    if (!e) return;
    if (gizmo.mode === "translate") e.position = e.position.withX(proxy.position.x).withY(proxy.position.y).withZ(proxy.position.z);
    else e.size = e.size.withX(Math.max(0.01, proxy.scale.x)).withY(Math.max(0.01, proxy.scale.y)).withZ(Math.max(0.01, proxy.scale.z));
    meshes.byId.get(e.id)?.update();
  } else if (selection.kind === "player") {
    player.position.set(proxy.position.x, 0, proxy.position.z);
  }
});
gizmo.addEventListener("mouseUp", () => {
  if (!selection) return;
  const sel = selection;
  commit(() => {
    if (sel.kind === "entity") {
      const e = doc.entities.find((x) => x.id === sel.id);
      if (!e) return;
      if (gizmo.mode === "translate") {
        const next: V3 = [snap(proxy.position.x), snap(proxy.position.y), snap(proxy.position.z)];
        moveEntity(e, [next[0] - e.position[0], next[1] - e.position[1], next[2] - e.position[2]]);
      } else {
        const size: V3 = [Math.max(0.01, snap(proxy.scale.x)), Math.max(0.01, snap(proxy.scale.y)), Math.max(0.01, snap(proxy.scale.z))];
        // On garde le bas posé au même endroit (un meuble ne s'enfonce pas dans le sol).
        const bottom = e.position[1] - e.size[1] / 2;
        e.size = size;
        e.position = [e.position[0], r3(bottom + size[1] / 2), e.position[2]];
      }
    } else if (sel.kind === "room") {
      const r = doc.rooms.find((x) => x.id === sel.id);
      if (!r) return;
      const half = [proxy.scale.x / 2, proxy.scale.y, proxy.scale.z / 2];
      r.min = [snap(proxy.position.x - half[0]), r.min[1], snap(proxy.position.z - half[2])];
      r.max = [snap(proxy.position.x + half[0]), gizmo.mode === "scale" ? snap(r.min[1] + half[1]) : r.max[1], snap(proxy.position.z + half[2])];
    } else {
      doc.player.position = [snap(proxy.position.x), 0, snap(proxy.position.z)];
    }
  }, "déplacement");
});

/** Déplace une entité et tout ce qui est posé dessus ou rangé dedans (et le battant ouvert d'une porte). */
function moveEntity(e: EntityJson, delta: V3): void {
  const add = (p: V3): V3 => [r3(p[0] + delta[0]), r3(p[1] + delta[1]), r3(p[2] + delta[2])];
  e.position = add(e.position);
  if (e.openPosition) e.openPosition = add(e.openPosition);
  for (const child of doc.entities.filter((c) => c.parentId === e.id && c.id !== e.id)) moveEntity(child, delta);
}

// ---------------------------------------------------------------- Sélection à la souris

const ray = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downAt: [number, number] | null = null;
let armedPlayHere = false;

renderer.domElement.addEventListener("pointerdown", (e) => { downAt = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener("pointerup", (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4 || gizmo.dragging) return;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  ray.setFromCamera(pointer, camera);
  if (armedPlayHere) {
    const hit = new THREE.Vector3();
    if (ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit)) void playAt(hit.x, hit.z);
    armPlayHere(false);
    return;
  }
  const hits = ray.intersectObjects([...meshes.pickables(), player], true);
  // Le décor (murs, sols) passe après les objets ; les sols de pièces, en dernier.
  const ranked = hits.map((h) => {
    let o: THREE.Object3D | null = h.object;
    while (o && !o.userData.entityId && o !== player) o = o.parent;
    return { h, id: o === player ? "@player" : (o?.userData.entityId as string | undefined) };
  }).filter((x) => x.id);
  const pick = ranked.find((x) => x.id === "@player" || !world.find(x.id!)?.has(Traits.Scenery)) ?? ranked[0];
  if (pick) {
    select(pick.id === "@player" ? { kind: "player" } : { kind: "entity", id: pick.id! });
    return;
  }
  const floor = ray.intersectObjects(roomFloors.children)[0];
  select(floor ? { kind: "room", id: floor.object.userData.roomId } : null);
});

function select(s: Selection): void {
  selection = s;
  updateSelectionVisual();
  renderWorldColorsOnly();
  buildTree();
  buildInspector();
}

function renderWorldColorsOnly(): void {
  for (const plane of roomFloors.children as THREE.Mesh[])
    (plane.material as THREE.MeshBasicMaterial).opacity = isSelected("room", plane.userData.roomId) ? 0.35 : 0.08;
}

function focusOn(x: number, z: number): void {
  const delta = new THREE.Vector3(x - orbit.target.x, 0, z - orbit.target.z);
  orbit.target.add(delta);
  camera.position.add(delta);
}

// ---------------------------------------------------------------- Modifications, annuler, sauvegarde

function commit(mutate: () => void, what: string): void {
  const before = JSON.stringify(doc);
  mutate();
  const after = JSON.stringify(doc);
  if (before === after) { updateSelectionVisual(); return; }
  undo.push(before);
  if (undo.length > 200) undo.shift();
  redo.length = 0;
  renderWorld();
  buildTree();
  buildInspector();
  scheduleSave();
  status("Modifié : " + what);
}

function restore(json: string): void {
  doc = JSON.parse(json);
  if (selection && selection.kind !== "player" && !findSelected()) selection = null;
  renderWorld();
  buildTree();
  buildInspector();
  scheduleSave();
}

function findSelected(): EntityJson | RoomJson | undefined {
  if (!selection || selection.kind === "player") return undefined;
  const id = selection.id;
  return selection.kind === "entity" ? doc.entities.find((e) => e.id === id) : doc.rooms.find((r) => r.id === id);
}

$("btn-undo").addEventListener("click", () => { const j = undo.pop(); if (j) { redo.push(JSON.stringify(doc)); restore(j); } });
$("btn-redo").addEventListener("click", () => { const j = redo.pop(); if (j) { undo.push(JSON.stringify(doc)); restore(j); } });

let saveTimer = 0;
function scheduleSave(): void {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(async () => {
    await setItem(customWorldKey, JSON.stringify(doc));
    status("Enregistré sur cet appareil.");
  }, 400);
}

function status(text: string): void { $("status").textContent = text; }

// ---------------------------------------------------------------- Liste (pièces, objets)

function buildTree(): void {
  const filter = ($("filter") as HTMLInputElement).value.trim().toLowerCase();
  const tree = $("tree");
  tree.replaceChildren();
  const match = (s: string) => !filter || s.toLowerCase().includes(filter);
  const item = (text: string, sel: Selection, color?: number, extra?: string, cls?: string) => {
    const div = document.createElement("div");
    div.className = "item" + (cls ? " " + cls : "") + (sel && JSON.stringify(sel) === JSON.stringify(selection) ? " sel" : "");
    if (color !== undefined) {
      const dot = document.createElement("span");
      dot.className = "dot";
      dot.style.background = "#" + color.toString(16).padStart(6, "0");
      div.append(dot);
    }
    div.append(text);
    if (extra) { const s = document.createElement("small"); s.textContent = extra; div.append(s); }
    div.addEventListener("click", () => {
      select(sel);
      if (sel?.kind === "entity") { const e = world.find(sel.id); if (e) focusOn(e.position.x, e.position.z); }
      if (sel?.kind === "room") { const r = world.rooms.find((x) => x.id === sel.id); if (r) focusOn((r.min.x + r.max.x) / 2, (r.min.z + r.max.z) / 2); }
      if (sel?.kind === "player") focusOn(doc.player.position[0], doc.player.position[2]);
    });
    tree.append(div);
  };
  const h = (t: string) => { const e = document.createElement("h4"); e.textContent = t; tree.append(e); };
  h("Joueur");
  item("départ du joueur", { kind: "player" }, 0x4fd1ff);
  for (const room of world.rooms) {
    const inRoom = world.allEntities.filter((e) => world.roomAt(e.position)?.id === room.id && !e.has(Traits.Door));
    const shown = inRoom.filter((e) => match(e.id) || match(e.name));
    if (!match(room.name) && !match(room.id) && shown.length === 0) continue;
    h(room.name);
    item(room.name, { kind: "room", id: room.id }, palette.room, room.id);
    for (const e of shown.filter((x) => !x.has(Traits.Scenery))) item(e.name, { kind: "entity", id: e.id }, entityColor(e), e.id);
    const scenery = shown.filter((x) => x.has(Traits.Scenery));
    if (scenery.length && filter) for (const e of scenery) item(e.name, { kind: "entity", id: e.id }, entityColor(e), e.id, "scenery");
  }
  const doors = world.allEntities.filter((e) => e.has(Traits.Door) && (match(e.id) || match(e.name)));
  if (doors.length) { h("Portes"); for (const e of doors) item(e.name, { kind: "entity", id: e.id }, entityColor(e), `${e.roomA ?? "?"} ↔ ${e.roomB ?? "?"}`); }
  const outside = world.allEntities.filter((e) => !world.roomAt(e.position) && !e.has(Traits.Door) && (match(e.id) || match(e.name)));
  if (outside.length) { h("Hors des pièces"); for (const e of outside) item(e.name, { kind: "entity", id: e.id }, entityColor(e), e.id, e.has(Traits.Scenery) ? "scenery" : ""); }
}
$("filter").addEventListener("input", buildTree);

// ---------------------------------------------------------------- Inspecteur

type FieldKind = "text" | "textarea" | "number" | "bool" | "vec" | "list" | "select";

function field(parent: HTMLElement, labelText: string, kind: FieldKind, value: unknown, onChange: (v: unknown) => void, options?: string[]): void {
  const row = document.createElement("label");
  row.className = "field";
  const name = document.createElement("span");
  name.textContent = labelText;
  row.append(name);
  let input: HTMLElement;
  if (kind === "vec") {
    const box = document.createElement("div");
    box.className = "vec";
    const v = (value as number[] | undefined) ?? [0, 0, 0];
    const inputs = [0, 1, 2].map((i) => {
      const n = document.createElement("input");
      n.type = "number";
      n.step = "0.05";
      n.value = String(v[i]);
      n.title = "xyz"[i];
      box.append(n);
      return n;
    });
    for (const n of inputs) n.addEventListener("change", () => onChange(inputs.map((x) => Number(x.value) || 0)));
    input = box;
  } else if (kind === "bool") {
    const c = document.createElement("input");
    c.type = "checkbox";
    c.checked = !!value;
    c.addEventListener("change", () => onChange(c.checked));
    input = c;
  } else if (kind === "textarea") {
    const t = document.createElement("textarea");
    t.value = (value as string | undefined) ?? "";
    t.addEventListener("change", () => onChange(t.value));
    input = t;
  } else if (kind === "select") {
    const s = document.createElement("select");
    for (const o of options ?? []) s.append(new Option(o || "—", o));
    s.value = (value as string | undefined) ?? "";
    s.addEventListener("change", () => onChange(s.value));
    input = s;
  } else {
    const t = document.createElement("input");
    t.type = kind === "number" ? "number" : "text";
    if (kind === "number") t.step = "any";
    t.value = kind === "list" ? ((value as string[] | undefined) ?? []).join(", ") : value == null ? "" : String(value);
    t.addEventListener("change", () => {
      if (kind === "number") onChange(t.value === "" ? undefined : Number(t.value));
      else if (kind === "list") onChange(t.value.split(",").map((s) => s.trim()).filter(Boolean));
      else onChange(t.value);
    });
    input = t;
  }
  row.append(input);
  parent.append(row);
}

function group(parent: HTMLElement, title: string): HTMLElement {
  const f = document.createElement("fieldset");
  const l = document.createElement("legend");
  l.textContent = title;
  f.append(l);
  parent.append(f);
  return f;
}

/** Affecte un champ (en retirant les valeurs vides, comme le format JSON). */
function setProp<T extends object>(o: T, key: keyof T, v: unknown): void {
  const empty = v === undefined || v === "" || v === false || (Array.isArray(v) && v.length === 0);
  if (empty) delete (o as Record<string, unknown>)[key as string];
  else (o as Record<string, unknown>)[key as string] = v;
}

function buildInspector(): void {
  const root = $("props");
  root.replaceChildren();
  const title = document.createElement("h3");
  root.append(title);
  if (!selection) {
    title.textContent = "Rien de sélectionné";
    const p = document.createElement("p");
    p.style.color = "var(--dim)";
    p.textContent = "Clique un objet ou le sol d'une pièce. Q / W / E : sélection, déplacer, taille. Suppr : effacer. Ctrl+D : dupliquer.";
    root.append(p);
    return;
  }
  if (selection.kind === "player") {
    title.textContent = "Départ du joueur";
    field(root, "Position", "vec", doc.player.position, (v) => commit(() => { doc.player.position = [snap((v as V3)[0]), 0, snap((v as V3)[2])]; }, "départ"));
    field(root, "Regard", "select", String(Math.round((doc.player.yaw * 180) / Math.PI)), (v) => commit(() => { doc.player.yaw = r3((Number(v) * Math.PI) / 180); }, "regard"),
      ["0", "90", "180", "-90"]);
    const hint = document.createElement("p");
    hint.style.color = "var(--dim)";
    hint.textContent = "Regard : 0 = nord (-Z), 90 = ouest, 180 = sud, -90 = est.";
    root.append(hint);
    return;
  }
  const roomIds = ["", ...doc.rooms.map((r) => r.id)];
  const entityIds = ["", ...doc.entities.filter((e) => !(e.traits ?? []).includes("Scenery")).map((e) => e.id)];
  if (selection.kind === "room") {
    const r = doc.rooms.find((x) => x.id === (selection as { id: string }).id);
    if (!r) return;
    title.textContent = "Pièce : " + r.name;
    field(root, "Id", "text", r.id, (v) => commit(() => renameRoom(r, String(v)), "id"));
    field(root, "Nom", "text", r.name, (v) => commit(() => { r.name = String(v); }, "nom"));
    field(root, "Féminin", "bool", r.feminine, (v) => commit(() => setProp(r, "feminine", v), "genre"));
    field(root, "Min", "vec", r.min, (v) => commit(() => { r.min = v as V3; }, "bornes"));
    field(root, "Max", "vec", r.max, (v) => commit(() => { r.max = v as V3; }, "bornes"));
    field(root, "Description", "textarea", r.description, (v) => commit(() => setProp(r, "description", v), "description"));
    field(root, "Visibilité (m)", "number", r.visibility ?? undefined, (v) => commit(() => { r.visibility = v === undefined ? null : Number(v); }, "visibilité"));
    const hint = document.createElement("p");
    hint.style.color = "var(--dim)";
    hint.textContent = "Visibilité : jusqu'où l'on distingue les choses sans lampe (vide = pièce éclairée, 0 = noir complet).";
    root.append(hint);
    field(root, "Ambiance", "textarea", (r.ambientLines ?? []).join("\n"), (v) => commit(() => setProp(r, "ambientLines", String(v).split("\n").map((s) => s.trim()).filter(Boolean)), "ambiance"));
    const del = document.createElement("button");
    del.className = "danger";
    del.textContent = "Supprimer la pièce";
    del.addEventListener("click", () => { const id = r.id; commit(() => { doc.rooms = doc.rooms.filter((x) => x.id !== id); }, "suppression"); select(null); });
    root.append(del);
    return;
  }

  const e = doc.entities.find((x) => x.id === (selection as { id: string }).id);
  if (!e) return;
  title.textContent = e.name;
  const c = (what: string, f: () => void) => commit(f, what);
  field(root, "Id", "text", e.id, (v) => c("id", () => renameEntity(e, String(v))));
  field(root, "Nom", "text", e.name, (v) => c("nom", () => { e.name = String(v); }));
  field(root, "Féminin", "bool", e.feminine, (v) => c("genre", () => setProp(e, "feminine", v)));
  field(root, "Autres noms", "list", e.aliases, (v) => c("alias", () => setProp(e, "aliases", v)));
  field(root, "Matière", "text", e.material, (v) => c("matière", () => setProp(e, "material", v)));
  field(root, "Description", "textarea", e.description, (v) => c("description", () => setProp(e, "description", v)));

  const traits = document.createElement("div");
  traits.className = "traits";
  for (const t of traitNames) {
    const l = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = (e.traits ?? []).includes(t);
    box.addEventListener("change", () => c("traits", () => {
      const set = new Set(e.traits ?? []);
      if (box.checked) set.add(t); else set.delete(t);
      setProp(e, "traits", traitNames.filter((n) => set.has(n)));
    }));
    l.append(box, traitLabel[t]);
    traits.append(l);
  }
  group(root, "Nature").append(traits);

  const place = group(root, "Place");
  field(place, "Position", "vec", e.position, (v) => c("position", () => moveEntity(e, (v as V3).map((x, i) => x - e.position[i]) as V3)));
  field(place, "Taille", "vec", e.size, (v) => c("taille", () => { e.size = (v as V3).map((x) => Math.max(0.01, x)) as V3; }));
  field(place, "Placement", "select", e.placement ?? "free", (v) => c("placement", () => setProp(e, "placement", v === "free" ? undefined : v)), ["free", "on", "in", "carried"]);
  field(place, "Posé sur / dans", "select", e.parentId ?? "", (v) => c("parent", () => setProp(e, "parentId", v)), entityIds.filter((id) => id !== e.id));
  field(place, "Boîte creuse", "bool", e.shape === "hollowBox", (v) => c("forme", () => { setProp(e, "shape", v ? "hollowBox" : undefined); delete e.parts; }));

  const state = group(root, "État");
  field(state, "Ouvert", "bool", e.isOpen, (v) => c("ouvert", () => setProp(e, "isOpen", v)));
  field(state, "Verrouillé", "bool", e.isLocked, (v) => c("verrou", () => setProp(e, "isLocked", v)));
  field(state, "Clé", "select", e.keyId ?? "", (v) => c("clé", () => setProp(e, "keyId", v)), entityIds);
  field(state, "Code", "text", e.code, (v) => c("code", () => setProp(e, "code", v)));
  field(state, "Texte lisible", "textarea", e.readableText, (v) => c("texte", () => setProp(e, "readableText", v)));
  field(state, "Cadran", "text", e.dialValue, (v) => c("cadran", () => setProp(e, "dialValue", v)));
  field(state, "Solution", "text", e.dialSolution, (v) => c("solution", () => setProp(e, "dialSolution", v)));

  const light = group(root, "Lumière et huile");
  field(light, "Portée (m)", "number", e.lightRadius, (v) => c("lumière", () => setProp(e, "lightRadius", v === 0 ? undefined : v)));
  field(light, "Allumée", "bool", e.lit, (v) => c("lumière", () => setProp(e, "lit", v)));
  field(light, "Carburant (s)", "number", e.fuel, (v) => c("carburant", () => setProp(e, "fuel", v)));
  field(light, "Réservoir (s)", "number", e.fuelCapacity, (v) => c("réservoir", () => setProp(e, "fuelCapacity", v === 0 ? undefined : v)));
  field(light, "Huile (s)", "number", e.oil, (v) => c("huile", () => setProp(e, "oil", v)));
  field(light, "Allumettes", "number", e.matchCount, (v) => c("allumettes", () => setProp(e, "matchCount", v)));

  if ((e.traits ?? []).includes("Door")) {
    const door = group(root, "Porte");
    field(door, "Pièce A", "select", e.roomA ?? "", (v) => c("porte", () => setProp(e, "roomA", v)), roomIds);
    field(door, "Pièce B", "select", e.roomB ?? "", (v) => c("porte", () => setProp(e, "roomB", v)), roomIds);
    field(door, "Ouverte : pos.", "vec", e.openPosition, (v) => c("battant", () => setProp(e, "openPosition", v)));
    field(door, "Ouverte : taille", "vec", e.openSize, (v) => c("battant", () => setProp(e, "openSize", v)));
    const auto = document.createElement("button");
    auto.textContent = "Battant à plat contre le mur (auto)";
    auto.addEventListener("click", () => c("battant", () => { delete e.openPosition; delete e.openSize; swingDoor(e); }));
    door.append(auto);
  }

  const actions = document.createElement("div");
  actions.style.display = "flex";
  actions.style.gap = "6px";
  actions.style.marginTop = "8px";
  const dup = document.createElement("button");
  dup.textContent = "Dupliquer";
  dup.addEventListener("click", duplicateSelected);
  const del = document.createElement("button");
  del.className = "danger";
  del.textContent = "Supprimer";
  del.addEventListener("click", deleteSelected);
  actions.append(dup, del);
  root.append(actions);
}

const traitLabel: Record<string, string> = {
  Portable: "portable", Pushable: "poussable", Surface: "surface", Container: "contenant", Openable: "s'ouvre",
  Door: "porte", Scenery: "décor", Chasm: "gouffre", Creature: "créature",
};

/** Le battant ouvert : comme Entity.setupDoorSwing, du côté de la première pièce. */
function swingDoor(e: EntityJson): void {
  const w = worldFromJsonObject({ ...doc, entities: [{ ...e, isOpen: false }] });
  const d = w.get(e.id);
  const room = doc.rooms.find((r) => r.id === e.roomA);
  const toward = room ? [(room.min[0] + room.max[0]) / 2, 0, (room.min[2] + room.max[2]) / 2] : [0, 0, 0];
  d.setupDoorSwing(new Vec3(toward[0], toward[1], toward[2]));
  if (d.openPosition) e.openPosition = d.openPosition.toArray().map(r3) as V3;
  if (d.openSize) e.openSize = d.openSize.toArray().map(r3) as V3;
}

function renameEntity(e: EntityJson, id: string): void {
  id = id.trim();
  if (!id || id === e.id || doc.entities.some((x) => x.id === id)) return;
  const old = e.id;
  e.id = id;
  for (const x of doc.entities) {
    if (x.parentId === old) x.parentId = id;
    if (x.keyId === old) x.keyId = id;
  }
  for (const t of doc.triggers)
    for (const k of ["subject", "object", "unlockId", "openId", "revealId"] as const) if (t[k] === old) t[k] = id;
  if (selection?.kind === "entity") selection = { kind: "entity", id };
}

function renameRoom(r: RoomJson, id: string): void {
  id = id.trim();
  if (!id || id === r.id || doc.rooms.some((x) => x.id === id)) return;
  const old = r.id;
  r.id = id;
  for (const x of doc.entities) { if (x.roomA === old) x.roomA = id; if (x.roomB === old) x.roomB = id; }
  for (const t of doc.triggers) if (t.subject === old) t.subject = id;
  if (selection?.kind === "room") selection = { kind: "room", id };
}

function uniqueId(base: string): string {
  const ids = new Set([...doc.entities.map((e) => e.id), ...doc.rooms.map((r) => r.id)]);
  if (!ids.has(base)) return base;
  for (let i = 2; ; i++) if (!ids.has(`${base}_${i}`)) return `${base}_${i}`;
}

function duplicateSelected(): void {
  if (selection?.kind !== "entity") return;
  const e = doc.entities.find((x) => x.id === (selection as { id: string }).id);
  if (!e) return;
  const copy = clone(e);
  copy.id = uniqueId(e.id);
  copy.position = [r3(e.position[0] + 0.5), e.position[1], r3(e.position[2] + 0.5)];
  if (copy.openPosition) copy.openPosition = [r3(copy.openPosition[0] + 0.5), copy.openPosition[1], r3(copy.openPosition[2] + 0.5)];
  commit(() => { doc.entities.push(copy); }, "duplication");
  select({ kind: "entity", id: copy.id });
}

function deleteSelected(): void {
  if (!selection || selection.kind === "player") return;
  const id = selection.id;
  if (selection.kind === "room") commit(() => { doc.rooms = doc.rooms.filter((r) => r.id !== id); }, "suppression");
  else commit(() => {
    // Ce qui était posé dessus ou rangé dedans reste là où il est, posé librement.
    for (const x of doc.entities) if (x.parentId === id) { delete x.parentId; delete x.placement; }
    doc.entities = doc.entities.filter((x) => x.id !== id);
  }, "suppression");
  select(null);
}

// ---------------------------------------------------------------- Ajouter

function here(): [number, number] { return [snap(orbit.target.x), snap(orbit.target.z)]; }

$("btn-add-entity").addEventListener("click", () => {
  const [x, z] = here();
  const id = uniqueId("objet");
  commit(() => doc.entities.push({ id, name: "objet", position: [x, 0.25, z], size: [0.5, 0.5, 0.5], traits: ["Portable"], material: "bois" }), "ajout");
  select({ kind: "entity", id });
  setTool("move");
});
$("btn-add-room").addEventListener("click", () => {
  const [x, z] = here();
  const id = uniqueId("piece");
  commit(() => {
    doc.rooms.push({ id, name: "pièce", feminine: true, min: [x - 2, 0, z - 2], max: [x + 2, 3, z + 2], visibility: 2, description: "" });
    doc.entities.push({ id: uniqueId("sol_" + id), name: "sol", traits: ["Scenery"], position: [x, -0.05, z], size: [4, 0.1, 4], material: "bois" });
  }, "ajout de pièce");
  select({ kind: "room", id });
});
$("btn-add-door").addEventListener("click", () => {
  const [x, z] = here();
  const id = uniqueId("porte");
  const rooms = doc.rooms.slice(0, 2).map((r) => r.id);
  commit(() => {
    const door: EntityJson = {
      id, name: "porte en bois", feminine: true, material: "bois", aliases: ["porte"], traits: ["Openable", "Door"],
      position: [x, 1.05, z], size: [1, 2.1, 0.1], roomA: rooms[0], roomB: rooms[1],
    };
    doc.entities.push(door);
  }, "ajout de porte");
  select({ kind: "entity", id });
  setTool("move");
});

// ---------------------------------------------------------------- Monde : départ, aube, quêtes, déclencheurs

function buildWorldProps(): void {
  const root = $("world-props");
  root.replaceChildren();
  field(root, "Titre", "text", doc.title, (v) => commit(() => setProp(doc, "title", v), "titre"));
  field(root, "Heure (min)", "number", doc.clock?.startMinutes ?? 180, (v) => commit(() => { doc.clock = { ...doc.clock, startMinutes: Number(v) || 0 }; }, "heure"));
  field(root, "Aube (s)", "number", doc.clock?.dawnSeconds ?? undefined, (v) => commit(() => { doc.clock = { ...doc.clock, dawnSeconds: v === undefined ? null : Number(v) }; }, "aube"));
  field(root, "Texte de l'aube", "textarea", doc.dawnText, (v) => commit(() => setProp(doc, "dawnText", v), "aube"));
  field(root, "Réveil (évanoui)", "vec", doc.safeSpot ?? undefined, (v) => commit(() => { doc.safeSpot = v as V3; }, "réveil"));
  const qt = document.createElement("textarea");
  qt.className = "json";
  qt.value = JSON.stringify({ quests: doc.quests, triggers: doc.triggers }, null, 1);
  const apply = document.createElement("button");
  apply.textContent = "Appliquer quêtes et déclencheurs";
  apply.addEventListener("click", () => {
    try {
      const parsed = JSON.parse(qt.value);
      if (!Array.isArray(parsed.quests) || !Array.isArray(parsed.triggers)) throw new Error("il faut { quests: [...], triggers: [...] }");
      commit(() => { doc.quests = parsed.quests; doc.triggers = parsed.triggers; }, "quêtes et déclencheurs");
    } catch (e) {
      status("JSON invalide : " + (e as Error).message);
    }
  });
  const help = document.createElement("p");
  help.style.color = "var(--dim)";
  help.textContent = "Déclencheur : { id, on: Opened|Closed|Taken|Dropped|PlacedOn|PlacedIn|Unlocked|EnteredRoom|Pushed|Solved…, subject, message, openId, unlockId, revealId, revealAt, questId, setQuestStatus, ending, atSeconds, soundPosition, onomatopoeia, loudness }.";
  root.append(qt, apply, help);
}

// ---------------------------------------------------------------- Vérifications

function validate(): void {
  const problems: string[] = [];
  const ids = new Map<string, number>();
  for (const e of doc.entities) ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
  for (const [id, n] of ids) if (n > 1) problems.push(`« ${id} » est utilisé ${n} fois.`);
  const has = (id?: string) => id != null && ids.has(id);
  const rooms = new Set(doc.rooms.map((r) => r.id));
  for (const e of doc.entities) {
    if ((e.placement === "on" || e.placement === "in") && !has(e.parentId)) problems.push(`${e.id} : posé sur / dans « ${e.parentId ?? "?"} », introuvable.`);
    if (e.keyId && !has(e.keyId)) problems.push(`${e.id} : clé « ${e.keyId} » introuvable.`);
    if ((e.traits ?? []).includes("Door") && (!e.roomA || !e.roomB || !rooms.has(e.roomA) || !rooms.has(e.roomB)))
      problems.push(`${e.id} : une porte doit relier deux pièces existantes.`);
    if (e.isLocked && !e.keyId && !e.code && !doc.triggers.some((t) => t.unlockId === e.id || t.openId === e.id))
      problems.push(`${e.id} : verrouillé, mais ni clé, ni code, ni déclencheur pour l'ouvrir.`);
  }
  for (const t of doc.triggers)
    for (const k of ["object", "unlockId", "openId", "revealId"] as const)
      if (t[k] && !has(t[k])) problems.push(`déclencheur ${t.id} : ${k} « ${t[k]} » introuvable.`);
  const start = world.player.position;
  if (!world.roomAt(start)) problems.push("Le départ du joueur n'est dans aucune pièce.");
  else if (!new Navigation(world).isWalkable(start)) problems.push("Le départ du joueur n'est pas praticable (pas de sol, ou un obstacle).");
  const list = $("problems");
  list.replaceChildren();
  if (problems.length === 0) {
    const li = document.createElement("li");
    li.className = "ok";
    li.textContent = "✓ Rien à signaler.";
    list.append(li);
  }
  for (const p of problems) { const li = document.createElement("li"); li.textContent = p; list.append(li); }
  hud.textContent = `${doc.rooms.length} pièces · ${doc.entities.length} entités · ${doc.triggers.length} déclencheurs`;
}

// ---------------------------------------------------------------- Outils, clavier

function setTool(t: Tool): void {
  tool = t;
  for (const [id, v] of [["tool-select", "select"], ["tool-move", "move"], ["tool-size", "size"]] as const) $(id).classList.toggle("on", v === t);
  updateSelectionVisual();
}
$("tool-select").addEventListener("click", () => setTool("select"));
$("tool-move").addEventListener("click", () => setTool("move"));
$("tool-size").addEventListener("click", () => setTool("size"));
$("snap").addEventListener("change", () => {
  const s = snapStep();
  gizmo.setTranslationSnap(s || null);
  gizmo.setScaleSnap(s || null);
});
gizmo.setTranslationSnap(0.05);

window.addEventListener("keydown", (e) => {
  const target = e.target as HTMLElement;
  if (target.closest("input, textarea, select")) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); $(e.shiftKey ? "btn-redo" : "btn-undo").click(); return; }
  if ((e.ctrlKey || e.metaKey) && k === "y") { e.preventDefault(); $("btn-redo").click(); return; }
  if ((e.ctrlKey || e.metaKey) && k === "d") { e.preventDefault(); duplicateSelected(); return; }
  if (k === "q") setTool("select");
  else if (k === "w") setTool("move");
  else if (k === "e") setTool("size");
  else if (k === "delete" || k === "backspace") deleteSelected();
  else if (k === "escape") { armPlayHere(false); select(null); }
  else if (k === "f" && selection?.kind === "entity") { const x = world.find(selection.id); if (x) focusOn(x.position.x, x.position.z); }
});

// ---------------------------------------------------------------- Ouvrir, exporter, modèles

function load(next: WorldJson, what: string): void {
  undo.push(JSON.stringify(doc));
  doc = next;
  selection = null;
  renderWorld();
  buildTree();
  buildInspector();
  buildWorldProps();
  scheduleSave();
  focusOn(doc.player.position[0], doc.player.position[2]);
  status(what);
}

$("template").addEventListener("change", () => {
  const sel = $("template") as HTMLSelectElement;
  const v = sel.value;
  sel.value = "";
  if (!v) return;
  if (v === "verrier") load(worldToJsonObject(buildVerrierHouse(), "La Maison Verrier (copie)"), "Modèle : la Maison Verrier.");
  else if (v === "demo") load(worldToJsonObject(buildDemoWorld(), "L'atelier (copie)"), "Modèle : l'atelier.");
  else load(emptyWorld(), "Monde vide.");
});

$("btn-export").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(doc, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = (doc.title ?? "monde").replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase() + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$("btn-import").addEventListener("click", () => $("file").click());
$("file").addEventListener("change", async () => {
  const input = $("file") as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    const next = JSON.parse(await file.text()) as WorldJson;
    worldFromJsonObject(next); // vérifie qu'il se charge
    load(next, "Ouvert : " + file.name);
  } catch (e) {
    status("Fichier refusé : " + (e as Error).message);
  }
});

// ---------------------------------------------------------------- Jouer

function armPlayHere(on: boolean): void {
  armedPlayHere = on;
  $("btn-play-here").classList.toggle("armed", on);
  viewport.classList.toggle("picking", on);
  if (on) status("Clique au sol à l'endroit où commencer.");
}
$("btn-play-here").addEventListener("click", () => armPlayHere(!armedPlayHere));
$("btn-play").addEventListener("click", () => void playAt(doc.player.position[0], doc.player.position[2]));

async function playAt(x: number, z: number): Promise<void> {
  await setItem(customWorldKey, JSON.stringify(doc));
  try { localStorage.setItem("tellme.playtest", `${r3(x)},${r3(z)},${doc.player.yaw}`); } catch { /* sans stockage : départ du joueur */ }
  const url = new URL("./index.html#essai", location.href).href;
  // Un nouvel onglet si possible ; sinon (cadre qui l'interdit), dans celui-ci.
  let opened: Window | null = null;
  try { opened = window.open(url, "tellme-play"); } catch { opened = null; }
  if (!opened) location.href = url;
}

// ---------------------------------------------------------------- Boucle

function frame(): void {
  requestAnimationFrame(frame);
  orbit.update();
  renderer.render(scene, camera);
  labels.render(scene, camera);
}
new ResizeObserver(() => labels.setSize(viewport.clientWidth, viewport.clientHeight)).observe(viewport);

async function init(): Promise<void> {
  const saved = await getItem(customWorldKey);
  if (saved) {
    try { doc = JSON.parse(saved); worldFromJsonObject(doc); } catch { doc = emptyWorld(); }
    status("Monde repris de cet appareil.");
  } else {
    doc = worldToJsonObject(buildVerrierHouse(), "La Maison Verrier (copie)");
    status("Pour commencer : une copie de la Maison Verrier.");
  }
  renderWorld();
  buildTree();
  buildInspector();
  buildWorldProps();
  focusOn(doc.player.position[0], doc.player.position[2]);
  frame();
}
void init();
