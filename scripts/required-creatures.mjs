/**
 * #4147: the pure plan behind the Start form's "Required enemies" list. Each listed creature (a #1222 pin) appears
 * in a combat room of the dungeon, `count` times in total, not in every room. The plan is built once at run start
 * and stored in run state, so a room retry or combat recovery rebuilds the same room with the same pins.
 *
 * No Foundry globals: `caps(room)` (the room's XP cap, the generator's own `xpBudget(xpCeilingTierForDepth(bias),
 * partySize)`) is injected. Rooms are `{ id, kind, isGoal, rank }`; only `kind === "combat"` rooms take creatures.
 */
import { normalizePins, pinKey } from "./encounter-pins.mjs";
import { xpFor } from "./encounter-roster.mjs";
import { splitmix32, seedFromString, shuffle } from "./prng.mjs";

/**
 * One creature at a time, highest level first (the first of those to the boss room), each to the combat room with the
 * most XP headroom left. A creature that would fit NO room even empty (its XP is over every cap) still goes to the
 * roomiest room and warns `overBudget` (the existing PinOverBudget message is what the generator posts). A creature
 * that fits no room's REMAINING headroom becomes part of `remainder`, to carry down the stairs; nothing is dropped.
 * @returns {{ byRoom: Record<string, object[]>, remainder: object[], warnings: { kind: string, pin?: object, roomId?: string }[] }}
 */
export function planRequiredCreatures({ pins, rooms, partyLevel, partySize: _partySize, difficulty: _difficulty, seed, caps }) {
  const list = normalizePins(pins);
  const out = { byRoom: {}, remainder: [], warnings: [] };
  if (!list.length) return out;
  const combat = (rooms ?? []).filter((r) => r?.kind === "combat");
  if (!combat.length) {
    out.remainder = list;
    out.warnings.push({ kind: "noCombatRoom" });
    return out;
  }
  const rand = splitmix32(seedFromString(`${seed}-required-creatures`));
  const roomOrder = shuffle(combat, rand); // seeded tie-break between equally roomy rooms
  const cap = new Map(roomOrder.map((r) => [r.id, Math.max(0, Number(caps(r)) || 0)]));
  const used = new Map(roomOrder.map((r) => [r.id, 0]));
  const maxCap = Math.max(...cap.values());
  const boss = roomOrder.find((r) => r.isGoal);
  const placed = new Map(); // roomId -> Map(pinKey -> pin)
  const left = new Map(); // pinKey -> pin (remainder)
  const bump = (m, pin, n) => {
    const k = pinKey(pin);
    const have = m.get(k);
    if (have) have.count += n;
    else m.set(k, { ...pin, count: n });
  };
  const order = shuffle(list, rand).sort((a, b) => b.level - a.level); // stable: equal levels keep the seeded order
  let first = true;
  for (const pin of order) {
    const xp = xpFor(pin.level - partyLevel);
    for (let i = 0; i < pin.count; i += 1) {
      const headroom = (r) => cap.get(r.id) - used.get(r.id);
      let target = null;
      if (first && boss && headroom(boss) >= xp) target = boss; // the highest-level creature takes the boss room first
      first = false;
      if (!target) {
        target = roomOrder.reduce((best, r) => (headroom(r) > headroom(best) ? r : best), roomOrder[0]);
        if (headroom(target) < xp) {
          if (xp > maxCap) out.warnings.push({ kind: "overBudget", pin: { ...pin, count: pin.count }, roomId: target.id });
          else {
            bump(left, pin, 1);
            continue;
          }
        }
      }
      used.set(target.id, used.get(target.id) + xp);
      if (!placed.has(target.id)) placed.set(target.id, new Map());
      bump(placed.get(target.id), pin, 1);
    }
  }
  // One overBudget warning per creature and room, not per copy.
  const seen = new Set();
  out.warnings = out.warnings.filter((w) => !seen.has(`${pinKey(w.pin)}|${w.roomId}`) && seen.add(`${pinKey(w.pin)}|${w.roomId}`));
  for (const r of roomOrder) if (placed.has(r.id)) out.byRoom[r.id] = [...placed.get(r.id).values()];
  out.remainder = [...left.values()];
  return out;
}
