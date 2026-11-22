/**
 * Vecteur 3D immuable (comme System.Numerics.Vector3 en C#, qui se copie) : aucune méthode ne modifie l'objet,
 * on ne partage donc jamais une position par erreur.
 * Repère : Y vers le haut, nord = -Z.
 */
export class Vec3 {
  constructor(readonly x = 0, readonly y = 0, readonly z = 0) {}

  static readonly zero = new Vec3(0, 0, 0);
  static of(v: { x: number; y: number; z: number }): Vec3 { return new Vec3(v.x, v.y, v.z); }
  static fromArray(a: readonly number[]): Vec3 { return a.length === 3 ? new Vec3(a[0], a[1], a[2]) : Vec3.zero; }

  add(o: Vec3): Vec3 { return new Vec3(this.x + o.x, this.y + o.y, this.z + o.z); }
  sub(o: Vec3): Vec3 { return new Vec3(this.x - o.x, this.y - o.y, this.z - o.z); }
  scale(k: number): Vec3 { return new Vec3(this.x * k, this.y * k, this.z * k); }
  div(k: number): Vec3 { return new Vec3(this.x / k, this.y / k, this.z / k); }
  neg(): Vec3 { return new Vec3(-this.x, -this.y, -this.z); }
  dot(o: Vec3): number { return this.x * o.x + this.y * o.y + this.z * o.z; }
  length(): number { return Math.sqrt(this.dot(this)); }
  lengthSq(): number { return this.dot(this); }
  normalize(): Vec3 { const l = this.length(); return l > 0 ? this.div(l) : this; }
  withX(x: number): Vec3 { return new Vec3(x, this.y, this.z); }
  withY(y: number): Vec3 { return new Vec3(this.x, y, this.z); }
  withZ(z: number): Vec3 { return new Vec3(this.x, this.y, z); }
  equals(o: Vec3, eps = 0): boolean {
    return Math.abs(this.x - o.x) <= eps && Math.abs(this.y - o.y) <= eps && Math.abs(this.z - o.z) <= eps;
  }
  get(axis: number): number { return axis === 0 ? this.x : axis === 1 ? this.y : this.z; }
  toArray(): [number, number, number] { return [this.x, this.y, this.z]; }
  toString(): string { return `<${this.x.toFixed(2)}, ${this.y.toFixed(2)}, ${this.z.toFixed(2)}>`; }

  static distance(a: Vec3, b: Vec3): number { return a.sub(b).length(); }
  static min(a: Vec3, b: Vec3): Vec3 { return new Vec3(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.min(a.z, b.z)); }
  static max(a: Vec3, b: Vec3): Vec3 { return new Vec3(Math.max(a.x, b.x), Math.max(a.y, b.y), Math.max(a.z, b.z)); }
  static lerp(a: Vec3, b: Vec3, t: number): Vec3 { return a.add(b.sub(a).scale(t)); }
}

/** Vecteur 2D (plan XZ au sol). */
export function dist2(ax: number, az: number, bx: number, bz: number): number {
  return Math.sqrt((ax - bx) * (ax - bx) + (az - bz) * (az - bz));
}

export function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : v > hi ? hi : v; }

/** Reste de la division au plus proche (comme Math.IEEERemainder) : ramène un angle dans [-π, π]. */
export function ieeeRemainder(x: number, y: number): number { return x - y * Math.round(x / y); }

/** Arrondi « loin de zéro » pour les demis, comme .NET (Math.Round(x, MidpointRounding.AwayFromZero)). */
export function roundAway(x: number): number { return Math.sign(x) * Math.round(Math.abs(x)); }
