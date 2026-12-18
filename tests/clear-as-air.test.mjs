/**
 * #2167: Clear as Air -- the pure rules (tier by level, the 10-minute reuse window, what a hostile action does,
 * the effect source). The feat text is the real pf2e 8.7.2 pack item; the Foundry layer is not touched here.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import {
  CLEAR_AS_AIR_SLUG, CLEAR_AS_AIR_HASH, REUSE_WINDOW_SECONDS, INVISIBLE_UUID, CONCEALED_UUID,
  conditionForUse, tierOf, onHostileAction, clearAsAirEffectSource, clearAsAirNote, isReviewedClearAsAir,
} from "../scripts/clear-as-air.mjs";

const data = checkPf2eDataDir();
const FEAT = data.ok ? JSON.parse(readFileSync(`${data.packsDir}/feats/class/kineticist/level-6/clear-as-air.json`, "utf8")) : null;

describe("constants", () => {
  it("pin the slug, the 10-minute window and the system's two condition uuids", () => {
    expect(CLEAR_AS_AIR_SLUG).toBe("clear-as-air");
    expect(REUSE_WINDOW_SECONDS).toBe(600);
    expect(INVISIBLE_UUID).toBe("Compendium.pf2e.conditionitems.Item.zJxUflt9np0q4yML");
    expect(CONCEALED_UUID).toBe("Compendium.pf2e.conditionitems.Item.DmAIPqOBomZ7H95W");
  });
});

describe("conditionForUse: using it again within 10 minutes makes you Concealed instead", () => {
  it("first use (no last use, null, NaN) is invisible", () => {
    for (const lastUse of [undefined, null, Number.NaN, "x"]) expect(conditionForUse({ lastUse, now: 5000 })).toBe("invisible");
  });
  it("inside the window is concealed; exactly 600 s or later is invisible", () => {
    expect(conditionForUse({ lastUse: 1000, now: 1000 })).toBe("concealed");
    expect(conditionForUse({ lastUse: 1000, now: 1599 })).toBe("concealed");
    expect(conditionForUse({ lastUse: 1000, now: 1600 })).toBe("invisible");
    expect(conditionForUse({ lastUse: 1000, now: 1700 })).toBe("invisible");
  });
  it("a last use in the future (the clock was set back) is treated as the window (never grants invisible early)", () => {
    expect(conditionForUse({ lastUse: 2000, now: 1000 })).toBe("concealed");
  });
});

describe("tierOf: the level picks the hostile-action tier", () => {
  it("below 10 ends, 10 to 15 weakens, 16 and up none", () => {
    for (const [level, tier] of [[6, "ends"], [9, "ends"], [10, "weakens"], [15, "weakens"], [16, "none"], [20, "none"]]) expect(tierOf(level), String(level)).toBe(tier);
  });
  it("a non-number level is the base tier (the strictest)", () => {
    expect(tierOf(undefined)).toBe("ends");
    expect(tierOf(Number.NaN)).toBe("ends");
  });
});

describe("onHostileAction", () => {
  it("level 6 ends it whatever the condition", () => {
    expect(onHostileAction({ level: 6, current: "invisible" })).toEqual({ action: "end" });
    expect(onHostileAction({ level: 6, current: "concealed" })).toEqual({ action: "end" });
  });
  it("level 10 replaces an Invisible effect with Concealed and leaves a Concealed one", () => {
    expect(onHostileAction({ level: 10, current: "invisible" })).toEqual({ action: "replaceConcealed" });
    expect(onHostileAction({ level: 15, current: "concealed" })).toEqual({ action: "none" });
  });
  it("level 16 does nothing", () => {
    expect(onHostileAction({ level: 16, current: "invisible" })).toEqual({ action: "none" });
  });
});

describe("clearAsAirEffectSource", () => {
  const base = { condition: "invisible", expiry: "turn-end", level: 6, now: 1234, name: "Clear as Air" };
  it("is a module-built effect with an in-memory GrantItem of the right condition", () => {
    const s = clearAsAirEffectSource(base);
    expect(s).toMatchObject({
      type: "effect", name: "Effect: Clear as Air",
      system: { slug: "effect-clear-as-air", duration: { value: 1, unit: "rounds", expiry: "turn-end", sustained: false }, rules: [{ key: "GrantItem", uuid: INVISIBLE_UUID, inMemoryOnly: true }] },
      flags: { "pf2e-dungeon-crawl": { clearAsAir: { level: 6, appliedWorldTime: 1234, condition: "invisible" } } },
    });
  });
  it("concealed uses the Concealed uuid; the weakened turn-start effect says so", () => {
    expect(clearAsAirEffectSource({ ...base, condition: "concealed" }).system.rules[0].uuid).toBe(CONCEALED_UUID);
    expect(clearAsAirEffectSource({ ...base, condition: "concealed", expiry: "turn-start" }).system.duration.expiry).toBe("turn-start");
  });
  it("is combat-scoped: agent-tagged and ends with the combat (#2878), for both expiries", () => {
    for (const expiry of ["turn-end", "turn-start"]) {
      const s = clearAsAirEffectSource({ ...base, expiry });
      expect(s.flags["pf2e-dungeon-crawl"]).toMatchObject({ agentSelfEffect: true, endsWithCombat: true });
    }
    const s = clearAsAirEffectSource(base);
    expect(s.flags["pf2e-dungeon-crawl"]).toMatchObject({ agentSelfEffect: true, endsWithCombat: true });
  });
});

describe("the reviewed text pin", () => {
  it("names the real hash and the aura note", () => {
    expect(CLEAR_AS_AIR_HASH).toBe("08e33095d4f6be");
    expect(clearAsAirNote()).toContain("kinetic aura");
  });
  it.skipIf(!data.ok)("the real pack text is reviewed; any drift is not", () => {
    const text = FEAT.system.description.value;
    expect(FEAT.system.actions.value).toBe(2);
    expect(isReviewedClearAsAir(text)).toBe(true);
    for (const drifted of [text.replace("10 minutes", "1 minute"), text.replace("Invisible", "Hidden"), text + "<p>You also fly.</p>", text.replace("the end of your next turn", "the end of this turn")]) {
      expect(isReviewedClearAsAir(drifted)).toBe(false);
    }
    expect(isReviewedClearAsAir(null)).toBe(false);
  });
});
