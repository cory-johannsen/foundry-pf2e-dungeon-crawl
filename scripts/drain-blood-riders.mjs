/**
 * #2746: the riders of the Drainberry Bush's and the Strangleroot's Drain Blood (npc-drain-variants-apply.mjs takes them through its deps bag):
 * `growBerries` (a cluster of blood berries per creature damaged), `createEngorged` (the Strangleroot becomes blood engorged) and
 * `markDrainDecay` (the hourly Drained decrease). dungeon-combat.mjs spreads `drainRiderDeps(...)` into the variant deps (#2388: call-through
 * only); this file imports no combat module.
 *
 * `combatant`: the creature using Drain Blood; `rollTotal(formula)` rolls a plain dice formula (the bush's initial 1d6+3 clusters).
 */
import { growBerries, readCounter } from "./npc-heal-records.mjs";
import { loadOwnStateTable } from "./npc-own-state.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";
import { renewEngorged } from "./blood-engorged.mjs";
import { markDrainDecay } from "./drain-decay.mjs";

const BERRIES_ENTRY = "own-state|consume-berries"; // the own-state table entry whose `spendsCounter` is the bush's cluster counter (#1935, #2151)
const worldNow = () => globalThis.game?.time?.worldTime ?? 0;

/** The own-state table's cluster counter spec (key, 1d6+3 roll, one-day lifetime, source item pin), or null. */
async function berrySpec() {
  const table = await loadOwnStateTable();
  return table.find((e) => e.key === BERRIES_ENTRY)?.effect?.spendsCounter ?? null;
}

/** The bush's own Blood Berries item text (the pinned source of its initial clusters), or undefined. */
function bushItemText(actor, spec) {
  const items = Array.from(actor?.items ?? []);
  const item = items.find((i) => i?.name === spec?.sourceItem?.name);
  const text = item?.system?.description?.value;
  return typeof text === "string" && descriptionHash(text) === spec?.sourceItem?.descriptionHash ? text : undefined;
}

export function drainRiderDeps({ combatant, rollTotal }) {
  const actor = combatant?.actor;
  return {
    growBerries: async (count) => {
      const spec = await berrySpec();
      if (!spec) return 0;
      return growBerries(actor, count, { spec, roll: async (formula) => Number(await rollTotal(formula)), itemText: bushItemText(actor, spec), now: worldNow() });
    },
    liveBerries: () => readCounter(actor, "blood-berries", worldNow()) ?? 0,
    createEngorged: (user) => renewEngorged(user?.actor ?? actor, { name: user?.name ?? user?.actor?.name, now: worldNow() }),
    markDrainDecay: (victim) => markDrainDecay(victim?.actor, { sourceActorId: actor?.id ?? null, now: worldNow() }),
  };
}
