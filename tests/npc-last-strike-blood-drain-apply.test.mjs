import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { applyBloodDrain } from "../scripts/npc-blood-drain-apply.mjs";
import { validateGrabSaveTable } from "../scripts/npc-grab-save.mjs";
import { FEED_ENTRY } from "./helpers/feed-on-blood-entry.mjs";

// #2368: the executor branches the four last-action entries need (no damage, selfHeal, the plain condition, untilHealed.when),
// run on the real table entries with injected Foundry steps.
const raw = JSON.parse(readFileSync(new URL("../data/npc-grab-save-abilities.json", import.meta.url), "utf8"));
const { entries: shipped } = validateGrabSaveTable(raw);
const entries = [...shipped, ...validateGrabSaveTable({ version: 1, entries: [FEED_ENTRY] }).entries]; // Feed on Blood is the synthetic copy (event-history owns the real one)
const entryOf = (hash) => entries.find((e) => e.descriptionHash === hash);
const ADVENTURER = "1ed493e2c1ce14", FEED = "0a2e57272b2f16", SEEKER = "083bce9dc1bce0";

function deps({ dealt = 5, applyUntilHealed = "applied", applyCondition = true, heal = { performed: true, healed: 4 } } = {}) {
  return {
    rollSave: vi.fn(async () => { throw new Error("no save"); }),
    rollDamage: vi.fn(async (formula, type) => ({ formula, type })),
    applyDamage: vi.fn(async () => ({ dealt })),
    applyUntilHealed: vi.fn(async () => (typeof applyUntilHealed === "function" ? applyUntilHealed() : applyUntilHealed)),
    applyCondition: vi.fn(async () => (typeof applyCondition === "function" ? applyCondition() : applyCondition)),
    targetHasTrait: vi.fn(() => false),
    heal: vi.fn(async () => (typeof heal === "function" ? heal() : heal)),
    grantTempHp: vi.fn(async () => {}),
  };
}
const user = (hp = 20, max = 50) => ({ id: "c1", name: "Zombie", actor: { system: { attributes: { hp: { value: hp, max } } } } });
const target = { id: "t1", name: "Hero", actor: { id: "hero" } };
const run = (hash, d, who = user()) => applyBloodDrain({ combatant: who, item: { name: entryOf(hash).name }, entry: entryOf(hash), target }, d);

describe("Void Zombie Blood Drain (Drained until healed only if damaged)", () => {
  it("2d4 bleed through the damage path, dealt 5 -> Drained 1 until healed; no temp HP, no heal, no plain condition", async () => {
    const d = deps({ dealt: 5 });
    const r = await run(ADVENTURER, d);
    expect(d.rollSave).not.toHaveBeenCalled();
    expect(d.rollDamage).toHaveBeenCalledWith("2d4", "bleed");
    expect(d.applyUntilHealed).toHaveBeenCalledWith(target, 1);
    expect(d.applyCondition).not.toHaveBeenCalled();
    expect(d.grantTempHp).not.toHaveBeenCalled();
    expect(d.heal).not.toHaveBeenCalled();
    expect(r).toMatchObject({ performed: true, tone: "success" });
    expect(r.text).toMatch(/Hero takes 2d4 bleed damage.*Hero is Drained 1 until it is healed/s);
    expect(r.text).toMatch(/following its successful feeding-tendril Strike/);
  });
  it("dealt 0 (resisted or immune) -> no Drained", async () => {
    const d = deps({ dealt: 0 });
    const r = await run(ADVENTURER, d);
    expect(d.applyUntilHealed).not.toHaveBeenCalled();
    expect(r.tone).toBe("failure");
  });
  it("an unreadable damage total is a GM note, not a guess", async () => {
    const d = deps();
    d.applyDamage = vi.fn(async () => ({}));
    const r = await run(ADVENTURER, d);
    expect(d.applyUntilHealed).not.toHaveBeenCalled();
    expect(r.gmNote).toMatch(/could not be read/);
  });
  it("a failed applyUntilHealed is a GM note and the damage stands; 'present' says it was not raised", async () => {
    let r = await run(ADVENTURER, deps({ applyUntilHealed: "failed" }));
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/Drained 1 until healed could not be applied/);
    r = await run(ADVENTURER, deps({ applyUntilHealed: "present" }));
    expect(r.text).toMatch(/already Drained.*not raised/);
    r = await run(ADVENTURER, deps({ applyUntilHealed: () => { throw new Error("boom"); } }));
    expect(r.gmNote).toMatch(/could not be applied/);
  });
});

describe("Feed on Blood (no damage, heals 4, Drained until healed always)", () => {
  it("rolls no damage, heals 4, drains regardless", async () => {
    const d = deps({ dealt: 0 });
    const r = await run(FEED, d, user(20, 50));
    expect(d.rollDamage).not.toHaveBeenCalled();
    expect(d.applyDamage).not.toHaveBeenCalled();
    expect(d.heal).toHaveBeenCalledWith(4);
    expect(d.applyUntilHealed).toHaveBeenCalledWith(target, 1);
    expect(d.grantTempHp).not.toHaveBeenCalled();
    expect(r).toMatchObject({ performed: true, tone: "success", healed: 4 });
    expect(r.text).toMatch(/regains 4 HP/);
    expect(r.text).toMatch(/Hero is Drained 1 until it is healed/);
    expect(r.text).not.toMatch(/takes/);
  });
  it("the heal is capped by the room (3 below max heals 3)", async () => {
    const d = deps({ heal: { performed: true, healed: 3 } });
    const r = await run(FEED, d, user(47, 50));
    expect(d.heal).toHaveBeenCalledWith(3);
    expect(r.healed).toBe(3);
  });
  it("at full HP it heals 0, says so, and still drains", async () => {
    const d = deps();
    const r = await run(FEED, d, user(50, 50));
    expect(d.heal).not.toHaveBeenCalled();
    expect(d.applyUntilHealed).toHaveBeenCalledWith(target, 1);
    expect(r.text).toMatch(/already at full HP/);
    expect(r.performed).toBe(true);
  });
  it("an unreadable HP is a GM note and the Drained still lands; a failing heal is a note too", async () => {
    const d = deps();
    const r = await run(FEED, d, { id: "c1", name: "Zombie", actor: {} });
    expect(r.gmNote).toMatch(/HP could not be read/);
    expect(d.applyUntilHealed).toHaveBeenCalled();
    const d2 = deps({ heal: () => { throw new Error("boom"); } });
    const r2 = await run(FEED, d2);
    expect(r2.gmNote).toMatch(/healing failed|could not apply/);
    expect(d2.applyUntilHealed).toHaveBeenCalled();
    const d3 = deps({ heal: { performed: false } });
    expect((await run(FEED, d3)).gmNote).toMatch(/could not apply/);
  });
  it("a failed Drained after a heal keeps the heal and notes it", async () => {
    const r = await run(FEED, deps({ applyUntilHealed: "failed" }));
    expect(r.healed).toBe(4);
    expect(r.gmNote).toMatch(/Drained 1 until healed could not be applied/);
  });
});

describe("Giant Bloodseeker Blood Drain (temp HP = damage dealt, the PLAIN Drained 1)", () => {
  it("2d4 untyped, temp HP equal to dealt, plain applyCondition(drained, 1), never the until-healed effect", async () => {
    const d = deps({ dealt: 6 });
    const r = await run(SEEKER, d);
    expect(d.rollDamage).toHaveBeenCalledWith("2d4", "untyped");
    expect(d.grantTempHp).toHaveBeenCalledWith(6);
    expect(d.applyCondition).toHaveBeenCalledWith(target, "drained", 1);
    expect(d.applyUntilHealed).not.toHaveBeenCalled();
    expect(d.heal).not.toHaveBeenCalled();
    expect(r.text).toMatch(/Hero takes 2d4 untyped damage.*Hero becomes Drained 1.*Zombie gains 6 temporary Hit Points/s);
  });
  it("resisted to 0: no temp HP, but the target still becomes Drained 1 (the text says so outright)", async () => {
    const d = deps({ dealt: 0 });
    const r = await run(SEEKER, d);
    expect(d.grantTempHp).not.toHaveBeenCalled();
    expect(d.applyCondition).toHaveBeenCalledWith(target, "drained", 1);
    expect(r.performed).toBe(true);
    expect(r.tone).toBe("success");
  });
  it("an already higher Drained is never lowered: applyCondition says false and the card says so", async () => {
    const d = deps({ applyCondition: false });
    const r = await run(SEEKER, d);
    expect(r.text).toMatch(/already Drained 1 or more.*not lowered|not lowered/);
    expect(r.gmNote).toBeUndefined();
  });
  it("a negated condition is a resist, an applyCondition that throws is a GM note; the damage and temp HP stand", async () => {
    let r = await run(SEEKER, deps({ applyCondition: "negated" }));
    expect(r.text).toMatch(/resists/);
    const d = deps({ applyCondition: () => { throw new Error("boom"); } });
    r = await run(SEEKER, d);
    expect(r.gmNote).toMatch(/Drained 1 could not be applied/);
    expect(d.grantTempHp).toHaveBeenCalledWith(5);
  });
  it("a failed temp HP write is a GM note and the Drained still lands", async () => {
    const d = deps();
    d.grantTempHp = vi.fn(async () => { throw new Error("boom"); });
    const r = await run(SEEKER, d);
    expect(r.gmNote).toMatch(/temporary Hit Points/);
    expect(d.applyCondition).toHaveBeenCalled();
  });
  it("an unreadable damage total gives no guessed temp HP but still the Drained, with a note", async () => {
    const d = deps();
    d.applyDamage = vi.fn(async () => ({}));
    const r = await run(SEEKER, d);
    expect(d.grantTempHp).not.toHaveBeenCalled();
    expect(d.applyCondition).toHaveBeenCalled();
    expect(r.gmNote).toMatch(/could not be read/);
  });
  it("a damage failure is a note, and the Drained (text: 'the target becomes Drained 1') is still applied", async () => {
    const d = deps();
    d.applyDamage = vi.fn(async () => { throw new Error("boom"); });
    const r = await run(SEEKER, d);
    expect(r.gmNote).toMatch(/damage could not be applied/);
    expect(d.applyCondition).toHaveBeenCalled();
  });
});
