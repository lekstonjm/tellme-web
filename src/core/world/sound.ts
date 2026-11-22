import type { Vec3 } from "../math";

/**
 * Un son émis dans le monde. L'intensité est en décibels à un mètre (pas feutrés ≈ 30, porte qui grince ≈ 55,
 * caisse traînée ≈ 70, horloge qui sonne ≈ 75). Le joueur l'entend ou non selon la distance et les portes ;
 * une créature peut aussi l'entendre.
 */
export interface Sound {
  readonly position: Vec3;
  readonly loudness: number;
  /** Ce qu'on entend, sans majuscule : « une porte qui grince ». */
  readonly description: string;
  /** Produit par le joueur lui-même (il le sait déjà : on ne le lui raconte pas). */
  readonly byPlayer?: boolean;
  readonly sourceId?: string;
  /** Ce qu'on entend, tel quel (« Frrt… frrt… ») : le récit d'un son se résume à ça et à sa direction. */
  readonly onomatopoeia?: string;
}
