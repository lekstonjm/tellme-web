import { Lighting } from "../perception/lighting";
import { capitalize, definite, ofDefinite } from "../world/text";
import type { WorldState } from "../world/worldState";
import { NoticePriority, type Simulation, type WorldNotice, notice } from "./simulation";

const thresholds: { ratio: number; message: string; priority: NoticePriority; tone: string }[] = [
  { ratio: 0.5, message: "La flamme {OF} faiblit : réservoir à moitié vide.", priority: NoticePriority.Avertissement, tone: "neutre" },
  { ratio: 0.2, message: "La flamme {OF} baisse.", priority: NoticePriority.Avertissement, tone: "inquiet" },
  { ratio: 0.05, message: "Pff… pff… La flamme {OF} crachote !", priority: NoticePriority.Urgent, tone: "inquiet" },
];

/**
 * Les flammes brûlent leur carburant. Le joueur est prévenu quand il le remarquerait (lampe en main ou
 * dans la même pièce) : à mi-réservoir, quand la flamme baisse, quand elle crachote, et quand elle s'éteint.
 */
export class LightSimulation implements Simulation {
  tick(world: WorldState, dt: number, notices: WorldNotice[]): void {
    for (const e of world.entities.values()) {
      if (!e.lit || e.fuel == null) continue;
      const before = e.fuel;
      const after = Math.max(0, before - dt);
      e.fuel = after;
      const room = world.currentRoom;
      const noticed = world.isCarriedByPlayer(e) || (room != null && world.isInRoom(e, room));
      if (e.fuelCapacity > 0 && after > 0)
        for (const t of thresholds)
          if (before / e.fuelCapacity > t.ratio && after / e.fuelCapacity <= t.ratio && noticed)
            notices.push(notice(t.message.replace("{OF}", ofDefinite(e)), t.priority, t.tone));
      if (after > 0) continue;
      e.lit = false;
      if (!noticed) continue;
      const dark = !Lighting.roomLight(world, world.player.position, 1, e);
      notices.push(notice(`${capitalize(definite(e))} s'éteint.` + (dark ? " Noir complet." : ""),
        dark ? NoticePriority.Urgent : NoticePriority.Avertissement, "murmuré"));
    }
  }
}
