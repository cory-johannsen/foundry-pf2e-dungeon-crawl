import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { parseSaveAbility, npcAbilityExcludesTarget, describeNpcAbility } from "../scripts/npc-ability-parse.mjs";
import { applyOutcomeEffects } from "../scripts/save-outcome-effects.mjs";
import { removeCurse, refreshTokenFilter, applyTokenFilter, clearTokenFilter, findCurses } from "../scripts/curse.mjs";

const MODULE = "pf2e-dungeon-crawl";
const { entries } = JSON.parse(readFileSync(new URL("./fixtures/npc-save-ability-slice.json", import.meta.url), "utf8"));
const owbs = entries.filter((e) => e.name === "Curse of Darkness");

const LIGHT_BLINDNESS = "Compendium.pf2e.bestiary-ability-glossary-srd.Item.I0HYG0ctCLP5JRsW";

describe("Curse of Darkness grammar (#1096)", () => {
  it("covers both Owb texts", () => expect(owbs.map((e) => e.actor).sort()).toEqual(["Owb", "Owb Prophet"]));

  for (const entry of owbs) {
    it(`${entry.actor}: parses to an automatic override with the curse, unlimited, grayscale, 1-minute immunity`, () => {
      const d = parseSaveAbility({ ...entry.item, name: entry.name });
      expect(d.mode).toBe("auto");
      expect(d.family).toBe("override");
      expect(d.save).toBe("fortitude");
      expect(d.immuneSeconds).toBe(60);
      expect(d.shape).toEqual({ rangeFeet: 5 });
      for (const key of ["failure", "criticalFailure"]) {
        expect(d.degrees[key].effects).toEqual([
          {
            kind: "traitCurse",
            grantsItem: { uuid: LIGHT_BLINDNESS, name: "Light Blindness" },
            tokenFilter: "grayscale",
            durationSeconds: null,
            wishIfTargetTrait: "caligni",
          },
        ]);
      }
      expect(d.degrees.success.none).toBe(true);
      expect(d.degrees.criticalSuccess.none).toBe(true);
      expect(describeNpcAbility(d)).toMatch(/Light Blindness.*gray/);
      expect(entry.expected).toBe("auto");
    });
  }

  it("a near-miss text (the ability reworded) is not the reviewed override", () => {
    const e = owbs[0];
    const edited = {
      ...e.item,
      name: e.name,
      system: { ...e.item.system, description: { value: e.item.system.description.value.replace("unlimited duration", "duration of 1 hour") } },
    };
    expect(parseSaveAbility(edited)).toBeNull();
  });

  it("is only offered against a creature taking persistent cold damage", () => {
    const d = parseSaveAbility({ ...owbs[0].item, name: owbs[0].name });
    const burning = { itemTypes: { condition: [{ slug: "persistent-damage", system: { persistent: { damageType: "cold" } } }] } };
    const fireOnly = { itemTypes: { condition: [{ slug: "persistent-damage", system: { persistent: { damageType: "fire" } } }] } };
    expect(npcAbilityExcludesTarget(d, burning)).toBe(false);
    expect(npcAbilityExcludesTarget(d, fireOnly)).toBe(true);
    expect(npcAbilityExcludesTarget(d, { itemTypes: { condition: [] } })).toBe(true);
  });
});

function makeTarget({ traits = [], tokenFlag = vi.fn(async () => {}) } = {}) {
  let n = 0;
  const token = { setFlag: tokenFlag, getFlag: () => null, unsetFlag: vi.fn(async () => {}) };
  const actor = {
    name: "Victim",
    uuid: "Actor.victim",
    traits: new Set(traits),
    itemTypes: { effect: [] },
    items: { get: () => ({}) },
    createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d) => ({ ...d, id: `new-${++n}` }))),
    deleteEmbeddedDocuments: vi.fn(async () => {}),
    getActiveTokens: () => [token],
  };
  return { name: "Victim", actor, token };
}

const effect = JSON.parse(
  JSON.stringify({ kind: "traitCurse", grantsItem: { uuid: LIGHT_BLINDNESS, name: "Light Blindness" }, tokenFilter: "grayscale", durationSeconds: null, wishIfTargetTrait: "caligni" }),
);
const ctxFor = (target, extra = {}) => ({
  combatant: { actor: { uuid: "Actor.owb", level: 7 }, token: { uuid: "Token.owb" } },
  item: { name: "Curse of Darkness", uuid: "Item.cod", img: "icons/x.webp" },
  target,
  dc: 23,
  whisper: vi.fn(),
  fromUuid: async () => ({ toObject: () => ({ _id: "src", name: "Light Blindness", type: "action", system: {}, flags: {} }) }),
  ...extra,
});
const created = (target) => target.actor.createEmbeddedDocuments.mock.calls.map((c) => c[1][0]);

beforeEach(() => {
  globalThis.foundry = { utils: { escapeHTML: (s) => s } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("applying Curse of Darkness (#1096)", () => {
  it("creates an unlimited curse effect, grants Light Blindness (id recorded) and sets the grayscale flag", async () => {
    const target = makeTarget();
    const lines = await applyOutcomeEffects(ctxFor(target), [effect]);
    const [item, curse] = created(target);
    expect(item.name).toBe("Light Blindness");
    expect(item._id).toBeUndefined();
    expect(curse.system.duration).toEqual({ value: -1, unit: "unlimited", expiry: null, sustained: false });
    expect(curse.system.rules).toEqual([]);
    expect(curse.flags[MODULE].agentSelfEffect).toBe(true);
    expect(curse.flags[MODULE].curse).toEqual({
      sourceAbility: "Curse of Darkness",
      counteractLevel: 7,
      counteractDC: 23,
      suppressible: false,
      suppressedUntil: null,
      removableOnlyBy: null,
      grantedItemIds: ["new-1"],
      tokenFilter: "grayscale",
    });
    expect(target.token.setFlag).toHaveBeenCalledWith(MODULE, "tokenFilter", "grayscale");
    expect(lines[0]).toMatch(/cursed \(unlimited\)/);
  });

  it("a caligni victim gets the Wish-only variant; anyone else does not", async () => {
    const caligni = makeTarget({ traits: ["humanoid", "caligni"] });
    await applyOutcomeEffects(ctxFor(caligni), [effect]);
    expect(created(caligni)[1].flags[MODULE].curse.removableOnlyBy).toBe("wish");
    expect(created(caligni)[1].system.description.value).toMatch(/Wish/);
    const human = makeTarget({ traits: ["humanoid", "human"] });
    await applyOutcomeEffects(ctxFor(human), [effect]);
    expect(created(human)[1].flags[MODULE].curse.removableOnlyBy).toBeNull();
  });

  it("an unresolvable Light Blindness still applies the curse and tells the GM", async () => {
    const target = makeTarget();
    const ctx = ctxFor(target, { fromUuid: async () => null });
    const lines = await applyOutcomeEffects(ctx, [effect]);
    expect(created(target)).toHaveLength(1);
    const curse = created(target)[0];
    expect(curse.flags[MODULE].curse.grantedItemIds).toEqual([]);
    expect(ctx.whisper).toHaveBeenCalledWith(expect.stringContaining("could not give"));
    expect(lines[0]).not.toMatch(/FAILED/);
  });

  it("a failing token filter still applies the curse and tells the GM", async () => {
    const target = makeTarget({ tokenFlag: vi.fn(async () => { throw new Error("no canvas"); }) });
    const ctx = ctxFor(target);
    const lines = await applyOutcomeEffects(ctx, [effect]);
    expect(created(target)).toHaveLength(2);
    expect(ctx.whisper).toHaveBeenCalledWith(expect.stringContaining("could not wash"));
    expect(lines[0]).not.toMatch(/FAILED/);
  });

  it("a curse effect that cannot be created takes the granted item back and reports FAILED", async () => {
    const target = makeTarget();
    let call = 0;
    target.actor.createEmbeddedDocuments = vi.fn(async (_t, data) => {
      call += 1;
      if (call === 2) throw new Error("denied");
      return data.map((d) => ({ ...d, id: "new-1" }));
    });
    const lines = await applyOutcomeEffects(ctxFor(target), [effect]);
    expect(target.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["new-1"]);
    expect(lines[0]).toMatch(/FAILED/);
  });

  it("ending the curse removes the granted item and the filter", async () => {
    const target = makeTarget();
    await applyOutcomeEffects(ctxFor(target), [effect]);
    const [, curseSource] = created(target);
    const curseEffect = { id: "eff1", name: curseSource.name, parent: target.actor, flags: curseSource.flags, system: curseSource.system };
    target.actor.itemTypes.effect.push(curseEffect);
    target.token.getFlag = () => "grayscale";
    expect(findCurses(target.actor)).toHaveLength(1);
    expect(await removeCurse(curseEffect, {}, { announce: vi.fn() })).toBe(true);
    expect(target.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["eff1", "new-1"]);
    expect(target.token.unsetFlag).toHaveBeenCalledWith(MODULE, "tokenFilter");
  });
});

describe("token filter (#1096)", () => {
  const makeToken = (flag) => {
    const mesh = { filters: null, tint: 0xffffff };
    return { mesh, document: { getFlag: () => flag } };
  };
  class FakeMatrix {
    desaturate() {
      this.desaturated = true;
    }
  }

  it("adds one desaturating filter for the flag, idempotently, and removes it when the flag clears", () => {
    const token = makeToken("grayscale");
    refreshTokenFilter(token, { ColorMatrixFilter: FakeMatrix });
    refreshTokenFilter(token, { ColorMatrixFilter: FakeMatrix });
    expect(token.mesh.filters).toHaveLength(1);
    expect(token.mesh.filters[0].desaturated).toBe(true);
    token.document.getFlag = () => null;
    refreshTokenFilter(token, { ColorMatrixFilter: FakeMatrix });
    expect(token.mesh.filters).toBeNull();
  });

  it("falls back to the older PIXI.filters namespace, then to a gray tint", () => {
    const old = makeToken("grayscale");
    refreshTokenFilter(old, { filters: { ColorMatrixFilter: FakeMatrix } });
    expect(old.mesh.filters).toHaveLength(1);
    const tint = makeToken("grayscale");
    refreshTokenFilter(tint, {});
    expect(tint.mesh.tint).toBe(0x9a9a9a);
  });

  it("never throws, and set/clear report failures instead of throwing", async () => {
    expect(() => refreshTokenFilter({ get mesh() { throw new Error("x"); } })).not.toThrow();
    expect(await applyTokenFilter({ setFlag: async () => { throw new Error("x"); } })).toBe(false);
    expect(await clearTokenFilter({ getFlag: () => "grayscale", unsetFlag: async () => { throw new Error("x"); } })).toBe(false);
  });
});
