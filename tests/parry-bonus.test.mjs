import { describe, it, expect } from "vitest";
import { parryBonusFor } from "../scripts/parry-bonus.mjs";
import { CHOICE_EFFECT_ALLOWLIST, restrictChoices } from "../scripts/feat-effect-choices.mjs";

// Live shape: a weapon item has a derived `traits` Set and a stored `system.traits.value` Array; `equipped.handsHeld` counts hands.
const weapon = ({ parry = false, hands = 1, usage = "held-in-one-hand", set = true } = {}) => ({
  type: "weapon",
  traits: set ? new Set(parry ? ["parry", "finesse"] : ["finesse"]) : undefined,
  system: { usage: { value: usage }, traits: { value: parry ? ["parry", "finesse"] : ["finesse"] }, equipped: { carryType: "held", handsHeld: hands } },
});
const actorOf = (...items) => ({ items, itemTypes: { weapon: items.filter((i) => i.type === "weapon") } });

describe("parryBonusFor (#3320)", () => {
  it("Extravagant Parry: a free hand gives 2, a parry weapon in a full grip gives 2, two non-parry weapons give 1", () => {
    expect(parryBonusFor(actorOf(weapon()), "extravagant-parry")).toBe(2);
    expect(parryBonusFor(actorOf(weapon({ parry: true, hands: 2, usage: "held-in-two-hands" })), "extravagant-parry")).toBe(2);
    expect(parryBonusFor(actorOf(weapon({ hands: 2, usage: "held-in-two-hands" })), "extravagant-parry")).toBe(1);
    expect(parryBonusFor(actorOf(weapon(), weapon()), "extravagant-parry")).toBe(1);
  });
  it("Twin Parry and Twinned Defense: two non-parry weapons give 1, either parry gives 2 (a free hand does not)", () => {
    for (const feat of ["twin-parry", "twinned-defense"]) {
      expect(parryBonusFor(actorOf(weapon(), weapon()), feat)).toBe(1);
      expect(parryBonusFor(actorOf(weapon(), weapon({ parry: true })), feat)).toBe(2);
      expect(parryBonusFor(actorOf(weapon()), feat)).toBe(1);
    }
  });
  it("reads the traits from the Array alone or the Set alone", () => {
    expect(parryBonusFor(actorOf(weapon({ parry: true, set: false }), weapon()), "twin-parry")).toBe(2);
    const setOnly = weapon({ parry: true });
    delete setOnly.system.traits;
    expect(parryBonusFor(actorOf(setOnly, weapon()), "twin-parry")).toBe(2);
  });
  it("an unreadable actor or an unknown feat gives 1 without throwing", () => {
    expect(parryBonusFor(null, "extravagant-parry")).toBe(1);
    expect(parryBonusFor({}, "extravagant-parry")).toBe(1);
    expect(parryBonusFor({ get items() { throw new Error("boom"); } }, "twin-parry")).toBe(1);
    expect(parryBonusFor(actorOf(weapon({ parry: true })), "dueling-parry")).toBe(1);
  });
});

describe("choicesFrom parryBonus in restrictChoices (#3320)", () => {
  const num = [{ value: 2 }, { value: 1 }];
  const str = [{ value: "no" }, { value: "yes" }];
  it("maps the bonus to each feat's own value shape", () => {
    for (const slug of ["extravagant-parry", "twinned-defense-fighter", "twinned-defense-swashbuckler"]) {
      expect(restrictChoices(num, CHOICE_EFFECT_ALLOWLIST[slug], { parryBonus: 2 }), slug).toEqual([{ value: 2 }]);
      expect(restrictChoices(num, CHOICE_EFFECT_ALLOWLIST[slug], { parryBonus: 1 }), slug).toEqual([{ value: 1 }]);
    }
    expect(restrictChoices(str, CHOICE_EFFECT_ALLOWLIST["twin-parry"], { parryBonus: 2 })).toEqual([{ value: "yes" }]);
    expect(restrictChoices(str, CHOICE_EFFECT_ALLOWLIST["twin-parry"], { parryBonus: 1 })).toEqual([{ value: "no" }]);
  });
  it("without a computed bonus the static fallback (+1) applies; Dueling Parry is unchanged", () => {
    expect(restrictChoices(num, CHOICE_EFFECT_ALLOWLIST["extravagant-parry"], {})).toEqual([{ value: 1 }]);
    expect(restrictChoices(str, CHOICE_EFFECT_ALLOWLIST["twin-parry"], null)).toEqual([{ value: "no" }]);
    expect(CHOICE_EFFECT_ALLOWLIST["dueling-parry"].choicesFrom).toBeUndefined();
    expect(restrictChoices(str, CHOICE_EFFECT_ALLOWLIST["dueling-parry"], { parryBonus: 2 })).toEqual([{ value: "no" }]);
  });
});

// Wiring: the real pack effects offered through choiceSelfEffectEntries (live-shaped actor: getRollOptions an Array).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { choiceSelfEffectEntries } from "../scripts/combat-leaves-2.mjs";

describe("the offer follows the live weapons (#3320)", () => {
  const pf2e = checkPf2eDataDir();
  const packJson = (rel) => JSON.parse(readFileSync(join(pf2e.packsDir, rel), "utf8"));
  const build = async (slug, packFile, items, rollOptions = []) => {
    const actor = { ...actorOf(...items), type: "character", getRollOptions: () => rollOptions };
    const eff = packJson(packFile);
    const item = { id: "i1", slug, name: slug, system: { traits: { value: [] }, frequency: null, actionType: { value: "action" } } };
    const out = await choiceSelfEffectEntries(actor, item, { slug: eff.system?.slug ?? "effect-x", toObject: () => structuredClone(eff) }, CHOICE_EFFECT_ALLOWLIST[slug], { cost: 1, isStance: false });
    return out.map((e) => e.entry.choice.value);
  };
  it.skipIf(pf2e.missing)("Extravagant Parry offers 2 with a free hand and 1 with both hands full of non-parry weapons", async () => {
    expect(await build("extravagant-parry", "feat-effects/effect-extravagant-parry.json", [weapon()])).toEqual([2]);
    expect(await build("extravagant-parry", "feat-effects/effect-extravagant-parry.json", [weapon(), weapon()])).toEqual([1]);
  });
  it.skipIf(pf2e.missing)("Twin Parry offers yes with a parry weapon and no without", async () => {
    const opts = ["weapon-parry"];
    const file = "equipment-effects/effect-parry.json";
    expect(await build("twin-parry", file, [weapon(), weapon({ parry: true })], opts)).toEqual(["yes"]);
    expect(await build("twin-parry", file, [weapon(), weapon()], opts)).toEqual(["no"]);
  });
});

// The executor re-validates the pick against the live weapons (a stale +1 pick while a hand is free creates nothing).
import { installGlobals, makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { executeSelfEffectFeat } from "../scripts/combat-leaves-2.mjs";

describe("executeSelfEffectFeat follows the live weapons (#3320)", () => {
  const pf2e = checkPf2eDataDir();
  it.skipIf(pf2e.missing)("Extravagant Parry: with a free hand the +2 pick creates the effect and the stale +1 pick creates nothing", async () => {
    installGlobals();
    const eff = JSON.parse(readFileSync(join(pf2e.packsDir, "feat-effects/effect-extravagant-parry.json"), "utf8"));
    globalThis.fromUuid = async () => ({ name: eff.name, system: eff.system, toObject: () => ({ _id: "src", name: eff.name, type: "effect", flags: {}, system: { ...structuredClone(eff.system), traits: { value: [] } } }) });
    const item = {
      id: "ep", uuid: "Actor.a.Item.ep", slug: "extravagant-parry", name: "Extravagant Parry", type: "action",
      system: { selfEffect: { uuid: "Compendium.x.effect" }, traits: { value: [] }, frequency: null, rules: [], actionType: { value: "action" } },
      flags: { pf2e: { rulesSelections: {} } }, getOriginData: () => ({ rollOptions: [] }), toMessage: async () => {}, update: async () => {},
    };
    const one = weapon();
    const c = makeCombatant({ id: "sw", gx: 0, gy: 0, disposition: -1, type: "character", action: [item], effect: [] });
    c.actor.getRollOptions = () => [];
    c.actor.items = [item, one];
    const pick = (value) => ({ itemId: "ep", choice: { ruleIndex: 0, value, label: String(value) }, replacesStance: null });
    expect((await executeSelfEffectFeat(c, pick(1))).performed).toBe(false);
    expect(c.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect((await executeSelfEffectFeat(c, pick(2))).performed).toBe(true);
    expect(c.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
});
