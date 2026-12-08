// #1805: pf2e 8.7.2 writes an NPC ability's attack modifier as
// @Check[<ability-slug>|against:<defense>]{+N} where older text had
// [[/r 1d20+N #Name]]{+N}. The strike-shape parser must read both. Items are real 8.7.2 text.
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { parseStrikePlusAbility } from "../scripts/npc-strike-shapes.mjs";
import { parseCounteractStats } from "../scripts/counteract.mjs";

const { items, counteractItems } = JSON.parse(readFileSync(new URL("./fixtures/npc-attack-check-8-7-2.json", import.meta.url), "utf8"));
const NEW_RE = /@Check\[([a-z][a-z0-9-]*)\|against:[a-z]+\]\{\+(\d+)\}/g;
/** The same text in the pre-8.7.2 shape. */
const oldShape = (item) => {
  const copy = JSON.parse(JSON.stringify(item));
  copy.system.description.value = copy.system.description.value.replace(NEW_RE, (_m, slug, n) => `[[/r 1d20+${n} #${slug}]]{+${n}}`);
  return copy;
};
const named = (name) => items.filter((i) => i.name === name);

describe("attack modifier as @Check[...|against:...]{+N} (#1805)", () => {
  it("the fixture holds the real 8.7.2 items with the new shape and none of the old", () => {
    expect(items.length).toBeGreaterThanOrEqual(8);
    for (const item of items) {
      const html = item.system.description.value;
      expect(new RegExp(NEW_RE.source).test(html)).toBe(true);
      expect(/\[\[\/r 1d20/.test(html)).toBe(false);
    }
  });

  it("Hurl Net parses as the net strike on the live 8.7.2 text", () => {
    const nets = named("Hurl Net");
    expect(nets).toHaveLength(3);
    for (const item of nets) {
      const parsed = parseStrikePlusAbility(item);
      expect(parsed).not.toBeNull();
      expect(parsed.shape).toBe("strikeWithOnHit");
    }
  });

  it("every live item parses exactly as its pre-8.7.2 twin", () => {
    for (const item of items) {
      expect(parseStrikePlusAbility(item)).toEqual(parseStrikePlusAbility(oldShape(item)));
    }
  });

  it("counteract modifiers are still written [[/r 1d20+N #Counteract]] in 8.7.2 and still read (verified, no change needed)", () => {
    expect(counteractItems.length).toBeGreaterThan(20);
    for (const { name, html } of counteractItems) {
      const { modifier } = parseCounteractStats(html);
      const stated = /\[\[\/r 1d20\s*\+\s*(\d+)/.exec(html)?.[1];
      expect(modifier, name).toBe(Number(stated));
    }
  });

  it("the modifier is read from the check's {+N} label", () => {
    const [bog, grippli] = named("Hurl Net");
    expect(JSON.stringify(parseStrikePlusAbility(bog))).toContain("10");
    expect(JSON.stringify(parseStrikePlusAbility(grippli))).toContain("9");
  });
});
