import type { Entity } from "./entity";
import type { Room } from "./worldState";

/** Petits outils de langue française. */

/** Minuscules, sans accents, apostrophes et ponctuation remplacées par des espaces. */
export function normalize(s: string): string {
  const decomposed = s.toLowerCase().normalize("NFD");
  let out = "";
  for (const c of decomposed) {
    if (/\p{Mn}/u.test(c)) continue;
    out += /[\p{L}\p{N}]/u.test(c) ? c : " ";
  }
  return out.split(" ").filter((w) => w.length > 0).join(" ");
}

const numbers: Record<string, number> = {
  zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  onze: 11, douze: 12, treize: 13, quatorze: 14, quinze: 15, seize: 16, vingt: 20, trente: 30, quarante: 40,
  cinquante: 50, midi: 12, minuit: 0, quart: 15, demie: 30, demi: 30,
};

/**
 * Texte normalisé où les nombres en lettres deviennent des chiffres : « quatre heures dix » → « 4 heures 10 »,
 * « vingt et un » → « 21 », « midi et quart » → « 12 et 15 ».
 */
export function wordsToDigits(normalized: string): string {
  const tokens = normalized.split(" ").filter((t) => t.length > 0);
  const output: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    let n = numbers[tokens[i]];
    if (n === undefined) { output.push(tokens[i]); continue; }
    // Dizaine suivie d'une unité : « vingt cinq », « trente et un ».
    if (n === 20 || n === 30 || n === 40 || n === 50) {
      let j = i + 1;
      if (j < tokens.length && tokens[j] === "et") j++;
      const unit = j < tokens.length ? numbers[tokens[j]] : undefined;
      if (unit !== undefined && unit >= 1 && unit <= 9 && !["quart", "demie", "demi"].includes(tokens[j])) {
        n += unit;
        i = j;
      }
    }
    output.push(String(n));
  }
  return output.join(" ");
}

function startsWithVowel(s: string): boolean {
  if (s.length === 0) return false;
  const c = normalize(s.substring(0, 1));
  return c.length > 0 && "aeiouyh".includes(c[0]);
}

/** « une table », « un livre ». */
export function indefinite(e: Entity): string { return (e.feminine ? "une " : "un ") + e.name; }

/** « la table », « le livre », « l'étagère ». */
export function definite(e: Entity): string {
  return startsWithVowel(e.name) ? "l'" + e.name : (e.feminine ? "la " : "le ") + e.name;
}

/** « de la table », « du livre », « de l'étagère » ; pour une pièce : « du couloir », « de la cuisine », « de l'atelier ». */
export function ofDefinite(x: Entity | Room): string {
  if (!("traits" in x)) {
    const d = (x as Room).definite;
    return d.startsWith("le ") ? "du " + d.substring(3) : "de " + d;
  }
  const e = x as Entity;
  return startsWithVowel(e.name) ? "de l'" + e.name : (e.feminine ? "de la " : "du ") + e.name;
}

/** « à la table », « au livre », « à l'étagère ». */
export function toDefinite(e: Entity): string {
  return startsWithVowel(e.name) ? "à l'" + e.name : (e.feminine ? "à la " : "au ") + e.name;
}

/** Accorde un adjectif simple : « ouvert » → « ouverte ». */
export function agree(e: { feminine: boolean }, masculine: string, feminine: string): string {
  return e.feminine ? feminine : masculine;
}

export function capitalize(s: string): string { return s ? s[0].toUpperCase() + s.substring(1) : s; }

export function joinList(items: Iterable<string>, conjunction = "et"): string {
  const list = [...items];
  if (list.length === 0) return "";
  if (list.length === 1) return list[0];
  return list.slice(0, -1).join(", ") + ` ${conjunction} ` + list[list.length - 1];
}

/** Nombre à la française : « 2,5 ». */
export function frNumber(v: number, decimals: number): string {
  const r = Math.round(v * 10 ** decimals) / 10 ** decimals;
  return String(r).replace(".", ",");
}

export function meters(d: number): string {
  return d < 1 ? `${Math.round(d * 100)} cm` : `${frNumber(d, 1)} m`;
}
