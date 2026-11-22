/** Une chose perçue, décrite par des faits vérifiés par la simulation. */
export class PerceivedEntity {
  id = "";
  /** « une table en bois » */
  name = "";
  /** « la table en bois » */
  definiteName = "";
  material = "";
  scenery = false;
  feminine = false;
  /** Part du champ de vision occupée (0–1). */
  fieldRatio = 0;
  /** Distance horizontale au joueur, en mètres. */
  distance = 0;
  /** Angle par rapport au regard, en degrés (positif = à droite). */
  azimuthDegrees = 0;
  /** « devant », « devant à gauche », « à droite »… */
  direction = "";
  withinReach = false;
  /** « ouverte », « fermée à clé »… */
  readonly states: string[] = [];
  /** « sur la table en bois », « à côté de la chaise »… */
  readonly relations: string[] = [];
  /** Si une partie est masquée : « la chaise ». */
  partiallyHiddenBy: string | null = null;
  /** Contenu visible (contenant ouvert). */
  readonly contents: string[] = [];
  /** Ce qui est posé dessus. */
  readonly onTop: string[] = [];
  /** Description d'auteur (utilisée quand on examine). */
  description = "";
  /** Remarquée seulement en regardant de près (vision fovéale). */
  seenUpClose = false;
  /** Jamais vue auparavant. */
  isNew = false;
  /** Son état a changé depuis la dernière description. */
  changed = false;
  /** Vient de passer à portée de main. */
  cameIntoReach = false;
  salience = 0;

  constructor(init: Partial<PerceivedEntity> = {}) { Object.assign(this, init); }

  /** À décrire : jamais vue, changée, ou remarquée de près. Sinon elle a déjà été décrite. */
  get fresh(): boolean { return this.isNew || this.changed || this.seenUpClose; }
}

/** Une chose que le joueur ne voit pas en ce moment, mais dont il se souvient. */
export interface RememberedEntity { readonly id: string; readonly name: string; readonly lastKnown: string | null }

export class PerceptionReport {
  /** Ce que le joueur regarde de près (vision fovéale), s'il y a lieu. */
  focus: string | null = null;
  /** Souvenirs : choses vues dans cette pièce mais plus visibles maintenant. */
  readonly remembered: RememberedEntity[] = [];
  room = "";
  roomDescription = "";
  /** Point cardinal vers lequel regarde le joueur. */
  facing = "";
  readonly visible: PerceivedEntity[] = [];
  /** La plus grande part du champ de vision est dans le noir. */
  dark = false;
  /** Choses devinées de près dans le noir, sans pouvoir les nommer. */
  readonly shapes: string[] = [];
  readonly inventory: string[] = [];
}
