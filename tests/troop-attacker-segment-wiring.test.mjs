// #4384 Task 3: the two Strike executors pick the attacker segment BEFORE the roll, roll the picked strike, measure cover from the picked attacker,
// and keep everything after the roll (damage, riders, reactions) on the combatant's own Strike. Source-order pins: the executors cannot be imported
// (module-level Foundry globals); strikeOrigin itself is driven in tests/troop-strike-origin.test.mjs.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(`scripts/${f}`, "utf8");

describe("combat-strike-executors.mjs rollAndApplyStrikeMarked", () => {
  const src = read("combat-strike-executors.mjs");
  const body = src.slice(src.indexOf("async function rollAndApplyStrikeMarked"));
  it("calls strikeOrigin once, before withCoverBonus, passing coverInputFor", () => {
    const o = body.indexOf("strikeOrigin(");
    expect(o).toBeGreaterThan(-1);
    expect(o).toBeLessThan(body.indexOf("withCoverBonus("));
    expect(body.slice(o, o + 320)).toMatch(/\{ coverInputFor, reachingTokens: \(tokens, tgt\) => strikeReachingTokens\(/); // #4435: the reach filter joins coverInputFor
    expect(body.match(/strikeOrigin\(/g)).toHaveLength(1);
  });
  it("measures cover from origin.attacker and rolls origin.strike's variant", () => {
    expect(body).toMatch(/withCoverBonus\(combat, origin\.attacker, target/);
    expect(body).toMatch(/await origin\.strike\.variants\[0\]\.roll\(/);
  });
  it("keeps damage and riders on the combatant's own Strike (nothing after the roll reads origin.strike)", () => {
    const rest = body.slice(body.indexOf("origin.strike.variants[0].roll(") + 40, body.indexOf("origin.strike.variants[0].roll(") + 12000);
    expect(rest).not.toMatch(/origin\.strike/);
    expect(rest).not.toMatch(/origin\.attacker/);
  });
});

describe("combat-spell-executors.mjs rollAndApplyStrikeAtVariantMarked", () => {
  const src = read("combat-spell-executors.mjs");
  const body = src.slice(src.indexOf("async function rollAndApplyStrikeAtVariantMarked"));
  it("calls strikeOrigin once before withCoverBonus, measures cover from origin.attacker and picks the variant on origin.strike", () => {
    const o = body.indexOf("strikeOrigin(");
    expect(o).toBeGreaterThan(-1);
    expect(o).toBeLessThan(body.indexOf("withCoverBonus("));
    expect(body.match(/strikeOrigin\(/g)).toHaveLength(1);
    expect(body).toMatch(/withCoverBonus\(combat, origin\.attacker, target/);
    expect(body).toMatch(/origin\.strike\.variants\[Math\.min\(variantIndex, origin\.strike\.variants\.length - 1\)\]/);
  });
  it("nothing after the variant is picked reads origin", () => {
    const at = body.indexOf("origin.strike.variants[Math.min");
    expect(body.slice(at + 120, at + 12000)).not.toMatch(/origin\./);
  });
});

describe("the new modules", () => {
  it("troop-attacker-segment.mjs is an import-free leaf; troop-strike-origin.mjs imports only troop/cover leaves", () => {
    expect(read("troop-attacker-segment.mjs")).not.toMatch(/^\s*import\s/m);
    const imports = [...read("troop-strike-origin.mjs").matchAll(/^import .* from "(.+)";/gm)].map((m) => m[1]).sort();
    expect(imports).toEqual(["./cover-calc.mjs", "./troop-attacker-segment.mjs", "./troop-cover.mjs", "./troop-reach.mjs", "./troop-segments.mjs"]);
  });
});
