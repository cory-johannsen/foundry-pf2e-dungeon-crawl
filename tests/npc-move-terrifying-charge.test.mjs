import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseMovementAbility, describeNpcMove, REVIEWED_RIDER_HASHES } from "../scripts/npc-move-parse.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";

// #2691: the five reviewed Terrifying Charge texts (pf2e 8.7.2 packs, tests/fixtures/npc-terrifying-charge-8.7.2.json) parse to a
// Stride + Strike with the circumstance damage bonus and the on-hit Demoralize rider; anything else stays unparsed.
const FIX = JSON.parse(readFileSync(new URL("./fixtures/npc-terrifying-charge-8.7.2.json", import.meta.url), "utf8"));
const byHash = (h) => FIX.find((f) => f.hash === h);
const EXPECT = [
  ["1fbb20b4a01499", "horns", 4],
  ["10523afe95ab2c", "horns", 4],
  ["186c453d936572", "claw", 4],
  ["1264c1411a12d6", "claw", 2],
  ["07dfa77590be09", "claw", 4],
];
// The live item shape: system.actions.value a number, description.value the same HTML, type "action".
const live = (f, over = {}) => ({ id: "it1", ...structuredClone(f.item), ...over });

describe("Terrifying Charge: the five reviewed texts", () => {
  it("the fixture holds exactly the five hashes, as the pack prints them", () => {
    expect(FIX.map((f) => f.hash).sort()).toEqual(EXPECT.map((e) => e[0]).sort());
    for (const f of FIX) expect(descriptionHash(f.item.system.description.value)).toBe(f.hash);
  });
  it.each(EXPECT)("%s parses: a %s Strike with +%i circumstance damage and the on-hit Demoralize", (hash, limb, bonus) => {
    const d = parseMovementAbility(live(byHash(hash)));
    expect(d).not.toBeNull();
    expect(d.plan).toMatchObject({ kind: "move", strike: { limbs: [limb], timing: "end" }, strikeDamageBonus: { amount: bonus, type: "circumstance" }, demoralizeOnHit: true });
    expect(describeNpcMove(d.plan, { mode: "land", feet: 30, posture: "reposition", targetName: "Hero" })).toMatch(/Demoralize/);
  });
  it("a changed word, another cost, or a rider outside the reviewed id stays unparsed", () => {
    const f = byHash("07dfa77590be09");
    const html = f.item.system.description.value;
    const changed = live(f, { system: { ...f.item.system, description: { value: html.replace("attempts", "tries") } } });
    expect(parseMovementAbility(changed)).toBeNull();
    const cost1 = live(f, { system: { ...f.item.system, actions: { value: 1 } } });
    expect(parseMovementAbility(cost1)).toBeNull();
  });
  it("the rider is reviewed-only: an unpinned creature with the same two sentences is not parsed", () => {
    const html = "<p>The ogre Strides and makes a claw Strike with a +4 circumstance bonus to damage. If the Strike hits, it attempts to Demoralize the target.</p>";
    expect(REVIEWED_RIDER_HASHES[descriptionHash(html)]).toBeUndefined();
    expect(parseMovementAbility({ type: "action", name: "Terrifying Charge", system: { actionType: { value: "action" }, actions: { value: 2 }, description: { value: html } } })).toBeNull();
  });
  it("an ordinary Stride-and-Strike has demoralizeOnHit null", () => {
    const html = "<p>The ogre Strides and makes a claw Strike.</p>";
    const d = parseMovementAbility({ type: "action", name: "Rush", system: { actionType: { value: "action" }, actions: { value: 2 }, description: { value: html } } });
    if (d) expect(d.plan.demoralizeOnHit).toBeNull();
  });
});
