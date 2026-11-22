import { Vec3 } from "../math";
import { Entity, type EntityInit, Traits } from "../world/entity";
import { hollowBox } from "../world/part";
import { Room, WorldState } from "../world/worldState";

export const v = (x: number, y: number, z: number) => new Vec3(x, y, z);
export const put = (w: WorldState, init: EntityInit) => w.add(new Entity(init));

export function scenery(w: WorldState, id: string, name: string, feminine: boolean, position: Vec3, size: Vec3, material: string): Entity {
  return put(w, { id, name, feminine, material, traits: Traits.Scenery, position, size });
}

/**
 * Le niveau de démonstration : un atelier fermé à clé, une clé dans une boîte,
 * une porte vers un couloir coupé par un gouffre, une planche pour le franchir.
 * Repère : Y en haut, nord = -Z, unités en mètres.
 */
export function buildDemoWorld(): WorldState {
  const w = new WorldState();

  w.rooms.push(new Room({
    id: "atelier", name: "atelier", min: v(-3, 0, -3), max: v(3, 3, 3),
    description: "Une pièce carrée qui sent la sciure et l'huile de machine.",
    visibility: 1,
    ambientLines: [
      "Le vent siffle sous la porte.",
      "Une poutre craque quelque part au-dessus de toi.",
      "Une goutte tombe dans un seau, quelque part dans le noir.",
    ],
  }));
  w.rooms.push(new Room({
    id: "couloir", name: "couloir", min: v(-1, 0, -9), max: v(1, 3, -3),
    description: "Un couloir étroit et frais, plongé dans la pénombre.",
    visibility: 2,
    ambientLines: [
      "Un courant d'air froid monte du gouffre.",
      "Un petit caillou se détache du bord et tombe longtemps, très longtemps.",
    ],
  }));

  // --- Décor de l'atelier ---
  scenery(w, "sol_atelier", "sol en béton", false, v(0, -0.05, 0), v(6, 0.1, 6), "béton");
  scenery(w, "mur_sud", "mur de briques", false, v(0, 1.5, 3.05), v(6.2, 3, 0.1), "brique");
  scenery(w, "mur_est", "mur de briques", false, v(3.05, 1.5, 0), v(0.1, 3, 6.2), "brique");
  scenery(w, "mur_ouest", "mur de briques", false, v(-3.05, 1.5, 0), v(0.1, 3, 6.2), "brique");
  scenery(w, "mur_nord_g", "mur de briques", false, v(-1.775, 1.5, -3.05), v(2.55, 3, 0.1), "brique");
  scenery(w, "mur_nord_d", "mur de briques", false, v(1.775, 1.5, -3.05), v(2.55, 3, 0.1), "brique");
  scenery(w, "linteau", "mur de briques", false, v(0, 2.55, -3.05), v(1, 0.9, 0.1), "brique");

  // --- La lanterne : c'est elle qui éclaire l'atelier ---
  put(w, {
    id: "lanterne", name: "lanterne grillagée", feminine: true, material: "fer",
    description: "Une lanterne de fer grillagée, suspendue au plafond par une chaîne. Sa flamme jaune éclaire tout l'atelier.",
    lightRadius: 6, lit: true,
    position: v(0, 2.3, 0), size: v(0.25, 0.35, 0.25),
    aliases: ["lanterne", "plafonnier", "chaine"],
  });

  // --- Objets de l'atelier ---
  put(w, {
    id: "table", name: "table en bois", feminine: true, material: "bois",
    description: "Une lourde table d'établi, couverte de rayures et de taches de peinture.",
    traits: Traits.Surface,
    position: v(0, 0.375, -0.8), size: v(1.6, 0.75, 0.9),
    aliases: ["table", "etabli"],
  });

  const boite = put(w, {
    id: "boite", name: "boîte en fer", feminine: true, material: "fer",
    description: "Une boîte à outils cabossée, à la peinture rouge écaillée. Son couvercle tient par un simple loquet.",
    traits: Traits.Portable | Traits.Container | Traits.Openable,
    position: v(0.35, 0.75 + 0.125, -0.8), size: v(0.4, 0.25, 0.3),
    placement: "on", parentId: "table",
    aliases: ["boite", "boite a outils", "caisse a outils"],
  });
  boite.parts.push(...hollowBox(boite.size));

  put(w, {
    id: "cle", name: "clé en laiton", feminine: true, material: "laiton",
    description: "Une petite clé en laiton, usée par les doigts. Une étiquette dit : « porte nord ».",
    traits: Traits.Portable,
    position: v(boite.position.x, boite.interiorFloorY + 0.01, boite.position.z), size: v(0.08, 0.02, 0.03),
    placement: "in", parentId: "boite",
    aliases: ["cle", "clef"],
  });

  put(w, {
    id: "chaise", name: "chaise", feminine: true, material: "bois",
    description: "Une chaise en bois au dossier droit. Un des pieds est plus court que les autres.",
    traits: Traits.Pushable,
    position: v(-0.1, 0.45, 0.3), size: v(0.45, 0.9, 0.45),
    aliases: ["siege"],
  });

  put(w, {
    id: "caisse", name: "grosse caisse", feminine: true, material: "bois",
    description: "Une caisse en bois clouée, marquée « FRAGILE ». Bien trop lourde pour être soulevée.",
    traits: Traits.Pushable | Traits.Surface,
    position: v(2.2, 0.4, -2.2), size: v(0.8, 0.8, 0.8),
    aliases: ["caisse", "caisse en bois"],
  });

  put(w, {
    id: "porte", name: "porte en chêne", feminine: true, material: "chêne",
    description: "Une porte épaisse en chêne, avec une serrure en laiton.",
    traits: Traits.Openable | Traits.Door,
    position: v(0, 1.05, -3.05), size: v(1, 2.1, 0.1),
    isLocked: true, keyId: "cle",
    openPosition: v(1, 1.05, -2.95), openSize: v(1, 2.1, 0.1),
    roomA: "atelier", roomB: "couloir",
    aliases: ["porte", "porte nord", "serrure"],
  });

  scenery(w, "seuil", "sol en béton", false, v(0, -0.05, -3.05), v(1, 0.1, 0.1), "béton");

  // --- Couloir, coupé par un gouffre (z de -6,8 à -6) ---
  scenery(w, "sol_couloir_s", "sol en béton", false, v(0, -0.05, -4.5), v(2, 0.1, 3), "béton");
  scenery(w, "sol_couloir_n", "sol en béton", false, v(0, -0.05, -7.9), v(2, 0.1, 2.2), "béton");
  put(w, {
    id: "gouffre", name: "gouffre", material: "ténèbres",
    description: "Une crevasse fend le sol du couloir d'un mur à l'autre. Trop large pour l'enjamber, et l'on n'en voit pas le fond.",
    traits: Traits.Chasm,
    position: v(0, -1.52, -6.4), size: v(2, 3, 0.8),
    aliases: ["crevasse", "trou", "fosse", "vide", "faille"],
  });

  put(w, {
    id: "planche", name: "longue planche", feminine: true, material: "bois",
    description: "Un madrier épais et poussiéreux, couché au bord du gouffre. Assez solide pour qu'on marche dessus.",
    traits: Traits.Pushable,
    position: v(-0.55, 0.05, -5.3), size: v(0.5, 0.1, 1.4),
    aliases: ["planche", "madrier"],
  });
  scenery(w, "mur_couloir_o", "mur blanchi à la chaux", false, v(-1.05, 1.5, -6), v(0.1, 3, 6), "chaux");
  scenery(w, "mur_couloir_e", "mur blanchi à la chaux", false, v(1.05, 1.5, -6), v(0.1, 3, 6), "chaux");
  scenery(w, "mur_couloir_n", "mur blanchi à la chaux", false, v(0, 1.5, -9.05), v(2.2, 3, 0.1), "chaux");

  put(w, {
    id: "lampe", name: "lampe à pétrole", feminine: true, material: "verre",
    description: "Une vieille lampe à pétrole au verre noirci de suie. On peut la remplir d'huile et l'allumer.",
    traits: Traits.Portable,
    lightRadius: 3, lit: false, fuel: 0, fuelCapacity: 600,
    position: v(0.05, 0.75 + 0.2, -0.5), size: v(0.2, 0.4, 0.2),
    placement: "on", parentId: "table",
    aliases: ["lampe"],
  });

  put(w, {
    id: "veilleur", name: "silhouette", feminine: true, material: "ombre",
    description: "Une silhouette haute et maigre, plus sombre que l'ombre autour d'elle. Elle ne bouge pas. Pas tant que tu la regardes.",
    traits: Traits.Creature,
    position: v(-0.6, 0.95, -8.6), size: v(0.45, 1.9, 0.35),
    aliases: ["veilleur", "forme", "creature", "chose", "ombre", "silhouette"],
  });
  w.safeSpot = v(0, 0, 2.2);

  put(w, {
    id: "burette", name: "burette d'huile", feminine: true, material: "fer",
    description: "Une burette en fer-blanc au long bec, pleine d'huile à lampe.",
    traits: Traits.Portable, oil: 600,
    position: v(-0.45, 0.75 + 0.1, -0.75), size: v(0.14, 0.2, 0.14),
    placement: "on", parentId: "table",
    aliases: ["burette", "huile", "huile a lampe"],
  });
  put(w, {
    id: "allumettes", name: "boîte d'allumettes", feminine: true, material: "carton",
    description: "Une petite boîte d'allumettes au grattoir usé.",
    traits: Traits.Portable, matchCount: 3,
    position: v(-0.15, 0.75 + 0.015, -0.6), size: v(0.1, 0.03, 0.06),
    placement: "on", parentId: "table",
    aliases: ["allumettes", "allumette", "boite d allumettes"],
  });

  // --- Petite énigme : carnet → coffret à code → note → pendule → tiroir ---
  put(w, {
    id: "carnet", name: "carnet de cuir", material: "cuir",
    description: "Un carnet à la couverture de cuir craquelée, gonflé d'humidité. Une écriture serrée en couvre les pages.",
    traits: Traits.Portable,
    position: v(-0.1, 0.75 + 0.01, -1.05), size: v(0.15, 0.02, 0.21),
    placement: "on", parentId: "table",
    readableText: "Le coffret : quatre, un, trois. Ne l'oublie plus. Et surtout, ne laisse jamais la lampe s'éteindre. — A. V.",
    aliases: ["carnet", "carnet de notes", "pages", "ecriture"],
  });

  const coffret = put(w, {
    id: "coffret", name: "coffret en métal", material: "métal",
    description: "Un petit coffret en métal noirci, fermé par un cadenas à trois molettes chiffrées.",
    traits: Traits.Portable | Traits.Container | Traits.Openable,
    position: v(2.2, 0.8 + 0.1, -2.2), size: v(0.3, 0.2, 0.25),
    placement: "on", parentId: "caisse",
    isLocked: true, code: "413",
    aliases: ["coffret", "cadenas", "petit coffre", "molettes"],
  });
  coffret.parts.push(...hollowBox(coffret.size));
  put(w, {
    id: "note", name: "note pliée", feminine: true, material: "papier",
    description: "Un feuillet jauni, plié en quatre.",
    traits: Traits.Portable,
    position: v(coffret.position.x, coffret.interiorFloorY + 0.005, coffret.position.z), size: v(0.1, 0.01, 0.08),
    placement: "in", parentId: "coffret",
    readableText: "La pendule s'est arrêtée quand il est arrivé : quatre heures dix. Remets-la à cette heure-là, le tiroir s'ouvrira.",
    aliases: ["note", "feuillet", "papier", "message"],
  });

  put(w, {
    id: "pendule", name: "pendule murale", feminine: true, material: "bois",
    description: "Une pendule au cadran d'émail fêlé, accrochée au mur. Son balancier ne bouge plus.",
    position: v(-2.97, 1.7, 0.8), size: v(0.06, 0.45, 0.3),
    dialValue: "12:00", dialSolution: "4:10",
    aliases: ["pendule", "horloge", "cadran", "aiguilles", "balancier"],
  });
  const tiroir = put(w, {
    id: "tiroir", name: "petit tiroir", material: "bois",
    description: "Un tiroir étroit, encastré sous la pendule. Il n'a ni poignée ni serrure.",
    traits: Traits.Container | Traits.Openable,
    position: v(-2.93, 1.35, 0.8), size: v(0.14, 0.12, 0.3),
    isLocked: true,
    aliases: ["tiroir"],
  });
  tiroir.parts.push(...hollowBox(tiroir.size));
  put(w, {
    id: "flacon", name: "flacon d'huile", material: "verre",
    description: "Un petit flacon de verre bouché, à moitié plein d'huile à lampe.",
    traits: Traits.Portable, oil: 300,
    position: v(tiroir.position.x, tiroir.interiorFloorY + 0.04, tiroir.position.z), size: v(0.06, 0.08, 0.06),
    placement: "in", parentId: "tiroir",
    aliases: ["flacon", "fiole"],
  });

  // --- Joueur ---
  w.player.position = v(0, 0, 2.2);
  w.player.yaw = 0;

  // --- Quête et déclencheurs ---
  w.quests.all.push({
    id: "sortir", title: "Sortir de l'atelier",
    description: "La porte nord est fermée à clé. Trouve un moyen de l'ouvrir.",
    status: "Active",
  });
  w.triggers.push(
    { id: "cle_trouvee", on: "Opened", subject: "boite", message: "Quelque chose brille au fond de la boîte." },
    { id: "cle_prise", on: "Taken", subject: "cle", message: "L'étiquette de la clé indique « porte nord »." },
    {
      id: "pendule_reglee", on: "Solved", subject: "pendule", openId: "tiroir",
      message: "Un déclic dans la pendule : le petit tiroir sous le cadran s'ouvre tout seul. Quelque chose de verre y tinte.",
    },
    { id: "porte_deverrouillee", on: "Unlocked", subject: "porte", message: "La serrure résiste, puis cède avec un claquement sec." },
    {
      id: "horloge", atSeconds: 120,
      message: "une grande horloge sonne trois coups", onomatopoeia: "Dong… dong… dong…", soundPosition: v(1, 4.5, 1), loudness: 70,
    },
    {
      id: "sortie", on: "EnteredRoom", subject: "couloir", message: "Un courant d'air froid te frappe le visage.",
      questId: "sortir", setQuestStatus: "Completed",
    },
  );
  return w;
}
