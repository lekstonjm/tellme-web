import type { Vec3 } from "../math";
import { NoticePriority } from "../simulation/simulation";
import { WorldClock } from "../world/clock";
import { type Entity, Traits } from "../world/entity";
import { hollowBox } from "../world/part";
import { Room, WorldState } from "../world/worldState";
import { put, v } from "./demoWorld";

/** L'aube : 75 minutes après 3 h 00. */
export const verrierDawn = 75 * 60;

/**
 * « La Maison Verrier » : fin XIXe, la maison du maître verrier Augustin Verrier. Le joueur se réveille dans
 * l'atelier. Le Veilleur ne bouge que lorsqu'on ne le regarde pas, et fuit la lumière. Il faut sortir avant
 * l'aube : la porte d'entrée est fermée par un cadenas à trois chiffres, dont les fragments sont cachés dans la maison.
 *
 *   [Entrée]  [ Salon ]  [ Cave ]       z -19 … -15
 *                 |
 *   [Biblio]-[Couloir]-[Cuisine]        z -12 … -7,5 (le couloir va de -15 à -3, coupé par un gouffre)
 *                 |
 *             [Atelier]                 z  -3 … 3
 */
export function buildVerrierHouse(): WorldState {
  const w = new WorldState();
  w.clock = new WorldClock({ dawnSeconds: verrierDawn });
  w.dawnText = "Une lueur grise filtre sous les volets. L'aube. Les murs semblent se resserrer autour de toi : " +
    "la maison Verrier ne te laissera plus partir.";

  // ================= Pièces =================
  w.rooms.push(
    new Room({
      id: "atelier", name: "atelier", min: v(-3, 0, -3), max: v(3, 3, 3),
      description: "L'atelier du maître verrier : une pièce carrée qui sent la sciure et l'huile de machine.",
      visibility: 1,
      ambientLines: ["Le vent siffle sous la porte.", "Une poutre craque quelque part au-dessus de toi."],
    }),
    new Room({
      id: "couloir", name: "couloir", min: v(-1, 0, -15), max: v(1, 3, -3),
      description: "Un long couloir étroit et froid, aux murs blanchis à la chaux.",
      visibility: 2,
      ambientLines: ["Un courant d'air froid monte du gouffre.", "Le plancher gémit, plus loin dans le couloir."],
    }),
    new Room({
      id: "cuisine", name: "cuisine", feminine: true, min: v(1.1, 0, -12), max: v(6, 3, -7.5),
      description: "Une cuisine carrelée. La lune, par la fenêtre, y pose une lumière bleue et froide.",
      visibility: 2.5,
      ambientLines: ["Un robinet goutte dans l'évier.", "La fenêtre vibre sous une rafale."],
    }),
    new Room({
      id: "bibliotheque", name: "bibliothèque", feminine: true, min: v(-6, 0, -12), max: v(-1.1, 3, -7.5),
      description: "Une bibliothèque qui sent le papier humide et la cire froide.",
      visibility: 1,
      ambientLines: ["Une page se tourne toute seule, quelque part dans le noir.", "Le bois des étagères craque."],
    }),
    new Room({
      id: "salon", name: "salon", min: v(-3, 0, -19), max: v(3, 3, -15.1),
      description: "Un salon bourgeois, figé sous la poussière. Dans la cheminée, des braises rougeoient encore.",
      visibility: 1.5,
      ambientLines: ["Une braise éclate dans la cheminée.", "Le balancier de l'horloge reste immobile."],
    }),
    new Room({
      id: "entree", name: "entrée", feminine: true, min: v(-8, 0, -19), max: v(-3.1, 3, -15.1),
      description: "Le vestibule d'entrée, dallé de noir et de blanc. Par l'imposte vitrée de la grande porte, la lune dessine un rectangle pâle au sol.",
      visibility: 5,
      ambientLines: ["Le vent pousse contre la grande porte.", "Un portemanteau vide grince doucement."],
    }),
    new Room({
      id: "cave", name: "cave", feminine: true, min: v(3.1, 0, -19), max: v(8, 3, -15.1),
      description: "La cave, voûtée, humide, qui sent le vin tourné et la terre. Le noir y est presque total.",
      visibility: 0.5,
      ambientLines: ["Quelque chose goutte dans le noir.", "Un raclement, tout au fond. Puis plus rien."],
    }),
  );

  // ================= Murs, sols, seuils =================
  floor(w, "sol_atelier", "sol en béton", -3, 3, -3, 3, "béton");
  floor(w, "sol_couloir_s", "plancher", -1, 1, -6.0, -3, "bois");
  floor(w, "sol_couloir_n", "plancher", -1, 1, -15, -6.8, "bois");
  floor(w, "sol_cuisine", "carrelage", 1.1, 6, -12, -7.5, "carrelage");
  floor(w, "sol_biblio", "parquet", -6, -1.1, -12, -7.5, "bois");
  floor(w, "sol_salon", "parquet", -3, 3, -19, -15.1, "bois");
  floor(w, "sol_entree", "dallage noir et blanc", -8, -3.1, -19, -15.1, "marbre");
  floor(w, "sol_cave", "terre battue", 3.1, 8, -19, -15.1, "terre");

  wallAlongX(w, "mur_atelier_s", 3.05, -3.1, 3.1, "brique");
  wallAlongX(w, "mur_atelier_n", -3.05, -3.1, 3.1, "brique", 0);
  wallAlongX(w, "mur_cuisine_s", -7.45, 1.0, 6.1, "plâtre");
  wallAlongX(w, "mur_cuisine_n", -12.05, 1.0, 6.1, "plâtre");
  wallAlongX(w, "mur_biblio_s", -7.45, -6.1, -1.0, "plâtre");
  wallAlongX(w, "mur_biblio_n", -12.05, -6.1, -1.0, "plâtre");
  wallAlongX(w, "mur_salon_s", -15.05, -8.1, 8.1, "plâtre", 0);
  wallAlongX(w, "mur_nord", -19.05, -8.1, 8.1, "pierre");
  wallAlongZ(w, "mur_atelier_e", 3.05, -3.1, 3.1, "brique");
  wallAlongZ(w, "mur_atelier_o", -3.05, -3.1, 3.1, "brique");
  wallAlongZ(w, "mur_couloir_e", 1.05, -15.1, -3.1, "chaux", -9.5);
  wallAlongZ(w, "mur_couloir_o", -1.05, -15.1, -3.1, "chaux", -10.5);
  wallAlongZ(w, "mur_cuisine_e", 6.05, -12.1, -7.4, "plâtre");
  wallAlongZ(w, "mur_biblio_o", -6.05, -12.1, -7.4, "plâtre");
  wallAlongZ(w, "mur_salon_o", -3.05, -19.1, -15.1, "plâtre", -17);
  wallAlongZ(w, "mur_salon_e", 3.05, -19.1, -15.1, "plâtre", -17);
  wallAlongZ(w, "mur_entree_o", -8.05, -19.1, -15.1, "pierre", -17);
  wallAlongZ(w, "mur_cave_e", 8.05, -19.1, -15.1, "pierre");

  // ================= Atelier (prologue) =================
  put(w, {
    id: "lanterne", name: "lanterne grillagée", feminine: true, material: "fer",
    description: "Une lanterne de fer grillagée, suspendue au plafond par une chaîne. Sa flamme jaune éclaire tout l'atelier.",
    lightRadius: 6, lit: true,
    position: v(0, 2.3, 0), size: v(0.25, 0.35, 0.25),
    aliases: ["lanterne", "plafonnier", "chaine"],
  });
  put(w, {
    id: "table", name: "table en bois", feminine: true, material: "bois",
    description: "Une lourde table d'établi, couverte de rayures, d'éclats de verre et de taches de peinture.",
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
    aliases: ["boite", "boite a outils"],
  });
  boite.parts.push(...hollowBox(boite.size));
  put(w, {
    id: "cle", name: "clé en laiton", feminine: true, material: "laiton",
    description: "Une petite clé en laiton, usée par les doigts. Une étiquette dit : « atelier ».",
    traits: Traits.Portable,
    position: v(boite.position.x, boite.interiorFloorY + 0.01, boite.position.z), size: v(0.08, 0.02, 0.03),
    placement: "in", parentId: "boite",
    aliases: ["cle", "clef", "cle en laiton", "petite cle"],
  });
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
    id: "burette", name: "burette d'huile", feminine: true, material: "fer",
    description: "Une burette en fer-blanc au long bec. Il n'y reste qu'un fond d'huile à lampe.",
    traits: Traits.Portable, oil: 240,
    position: v(-0.45, 0.75 + 0.1, -0.75), size: v(0.14, 0.2, 0.14),
    placement: "on", parentId: "table",
    aliases: ["burette"],
  });
  put(w, {
    id: "allumettes", name: "boîte d'allumettes", feminine: true, material: "carton",
    description: "Une petite boîte d'allumettes au grattoir usé.",
    traits: Traits.Portable, matchCount: 3,
    position: v(-0.15, 0.75 + 0.015, -0.6), size: v(0.1, 0.03, 0.06),
    placement: "on", parentId: "table",
    aliases: ["allumettes", "allumette", "boite d allumettes"],
  });
  put(w, {
    id: "carnet", name: "carnet de cuir", material: "cuir",
    description: "Un carnet à la couverture de cuir craquelée. Une écriture serrée, nerveuse, en couvre les pages.",
    traits: Traits.Portable,
    position: v(-0.1, 0.75 + 0.01, -1.05), size: v(0.15, 0.02, 0.21),
    placement: "on", parentId: "table",
    readableText: "J'ai soufflé trop de nuit dans le verre, et quelque chose en est sorti. Je l'appelle le Veilleur. " +
      "Il ne bouge pas tant qu'on le regarde. Il a peur de la lumière. " +
      "Ne lui tourne jamais le dos dans le noir. — A. V.",
    aliases: ["carnet", "carnet de cuir"],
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
    description: "Une caisse en bois clouée, marquée « VERRERIE — FRAGILE ». Bien trop lourde pour être soulevée.",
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
    aliases: ["porte", "porte en chene", "serrure"],
  });

  // ================= Couloir : le gouffre et la planche =================
  put(w, {
    id: "gouffre", name: "gouffre", material: "ténèbres",
    description: "Le plancher s'est effondré d'un mur à l'autre. Trop large pour l'enjamber, et l'on n'en voit pas le fond.",
    traits: Traits.Chasm,
    position: v(0, -1.52, -6.4), size: v(2, 3, 0.8),
    aliases: ["crevasse", "trou", "fosse", "vide", "faille"],
  });
  put(w, {
    id: "planche", name: "longue planche", feminine: true, material: "bois",
    description: "Un madrier épais et poussiéreux, couché au bord du trou. Assez solide pour qu'on marche dessus.",
    traits: Traits.Pushable,
    position: v(-0.55, 0.05, -5.3), size: v(0.5, 0.1, 1.4),
    aliases: ["planche", "madrier"],
  });
  put(w, {
    id: "veilleur", name: "silhouette", feminine: true, material: "ombre",
    description: "Une silhouette haute et maigre, plus sombre que l'ombre autour d'elle. Elle ne bouge pas. Pas tant que tu la regardes.",
    traits: Traits.Creature,
    position: v(0.5, 0.95, -13.8), size: v(0.45, 1.9, 0.35),
    aliases: ["veilleur", "forme", "creature", "chose", "ombre", "silhouette"],
  });

  door(w, "porte_cuisine", "porte de la cuisine", "bois", v(1.05, 1.05, -9.5), true, "couloir", "cuisine", v(3.5, 0, -9.75));
  door(w, "porte_biblio", "porte de la bibliothèque", "bois", v(-1.05, 1.05, -10.5), true, "couloir", "bibliotheque", v(-3.5, 0, -9.75));
  door(w, "porte_salon", "porte du salon", "bois", v(0, 1.05, -15.05), false, "couloir", "salon", v(0, 0, -17));

  // ================= Cuisine =================
  fixed(w, "fenetre", "fenêtre", true, "verre", "Une fenêtre aux carreaux sales. Dehors, la lune et la nuit. Les volets sont cloués.",
    v(5.97, 1.6, -9.75), v(0.06, 1.0, 1.2), "fenetre", "carreaux", "volets");
  const evier = fixed(w, "evier", "évier en pierre", false, "pierre", "Un évier de pierre, taché de rouille. Sous lui, un placard à la porte de bois.",
    v(5.55, 0.45, -11.2), v(0.8, 0.9, 1.2), "evier");
  evier.traits |= Traits.Surface;
  const placard = put(w, {
    id: "placard", name: "placard", material: "bois",
    description: "Un petit placard sous l'évier, à la porte gonflée d'humidité.",
    traits: Traits.Container | Traits.Openable,
    position: v(5.0, 0.3, -11.2), size: v(0.3, 0.6, 0.9),
    aliases: ["placard", "placard sous l evier"],
  });
  placard.parts.push(...hollowBox(placard.size));
  put(w, {
    id: "bouteille", name: "bouteille d'huile", feminine: true, material: "verre",
    description: "Une bouteille de verre épais, bouchée, à moitié pleine d'huile à lampe.",
    traits: Traits.Portable, oil: 360,
    position: v(5.0, placard.interiorFloorY + 0.12, -11.2), size: v(0.09, 0.24, 0.09),
    placement: "in", parentId: "placard",
    aliases: ["bouteille", "bouteille d huile"],
  });
  put(w, {
    id: "table_cuisine", name: "table de cuisine", feminine: true, material: "bois",
    description: "Une table de ferme, couverte de miettes séchées.",
    traits: Traits.Surface,
    position: v(3.4, 0.4, -9.6), size: v(1.4, 0.8, 0.8),
    aliases: ["table de cuisine", "table de ferme"],
  });
  put(w, {
    id: "paquet_allumettes", name: "paquet d'allumettes", material: "carton",
    description: "Un paquet d'allumettes de cuisine, presque plein.",
    traits: Traits.Portable, matchCount: 5,
    position: v(3.0, 0.8 + 0.02, -9.5), size: v(0.12, 0.04, 0.07),
    placement: "on", parentId: "table_cuisine",
    aliases: ["paquet", "paquet d allumettes"],
  });
  put(w, {
    id: "bocal", name: "bocal de verre", material: "verre",
    description: "Un bocal de verre soufflé, vide. Une étiquette jaunie y est collée.",
    traits: Traits.Portable,
    position: v(3.8, 0.8 + 0.1, -9.7), size: v(0.14, 0.2, 0.14),
    placement: "on", parentId: "table_cuisine",
    readableText: "I — 2",
    aliases: ["bocal", "etiquette"],
  });

  // ================= Bibliothèque =================
  put(w, {
    id: "bureau", name: "bureau", material: "acajou",
    description: "Un bureau d'acajou encombré de papiers.",
    traits: Traits.Surface,
    position: v(-2.4, 0.4, -9.8), size: v(1.2, 0.8, 0.7),
    aliases: ["bureau"],
  });
  put(w, {
    id: "bougeoir", name: "bougeoir", material: "cuivre",
    description: "Un bougeoir de cuivre, avec une bougie à moitié consumée.",
    traits: Traits.Portable,
    lightRadius: 3.5, lit: false, fuel: 900, fuelCapacity: 900,
    position: v(-2.0, 0.8 + 0.12, -9.7), size: v(0.1, 0.24, 0.1),
    placement: "on", parentId: "bureau",
    aliases: ["bougeoir", "bougie", "chandelle"],
  });
  put(w, {
    id: "journal", name: "journal de Verrier", material: "papier",
    description: "Un épais journal relié de toile, ouvert à la dernière page écrite.",
    traits: Traits.Portable,
    position: v(-2.7, 0.8 + 0.02, -9.8), size: v(0.2, 0.04, 0.26),
    placement: "on", parentId: "bureau",
    readableText: "Il est arrivé à quatre heures dix. Depuis, l'horloge du salon ne bat plus : elle s'est arrêtée sur son passage. " +
      "J'ai caché la clé de la cave dans sa gaine. Remets les aiguilles à l'heure de sa venue, et elle te la rendra. " +
      "Le code de la grande porte est en trois morceaux, un par pièce où j'ai eu peur.",
    aliases: ["journal", "journal de verrier", "registre"],
  });
  put(w, {
    id: "etagere", name: "étagère", feminine: true, material: "bois",
    description: "Une étagère basse chargée de livres aux dos craquelés. Un volume à la reliure rouge est posé debout, à part.",
    traits: Traits.Surface,
    position: v(-4.4, 0.5, -11.6), size: v(2.4, 1.0, 0.6),
    aliases: ["etagere", "bibliotheque", "rayonnage", "livres"],
  });
  put(w, {
    id: "livre", name: "livre rouge", material: "papier",
    description: "Un livre à la reliure rouge, plus récent que les autres : « Traité du verre soufflé ». Un papier dépasse des pages.",
    traits: Traits.Portable,
    position: v(-4.0, 1.0 + 0.12, -11.5), size: v(0.05, 0.24, 0.18),
    placement: "on", parentId: "etagere",
    readableText: "Entre deux pages, un papier plié en quatre : « II — 7 ».",
    aliases: ["livre", "livre rouge", "volume", "traite"],
  });

  // ================= Salon =================
  put(w, {
    id: "cheminee", name: "cheminée", feminine: true, material: "marbre",
    description: "Une cheminée de marbre noir. Les braises rougeoient encore : une lumière chaude, rassurante.",
    lightRadius: 4.5, lit: true,
    position: v(-1.2, 0.55, -18.7), size: v(1.4, 1.1, 0.6),
    aliases: ["cheminee", "braises", "feu", "foyer"],
  });
  fixed(w, "fauteuil", "fauteuil", false, "velours", "Un fauteuil de velours vert, creusé par des années d'usage.",
    v(-1.2, 0.45, -17.0), v(0.8, 0.9, 0.8), "fauteuil");
  put(w, {
    id: "horloge", name: "horloge comtoise", feminine: true, material: "bois",
    description: "Une haute horloge comtoise au cadran d'émail. Ses aiguilles sont figées sur midi. Sous le cadran, la gaine de bois est fermée.",
    position: v(2.65, 1.15, -18.6), size: v(0.5, 2.3, 0.4),
    dialValue: "12:00", dialSolution: "4:10",
    aliases: ["horloge", "comtoise", "cadran", "aiguilles", "pendule"],
  });
  put(w, {
    id: "gaine", name: "gaine de l'horloge", feminine: true, material: "bois",
    description: "Le coffre étroit de l'horloge, où pend d'ordinaire le balancier. Il n'a ni poignée ni serrure.",
    traits: Traits.Container | Traits.Openable,
    isLocked: true,
    position: v(2.65, 0.45, -18.3), size: v(0.4, 0.9, 0.06),
    aliases: ["gaine", "coffre de l horloge", "coffre"],
  });
  put(w, {
    id: "cle_cave", name: "clé de fer", feminine: true, material: "fer",
    description: "Une grosse clé de fer forgé, froide et lourde. « Cave », dit l'étiquette.",
    traits: Traits.Portable,
    position: v(2.65, 0.4, -18.6), size: v(0.12, 0.03, 0.04),
    placement: "in", parentId: "gaine",
    aliases: ["cle de fer", "grosse cle", "cle de la cave"],
  });
  door(w, "porte_cave", "porte de la cave", "fer", v(3.05, 1.05, -17), true, "salon", "cave", v(5.5, 0, -17), true, "cle_cave");
  door(w, "porte_vestibule", "porte du vestibule", "bois", v(-3.05, 1.05, -17), true, "salon", "entree", v(-5.5, 0, -17));

  // ================= Cave =================
  put(w, {
    id: "tonneau", name: "tonneau", material: "chêne",
    description: "Un grand tonneau de chêne, cerclé de fer rouillé. Des signes sont gravés dans le bois.",
    position: v(7.3, 0.6, -18.2), size: v(0.9, 1.2, 0.9),
    readableText: "Gravé au couteau dans le bois, profondément : « III — 5 ». Et dessous, plus petit : « il me regarde ».",
    aliases: ["tonneau", "barrique", "signes", "gravure"],
  });
  put(w, {
    id: "bidon", name: "bidon d'huile", material: "fer",
    description: "Un lourd bidon de fer, plein d'huile à lampe jusqu'au goulot.",
    traits: Traits.Portable, oil: 1800,
    position: v(6.2, 0.25, -15.8), size: v(0.3, 0.5, 0.3),
    aliases: ["bidon", "bidon d huile"],
  });

  // ================= Entrée =================
  put(w, {
    id: "porte_entree", name: "grande porte", feminine: true, material: "chêne",
    description: "La grande porte de la maison, bardée de fer. Une chaîne la tient fermée, bouclée par un cadenas à trois molettes.",
    traits: Traits.Openable,
    position: v(-8.05, 1.15, -17), size: v(0.1, 2.3, 1.2),
    isLocked: true, code: "275",
    aliases: ["grande porte", "porte d entree", "cadenas", "chaine", "molettes", "sortie"],
  });
  fixed(w, "portemanteau", "portemanteau", false, "bois", "Un portemanteau de bois tourné. Un vieux manteau noir y pend, rongé aux mites.",
    v(-4.0, 0.9, -18.6), v(0.4, 1.8, 0.4), "portemanteau", "manteau");

  // ================= Joueur, quêtes, événements =================
  w.player.position = v(0, 0, 2.2);
  w.player.yaw = 0;
  w.safeSpot = v(0, 0, 2.2);

  w.quests.all.push(
    {
      id: "sortir", title: "Sortir de l'atelier",
      description: "Tu te réveilles dans l'atelier du maître verrier, sans souvenir d'être entré. La porte est fermée à clé.",
      status: "Active",
    },
    {
      id: "fuir", title: "Fuir avant l'aube",
      description: "La grande porte de l'entrée est fermée par un cadenas à trois chiffres. Retrouve les trois morceaux du code, et sors avant l'aube.",
      status: "Inactive",
    },
  );
  w.triggers.push(
    { id: "cle_trouvee", on: "Opened", subject: "boite", message: "Quelque chose brille au fond de la boîte." },
    { id: "porte_deverrouillee", on: "Unlocked", subject: "porte", message: "La serrure résiste, puis cède avec un claquement sec." },
    {
      id: "sortie_atelier", on: "EnteredRoom", subject: "couloir", message: "Un courant d'air froid te frappe le visage.",
      questId: "sortir", setQuestStatus: "Completed",
    },
    { id: "nouvelle_quete", on: "EnteredRoom", subject: "couloir", questId: "fuir", setQuestStatus: "Active" },
    {
      id: "horloge_reglee", on: "Solved", subject: "horloge", openId: "gaine",
      revealId: "cle_cave", revealAt: v(1.3, 0.015, -17.0),
      message: "Un déclic dans le ventre de l'horloge. Le balancier repart, lentement — tic… tac… — et la gaine s'entrouvre. " +
        "Quelque chose de lourd en tombe, tinte et roule sur le parquet.",
    },
    {
      id: "cave_ouverte", on: "Unlocked", subject: "porte_cave",
      message: "La serrure grince. Un souffle froid monte de la cave, qui sent la terre.",
    },
    {
      id: "evasion", on: "Unlocked", subject: "porte_entree", openId: "porte_entree",
      message: "Le cadenas s'ouvre. La chaîne glisse au sol dans un fracas. Tu tires la grande porte : l'air froid de la nuit, " +
        "l'odeur de l'herbe mouillée. Derrière toi, dans la maison, quelque chose ne te regarde plus. Tu es dehors.",
      ending: "victoire",
    },
    {
      id: "horloge", atSeconds: 120,
      message: "une cloche, au village, sonne trois coups", onomatopoeia: "Dong… dong… dong…",
      soundPosition: v(0, 6, 40), loudness: 110,
    },
    {
      id: "aube_proche", atSeconds: verrierDawn - 15 * 60,
      message: "Derrière les volets, le noir pâlit à peine. L'aube approche : un quart d'heure, peut-être.",
      priority: NoticePriority.Urgent,
    },
  );
  return w;
}

// ---------- Constructions ----------

function floor(w: WorldState, id: string, name: string, x0: number, x1: number, z0: number, z1: number, material: string): void {
  put(w, { id, name, material, traits: Traits.Scenery, position: v((x0 + x1) / 2, -0.05, (z0 + z1) / 2), size: v(x1 - x0, 0.1, z1 - z0) });
}

/** Un mur le long de X, à z, de x0 à x1, percé d'ouvertures de porte (1 m) centrées en `doors`. */
export function wallAlongX(w: WorldState, id: string, z: number, x0: number, x1: number, material: string, ...doors: number[]): void {
  let from = x0;
  let n = 0;
  for (const d of doors) {
    segment(w, `${id}_${n++}`, (from + d - 0.5) / 2, z, d - 0.5 - from, 0.1, material);
    lintel(w, `${id}_linteau${n}`, v(d, 2.55, z), v(1, 0.9, 0.1), material);
    threshold(w, `${id}_seuil${n}`, v(d, -0.05, z), v(1, 0.1, 0.12));
    from = d + 0.5;
  }
  segment(w, `${id}_${n}`, (from + x1) / 2, z, x1 - from, 0.1, material);
}

/** Un mur le long de Z, à x, de z0 à z1, percé d'ouvertures de porte centrées en `doors`. */
export function wallAlongZ(w: WorldState, id: string, x: number, z0: number, z1: number, material: string, ...doors: number[]): void {
  let from = z0;
  let n = 0;
  for (const d of doors) {
    segmentZ(w, `${id}_${n++}`, x, (from + d - 0.5) / 2, d - 0.5 - from, material);
    lintel(w, `${id}_linteau${n}`, v(x, 2.55, d), v(0.1, 0.9, 1), material);
    threshold(w, `${id}_seuil${n}`, v(x, -0.05, d), v(0.12, 0.1, 1));
    from = d + 0.5;
  }
  segmentZ(w, `${id}_${n}`, x, (from + z1) / 2, z1 - from, material);
}

export function wallName(material: string): string {
  switch (material) {
    case "brique": return "mur de briques";
    case "chaux": return "mur blanchi à la chaux";
    case "pierre": return "mur de pierre";
    default: return "mur de plâtre";
  }
}

function segment(w: WorldState, id: string, cx: number, z: number, length: number, thickness: number, material: string): void {
  if (length <= 0.01) return;
  put(w, { id, name: wallName(material), material, traits: Traits.Scenery, position: v(cx, 1.5, z), size: v(length, 3, thickness) });
}

function segmentZ(w: WorldState, id: string, x: number, cz: number, length: number, material: string): void {
  if (length <= 0.01) return;
  put(w, { id, name: wallName(material), material, traits: Traits.Scenery, position: v(x, 1.5, cz), size: v(0.1, 3, length) });
}

function lintel(w: WorldState, id: string, position: Vec3, size: Vec3, material: string): void {
  put(w, { id, name: wallName(material), material, traits: Traits.Scenery, position, size });
}

function threshold(w: WorldState, id: string, position: Vec3, size: Vec3): void {
  put(w, { id, name: "seuil", material: "pierre", traits: Traits.Scenery, position, size });
}

/** Une porte dans une ouverture : alongZ si le mur court le long de Z (porte dans un mur est ou ouest). */
export function door(w: WorldState, id: string, name: string, material: string, at: Vec3, alongZ: boolean, roomA: string, roomB: string,
  swingToward: Vec3, locked = false, keyId: string | null = null): Entity {
  const d = put(w, {
    id, name, feminine: true, material,
    description: material === "fer" ? "Une porte bardée de fer, à la serrure massive." : "Une porte de bois peint, à la poignée de porcelaine.",
    traits: Traits.Openable | Traits.Door,
    position: at, size: alongZ ? v(0.1, 2.1, 1) : v(1, 2.1, 0.1),
    isLocked: locked, keyId, roomA, roomB,
    aliases: ["porte"],
  });
  d.setupDoorSwing(swingToward);
  return d;
}

/** Un meuble fixe (ni portable, ni poussable), qu'on peut regarder et désigner. */
export function fixed(w: WorldState, id: string, name: string, feminine: boolean, material: string, description: string,
  position: Vec3, size: Vec3, ...aliases: string[]): Entity {
  return put(w, { id, name, feminine, material, description, position, size, aliases });
}
