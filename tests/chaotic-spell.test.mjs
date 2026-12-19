// #2163: the pure rules of Chaotic Spell: the d6 row, the damage retype and the effect plan. The table is the reviewed one
// (spellshape-pending.mjs); instances carry the LIVE shape of a DamageRoll's instances (`type` the derived slug, `persistent` a
// boolean, a precision part flagged by its category).
import { describe, it, expect } from "vitest";
import { rowFor, retypeInstances, effectPlan, chaoticLine } from "../scripts/chaotic-spell.mjs";
import { CHAOTIC_SPELL_TABLE, CHAOTIC_FROM } from "../scripts/spellshape-pending.mjs";

const TABLE = JSON.parse(JSON.stringify(CHAOTIC_SPELL_TABLE));
const FROM = [...CHAOTIC_FROM];
const UUID = "Compendium.pf2e.feat-effects.Item.sgK3JkyLbXLoNjPI";

describe("rowFor", () => {
  it("returns the reviewed row for 1 to 6", () => {
    const types = [1, 2, 3, 4, 5, 6].map((n) => rowFor(TABLE, n)?.type);
    expect(types).toEqual(["acid", "cold", "electricity", "fire", "force", "sonic"]);
    for (const n of [1, 2, 3, 4, 5, 6]) expect(rowFor(TABLE, n)).toEqual(TABLE[n - 1]);
  });
  it("is null for 0, 7, negatives, non-integers and non-numbers", () => {
    for (const n of [0, 7, -1, 2.5, NaN, "3", null, undefined]) expect(rowFor(TABLE, n)).toBeNull();
    expect(rowFor(null, 3)).toBeNull();
  });
});

const inst = (type, over = {}) => ({ type, persistent: false, precision: false, total: 7, formula: `(2d6)[${type}]`, ...over });

describe("retypeInstances", () => {
  const row = (type) => ({ roll: 2, type, effect: { kind: "none" } });
  it("retypes acid, cold, electricity, fire and sonic parts", () => {
    const out = retypeInstances(FROM.map((t) => inst(t)), row("force"), FROM);
    expect(out.map((i) => i.type)).toEqual(["force", "force", "force", "force", "force"]);
  });
  it("leaves force, bludgeoning, persistent and precision parts alone", () => {
    const parts = [inst("force"), inst("bludgeoning"), inst("fire", { persistent: true }), inst("fire", { precision: true }), inst("poison")];
    expect(retypeInstances(parts, row("cold"), FROM).map((i) => i.type)).toEqual(["force", "bludgeoning", "fire", "fire", "poison"]);
  });
  it("keeps the order, dice, formula and totals, and a part already of the rolled type stays", () => {
    const parts = [inst("fire", { total: 9 }), inst("force", { total: 3 }), inst("cold", { total: 4 })];
    const out = retypeInstances(parts, row("cold"), FROM);
    expect(out.map((i) => i.total)).toEqual([9, 3, 4]);
    expect(out.map((i) => i.type)).toEqual(["cold", "force", "cold"]);
    expect(out[0].formula).toBe("(2d6)[fire]");
  });
  it("a mixed acid plus force spell retypes only the acid part", () => {
    expect(retypeInstances([inst("acid"), inst("force")], row("sonic"), FROM).map((i) => i.type)).toEqual(["sonic", "force"]);
  });
  it("does not mutate its input", () => {
    const parts = [inst("fire")];
    retypeInstances(parts, row("cold"), FROM);
    expect(parts[0].type).toBe("fire");
  });
});

describe("effectPlan", () => {
  const plan = (n, rank = 3) => effectPlan(rowFor(TABLE, n), { castRank: rank, casterId: "C1" });
  it("1 Acid: Sickened 1", () => expect(plan(1)).toMatchObject({ kind: "condition", slug: "sickened", value: 1 }));
  it("2 Cold: the -10 ft Speed effect with the system effect uuid", () => expect(plan(2)).toMatchObject({ kind: "speedPenalty", feet: 10, effectUuid: UUID }));
  it("3 Electricity: Off-Guard until the end of the caster's next turn", () => expect(plan(3)).toMatchObject({ kind: "condition", slug: "off-guard", until: "casterNextTurnEnd" }));
  it("4 Fire: a flat persistent fire formula of the cast rank (3 and a heightened 5)", () => {
    expect(plan(4, 3)).toMatchObject({ kind: "persistent", type: "fire", formula: "3[persistent,fire]" });
    expect(plan(4, 5)).toMatchObject({ kind: "persistent", type: "fire", formula: "5[persistent,fire]" });
  });
  it("4 Fire with an unreadable rank has no effect rather than an invented value", () => {
    for (const rank of [null, undefined, 0, -1, 2.5, "3"]) expect(effectPlan(rowFor(TABLE, 4), { castRank: rank }).kind).toBe("none");
  });
  it("5 Force: no added effect", () => expect(plan(5)).toEqual({ kind: "none" }));
  it("6 Sonic: Deafened for 2 rounds (12 seconds)", () => expect(plan(6)).toMatchObject({ kind: "condition", slug: "deafened", durationSeconds: 12 }));
  it("Sickened carries no duration and Deafened no `until`", () => {
    expect(plan(1).durationSeconds).toBeUndefined();
    expect(plan(6).until).toBeUndefined();
  });
  it("a missing row has no plan", () => expect(effectPlan(null, { castRank: 3 })).toEqual({ kind: "none" }));
});

describe("chaoticLine", () => {
  it("names the roll, the type and the effect for the target", () => {
    const line = chaoticLine({ roll: 4, row: rowFor(TABLE, 4), target: "Goblin", applied: "persistent 3 fire" });
    expect(line).toContain("d6");
    expect(line).toContain("4");
    expect(line.toLowerCase()).toContain("fire");
    expect(line).toContain("Goblin");
    expect(line).toContain("persistent 3 fire");
  });
  it("says so when the creature took no damage (no effect)", () => {
    expect(chaoticLine({ roll: 1, row: rowFor(TABLE, 1), target: "Ogre", applied: null })).toMatch(/Ogre.*no (added )?effect/i);
  });
  it("without a target it is the roll and type only", () => {
    const line = chaoticLine({ roll: 5, row: rowFor(TABLE, 5) });
    expect(line.toLowerCase()).toContain("force");
    expect(line).toContain("5");
  });
});
