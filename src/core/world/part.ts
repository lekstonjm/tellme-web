import { Vec3 } from "../math";

/**
 * Charnière d'une partie articulée (couvercle, volet, tiroir pivotant).
 * Quand l'entité est ouverte, la partie tourne de `angle` autour de `axis`, en passant par `pivot`
 * (règle de la main droite).
 */
export interface Hinge {
  /** Point de pivot, relatif au centre de l'entité. */
  readonly pivot: Vec3;
  /** Axe de rotation (repère monde), normalisé. */
  readonly axis: Vec3;
  /** Angle d'ouverture, en radians. */
  readonly angle: number;
}

/** Une partie d'une entité composée : une boîte alignée sur les axes, relative au centre de l'entité. */
export interface Part {
  readonly name: string;
  /** Centre de la partie (entité fermée), relatif au centre de l'entité. */
  readonly offset: Vec3;
  readonly size: Vec3;
  readonly hinge?: Hinge;
}

export interface Box { readonly min: Vec3; readonly max: Vec3 }

/** Rotation d'un vecteur autour d'un axe (formule de Rodrigues). */
export function rotate(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const k = axis.normalize();
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const cross = new Vec3(k.y * v.z - k.z * v.y, k.z * v.x - k.x * v.z, k.x * v.y - k.y * v.x);
  return v.scale(cos).add(cross.scale(sin)).add(k.scale(k.dot(v) * (1 - cos)));
}

/** Boîte de la partie dans le monde, en tenant compte de l'ouverture. */
export function partWorldBox(part: Part, entityPosition: Vec3, open: boolean): Box {
  const center = entityPosition.add(part.offset);
  const half = part.size.scale(0.5);
  if (!open || !part.hinge) return { min: center.sub(half), max: center.add(half) };
  // On fait tourner les 8 coins autour du pivot, puis on reprend la boîte englobante.
  const pivot = entityPosition.add(part.hinge.pivot);
  let min = new Vec3(Infinity, Infinity, Infinity);
  let max = new Vec3(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < 8; i++) {
    const corner = center.add(new Vec3(i & 1 ? half.x : -half.x, i & 2 ? half.y : -half.y, i & 4 ? half.z : -half.z));
    const rotated = pivot.add(rotate(corner.sub(pivot), part.hinge.axis, part.hinge.angle));
    min = Vec3.min(min, rotated);
    max = Vec3.max(max, rotated);
  }
  return { min, max };
}

/**
 * Boîte creuse : fond, quatre parois et un couvercle articulé sur l'arête arrière (-Z) du dessus.
 * `size` est l'encombrement extérieur fermé.
 */
export function hollowBox(size: Vec3, wall = 0.02, lidAngleDegrees = -170): Part[] {
  const hx = size.x / 2, hy = size.y / 2, hz = size.z / 2;
  const innerHeight = size.y - 2 * wall;
  return [
    { name: "fond", offset: new Vec3(0, -hy + wall / 2, 0), size: new Vec3(size.x, wall, size.z) },
    { name: "paroi avant", offset: new Vec3(0, 0, hz - wall / 2), size: new Vec3(size.x, innerHeight, wall) },
    { name: "paroi arrière", offset: new Vec3(0, 0, -hz + wall / 2), size: new Vec3(size.x, innerHeight, wall) },
    { name: "paroi gauche", offset: new Vec3(-hx + wall / 2, 0, 0), size: new Vec3(wall, innerHeight, size.z - 2 * wall) },
    { name: "paroi droite", offset: new Vec3(hx - wall / 2, 0, 0), size: new Vec3(wall, innerHeight, size.z - 2 * wall) },
    {
      name: "couvercle",
      offset: new Vec3(0, hy - wall / 2, 0),
      size: new Vec3(size.x, wall, size.z),
      // Pivote autour de l'arête arrière du dessus et se rabat derrière la boîte.
      hinge: { pivot: new Vec3(0, hy, -hz), axis: new Vec3(1, 0, 0), angle: (lidAngleDegrees * Math.PI) / 180 },
    },
  ];
}
