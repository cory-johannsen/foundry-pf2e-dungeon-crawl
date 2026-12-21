// #3294/#3295: the Leucrotta board shared by the Sound Mimicry spent-flag and card-control tests: the REAL pf2e items from the pack, the shipped
// table, scripted dice and saves (the same board tests/sound-mimicry.test.mjs builds), plus `combat.unsetFlag` (the flag is gone: getFlag reads
// undefined, never null, as the live v14 document does).
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { checkPf2eDataDir } from "../../tools/lib/pf2e-data-dir.mjs";
import { validateSoundMimicryTable, setSoundMimicryTable, executeSoundMimicry, executeLuringCry, soundMimicryEntries, luringCryEntries } from "../../scripts/sound-mimicry.mjs";
import { combatantOpponents } from "../../scripts/combat-leaves.mjs";
import { recordCreatureEvent } from "../../scripts/combat-leaves-2.mjs";
import { actorHasCondition, degreeVsDc } from "../../scripts/combat-primitives.mjs";
import { board, MODULE_ID } from "./ongoing-fixture.mjs";

export { MODULE_ID };
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
export const TABLE = validateSoundMimicryTable(JSON.parse(readFileSync(new URL("../../data/npc-sound-mimicry.json", import.meta.url), "utf8"))).entries;
export const useTable = () => setSoundMimicryTable(TABLE);
export const dropTable = () => setSoundMimicryTable(null);

const packItems = (rel) => JSON.parse(readFileSync(`${check.packsDir}/${rel}`, "utf8")).items;
const LEUCROTTA = "pathfinder-bestiary-2/leucrotta.json";
function itemOf(name, id, live) {
  const item = { ...structuredClone(packItems(LEUCROTTA).find((i) => i.name === name && i.type === "action")), id, uuid: `Actor.src.Item.${id}`, slug: null };
  if (live) { item.slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-"); item.traits = new Set(item.system.traits.value); }
  return item;
}

/** A Leucrotta with its real Sound Mimicry and Luring Cry, listeners with Will DCs, a scripted Deception roll and scripted saves. */
export function setup({ live = false, listeners = [{ id: "t1", gx: 1, will: 15 }, { id: "t2", gx: 2, will: 17 }, { id: "t3", gx: 3, will: 18 }], actions = 3, roll = { total: 17, natural: 10 }, degrees = {} } = {}) {
  const mimicry = itemOf("Sound Mimicry", "sm1", live);
  const cry = itemOf("Luring Cry", "lc1", live);
  const b = board({ live, targets: listeners.map(({ id, gx }) => ({ id, gx })), actions, degrees, makeItem: () => mimicry, extraItems: [cry] });
  for (const l of listeners) {
    const actor = b.byId(l.id).actor;
    if (live) actor.saves = { will: { dc: { value: l.will } } };
    else actor.system.saves = { will: { dc: l.will } };
  }
  // v14: an unset flag is gone (getFlag undefined), and an update diff would show a ForcedDeletion object: readers use getFlag only
  const unsetFlag = vi.fn(async (_m, key) => { await b.combat.setFlag(MODULE_ID, key, undefined); });
  b.combat.unsetFlag = unsetFlag;
  const setFlag = b.combat.setFlag;
  b.combat.setFlag = vi.fn(setFlag);
  const rollSkillTotal = vi.fn(async () => roll);
  const core = { ...b.core, combatantOpponents, actorHasCondition, rollSkillTotal, degreeVsDc };
  const sm = (candidate) => executeSoundMimicry(b.combat, b.src, mimicry, candidate, core);
  const lc = (candidate) => executeLuringCry(b.combat, b.src, cry, candidate, core);
  const offerSm = (n = 3) => soundMimicryEntries(b.combat, b.src, mimicry, n, core);
  const offerLc = (n = 3) => luringCryEntries(b.combat, b.src, cry, n, core);
  const log = (candidate, result) => recordCreatureEvent(b.combat, b.src, { type: "npcSelf", ...candidate }, result, { strikeRecords: [], move: null });
  return { b, mimicry, cry, core, rollSkillTotal, unsetFlag, setFlag: b.combat.setFlag, sm, lc, offerSm, offerLc, log };
}
export const mimic = async (s) => { const [c] = await s.offerSm(); const r = await s.sm(c); await s.log(c, r); return { c, r }; };
export const record = (s) => s.b.combat.getFlag(MODULE_ID, "soundMimicry");
