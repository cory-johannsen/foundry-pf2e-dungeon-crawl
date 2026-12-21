// #1389: shared stubs for the Spellstrike executor tests: a magus actor built on
// feat-execution-fixture.mjs, carrying real pf2e 8.7.2 items from
// tests/fixtures/magus-spellstrike-slice.json.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { makeCombat, makeCombatant, makeStrike, makeWeapon } from "./feat-execution-fixture.mjs";

export { installGlobals, turnState } from "./feat-execution-fixture.mjs";

const SLICE = JSON.parse(readFileSync(new URL("../fixtures/magus-spellstrike-slice.json", import.meta.url), "utf8")).items;
export const real = (slug, over = {}) => ({ id: `id-${slug}`, ...structuredClone(SLICE.find((i) => i.slug === slug)), ...over });

/** The strike action's three variants each push an attack message with `outcomes[i]`. */
export function scriptedStrike(slug, outcomes, { traits = [], baseItem = slug } = {}) {
  const weapon = makeWeapon({ id: `w-${slug}`, slug });
  weapon.system.baseItem = baseItem;
  const strike = makeStrike(weapon);
  const queue = [...outcomes];
  strike.variants.forEach((v, i) => {
    v.roll = vi.fn(async () => {
      globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: queue.shift() ?? "failure" } } }, rolls: [{}] });
    });
    v.index = i;
  });
  strike.traits = traits;
  return strike;
}

/** A damage roll whose alter() is spyable. */
export function damageRoll(total = 10) {
  const roll = { total, mult: 1, alter: vi.fn(async (m) => ({ ...roll, mult: m, total: total * m })) };
  return roll;
}

/** A spell document: real item data plus the methods the cast paths call. */
export function spellDoc(slug, { rank = 1, over = {}, attackOutcome = null } = {}) {
  const s = real(slug, { rank, ...over });
  if (rank > 0) s.system.traits.value = s.system.traits.value.filter((t) => t !== "cantrip");
  s.system.level = { value: rank };
  s.system.damage = s.system.damage ?? { d0: { formula: "2d4", type: slug === "ray-of-frost" ? "cold" : "mental" } };
  s.roll = damageRoll();
  s.rollDamage = vi.fn(async () => s.roll);
  s.rollAttack = vi.fn(async () => {
    globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: attackOutcome ?? "success" } } }, rolls: [{}] });
  });
  return s;
}

/** Live shape (#3508): a prepared entry's `slots.slotN.prepared` is `[{ id, expended }]`; the fixture magus has every leveled spell prepared once. */
export function preparedSlotsFor(spells) {
  const slots = {};
  for (const sp of spells) {
    const rank = sp?.system?.level?.value ?? 0;
    if (!rank) continue;
    (slots[`slot${rank}`] ??= { value: 0, max: 0, prepared: [] }).prepared.push({ id: sp.id, expended: false });
    slots[`slot${rank}`].max += 1;
  }
  return slots;
}

export function spellEntry(spells, { id = "e1" } = {}) {
  return {
    id,
    tradition: "arcane",
    statistic: { dc: { value: 20 } },
    system: { prepared: { value: "prepared" }, slots: preparedSlotsFor(spells) },
    cast: vi.fn(async () => {}),
    spells: { contents: spells },
  };
}

export function targetFixture({ id, gx, gy, saveOutcome = "failure", hp = 20 }) {
  const c = makeCombatant({ id, gx, gy, disposition: 1 });
  c.actor.saves = {
    will: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: saveOutcome } } } }); }) },
    reflex: { roll: vi.fn(async () => { globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: saveOutcome } } } }); }) },
  };
  c.actor.system.attributes.hp = { value: hp, max: hp };
  return c;
}

/**
 * A magus at (0,0) with Spellstrike and the given feats, one entry of spells,
 * and `foes`. `picks` is the persisted feat pick list. The Spellstrike is
 * charged unless `charged: false` (written to the feature-state flag).
 */
export function magusSetup({ strikes, spells, feats = [], foes, picks, charged = true, mapIncrement = 0, focus = 1, actionsRemaining = 3 }) {
  const entry = spellEntry(spells);
  const magus = makeCombatant({ id: "mag", gx: 0, gy: 0, disposition: -1, type: "character", actions: strikes, feat: [real("spellstrike"), ...feats] });
  magus.actor.spellcasting = { contents: [entry], get: (id) => [entry].find((e) => e.id === id) };
  magus.actor.system.resources = { focus: { value: focus } };
  const combat = makeCombat(magus, foes, { picks, mapIncrement, actionsRemaining });
  combat.started = true;
  if (!charged) combat.setFlag("pf2e-dungeon-crawl", "agentFeatureState", { harmed: {}, oath: {}, course: {}, spellstrike: { mag: { charged: false } } });
  return { magus, entry, combat, foes };
}
