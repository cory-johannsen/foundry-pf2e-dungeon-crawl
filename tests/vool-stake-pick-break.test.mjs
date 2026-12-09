import { describe, it, expect, beforeEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  strikeUsable,
  maybeBreakStakePick,
  handleManualStakePickBreak,
  handleStakePickEffectDeleted,
} from "../scripts/dungeon-combat.mjs";
import { applyStakePickBreak, STAKE_PICK_FLAG, stakePickEntry } from "../scripts/vool-stake-pick.mjs";

const MODULE = "pf2e-dungeon-crawl";
const fixture = JSON.parse(readFileSync("tests/fixtures/vool-stake-pick.json", "utf8"));
const table = JSON.parse(readFileSync("data/vool-stake-pick.json", "utf8"));

/** A Vool whose items keep real flag state, with spied writes. */
function makeVool({ failFlag = false, failCreate = false, broken = false } = {}) {
  const log = { setFlag: 0, create: 0, deleted: [], unset: 0 };
  const effects = [];
  const mk = (src) => {
    const flags = {};
    if (broken && src.type === "weapon") flags[STAKE_PICK_FLAG] = true;
    return {
      ...JSON.parse(JSON.stringify(src)),
      id: src._id,
      flags: { [MODULE]: flags },
      getFlag: (m, k) => (m === MODULE ? flags[k] : undefined),
      setFlag: async (m, k, v) => {
        log.setFlag++;
        if (failFlag) throw new Error("flag write failed");
        flags[k] = v;
        return true;
      },
      unsetFlag: async (m, k) => {
        log.unset++;
        delete flags[k];
      },
    };
  };
  const items = fixture.items.map(mk);
  const actor = {
    id: "vool",
    name: "Vool",
    items,
    createEmbeddedDocuments: async (_t, docs) => {
      log.create++;
      if (failCreate) throw new Error("create failed");
      for (const d of docs) {
        const flags = d.flags?.[MODULE] ?? {};
        const e = { ...d, id: `eff${effects.length}`, flags: { [MODULE]: flags }, getFlag: (m, k) => flags[k] };
        effects.push(e);
        items.push(e);
      }
      return docs;
    },
    deleteEmbeddedDocuments: async (_t, ids) => {
      log.deleted.push(...ids);
      for (const id of ids) {
        const i = items.findIndex((x) => x.id === id);
        if (i >= 0) items.splice(i, 1);
      }
    },
  };
  return { actor, items, effects, log, weapon: items.find((i) => i.type === "weapon"), melee: items.find((i) => i.type === "melee") };
}

const strikeOf = (item) => ({ type: "strike", ready: true, item });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("applyStakePickBreak", () => {
  it("sets the flag on the weapon and its melee Strike and creates one effect", async () => {
    const v = makeVool();
    const entry = stakePickEntry(v.actor, table);
    expect(await applyStakePickBreak({ actor: v.actor, entry }, { table })).toEqual({ applied: true });
    expect(v.weapon.getFlag(MODULE, STAKE_PICK_FLAG)).toBe(true);
    expect(v.melee.getFlag(MODULE, STAKE_PICK_FLAG)).toBe(true);
    expect(v.effects).toHaveLength(1);
    expect(v.effects[0].system.slug).toBe("pf2edc-stake-pick-broken");
  });
  it("a second call writes nothing (no duplicate effect)", async () => {
    const v = makeVool();
    const entry = stakePickEntry(v.actor, table);
    await applyStakePickBreak({ actor: v.actor, entry }, { table });
    const before = { ...v.log };
    expect(await applyStakePickBreak({ actor: v.actor, entry }, { table })).toEqual({ applied: false });
    expect(v.log.setFlag).toBe(before.setFlag);
    expect(v.log.create).toBe(before.create);
  });
  it("two concurrent calls break it once", async () => {
    const v = makeVool();
    const entry = stakePickEntry(v.actor, table);
    await Promise.all([applyStakePickBreak({ actor: v.actor, entry }, { table }), applyStakePickBreak({ actor: v.actor, entry }, { table })]);
    expect(v.effects).toHaveLength(1);
  });
  it("a flag-write failure notes the GM and does not throw or add the effect", async () => {
    const v = makeVool({ failFlag: true });
    const gmNote = vi.fn();
    const entry = stakePickEntry(v.actor, table);
    await expect(applyStakePickBreak({ actor: v.actor, entry }, { table, gmNote })).resolves.toEqual({ applied: false });
    expect(gmNote).toHaveBeenCalledOnce();
    expect(v.effects).toHaveLength(0);
  });
  it("an effect-create failure leaves the flag set and notes the GM", async () => {
    const v = makeVool({ failCreate: true });
    const gmNote = vi.fn();
    const entry = stakePickEntry(v.actor, table);
    await expect(applyStakePickBreak({ actor: v.actor, entry }, { table, gmNote })).resolves.toEqual({ applied: true });
    expect(v.weapon.getFlag(MODULE, STAKE_PICK_FLAG)).toBe(true);
    expect(gmNote).toHaveBeenCalledOnce();
  });
});

describe("strikeUsable (#1249)", () => {
  it("skips the broken pick (melee Strike or weapon item) and keeps other Strikes", () => {
    const v = makeVool({ broken: true });
    expect(strikeUsable(strikeOf(v.weapon))).toBe(false);
    const brokenMelee = { ...v.melee, getFlag: (m, k) => (k === STAKE_PICK_FLAG ? true : undefined) };
    expect(strikeUsable(strikeOf(brokenMelee))).toBe(false);
    expect(strikeUsable(strikeOf({ id: "jaws", slug: "jaws", getFlag: () => undefined }))).toBe(true);
  });
  it("keeps an intact pick usable", () => {
    const v = makeVool();
    expect(strikeUsable(strikeOf(v.melee))).toBe(true);
  });
});

describe("maybeBreakStakePick (module-driven Strike)", () => {
  it("a critical failure with the pick breaks it", async () => {
    const v = makeVool();
    const res = await maybeBreakStakePick(v.actor, v.melee, "criticalFailure", { table });
    expect(res.applied).toBe(true);
    expect(v.effects).toHaveLength(1);
  });
  it("a failure, miss, hit or crit never breaks it", async () => {
    const v = makeVool();
    for (const outcome of ["failure", "success", "criticalSuccess", undefined]) {
      expect((await maybeBreakStakePick(v.actor, v.melee, outcome, { table })).applied).toBe(false);
    }
    expect(v.effects).toHaveLength(0);
  });
  it("another creature's same-named weapon, or drifted text, does nothing", async () => {
    const other = makeVool();
    other.items.splice(other.items.findIndex((i) => i.type === "action" && i.name === "Wooden Stake Pick"), 1);
    expect((await maybeBreakStakePick(other.actor, other.melee, "criticalFailure", { table })).applied).toBe(false);
    const drift = makeVool();
    drift.items.find((i) => i.type === "action" && i.name === "Wooden Stake Pick").system.description.value += " x";
    expect((await maybeBreakStakePick(drift.actor, drift.melee, "criticalFailure", { table })).applied).toBe(false);
  });
  it("another weapon's critical failure on Vool does nothing", async () => {
    const v = makeVool();
    expect((await maybeBreakStakePick(v.actor, { id: "jaws" }, "criticalFailure", { table })).applied).toBe(false);
  });
});

describe("handleManualStakePickBreak (manual attack roll)", () => {
  const msg = (v, outcome, item) => ({
    id: "m1",
    flags: { pf2e: { context: { type: "attack-roll", outcome } } },
    item,
  });
  const deps = (v, over = {}) => ({ table, isActiveGM: () => true, resolveActor: () => v.actor, ...over });

  it("breaks on a critical-failure attack with the pick", async () => {
    const v = makeVool();
    await handleManualStakePickBreak(msg(v, "criticalFailure", v.melee), deps(v));
    expect(v.effects).toHaveLength(1);
  });
  it("ignores a plain failure, another weapon and a non-GM client", async () => {
    const v = makeVool();
    await handleManualStakePickBreak(msg(v, "failure", v.melee), deps(v));
    await handleManualStakePickBreak(msg(v, "criticalFailure", { id: "jaws" }), deps(v));
    await handleManualStakePickBreak(msg(v, "criticalFailure", v.melee), deps(v, { isActiveGM: () => false }));
    expect(v.effects).toHaveLength(0);
  });
  it("ignores non attack-roll messages", async () => {
    const v = makeVool();
    await handleManualStakePickBreak({ flags: { pf2e: { context: { type: "skill-check", outcome: "criticalFailure" } } }, item: v.melee }, deps(v));
    expect(v.effects).toHaveLength(0);
  });
  it("the module Strike and the manual handler seeing one roll break it once", async () => {
    const v = makeVool();
    await Promise.all([
      maybeBreakStakePick(v.actor, v.melee, "criticalFailure", { table }),
      handleManualStakePickBreak(msg(v, "criticalFailure", v.melee), deps(v)),
    ]);
    expect(v.effects).toHaveLength(1);
  });
});

describe("handleStakePickEffectDeleted (a GM deletes the effect)", () => {
  it("clears the flag so the pick is usable again", async () => {
    const v = makeVool();
    await maybeBreakStakePick(v.actor, v.melee, "criticalFailure", { table });
    const effect = v.effects[0];
    v.items.splice(v.items.indexOf(effect), 1);
    await handleStakePickEffectDeleted(effect, { table, isActiveGM: () => true, actorOf: () => v.actor });
    expect(v.weapon.getFlag(MODULE, STAKE_PICK_FLAG)).toBeUndefined();
    expect(v.melee.getFlag(MODULE, STAKE_PICK_FLAG)).toBeUndefined();
    expect(strikeUsable(strikeOf(v.melee))).toBe(true);
  });
  it("ignores other effects and a non-GM client", async () => {
    const v = makeVool({ broken: true });
    await handleStakePickEffectDeleted({ type: "effect", name: "Frightened", getFlag: () => undefined, parent: v.actor }, { table, isActiveGM: () => true, actorOf: () => v.actor });
    expect(v.weapon.getFlag(MODULE, STAKE_PICK_FLAG)).toBe(true);
    const e = { type: "effect", getFlag: (m, k) => (k === "pickBrokenEffect" ? true : undefined), flags: { [MODULE]: { pickBrokenEffect: true } }, parent: v.actor };
    await handleStakePickEffectDeleted(e, { table, isActiveGM: () => false, actorOf: () => v.actor });
    expect(v.weapon.getFlag(MODULE, STAKE_PICK_FLAG)).toBe(true);
  });
});

describe("persistence", () => {
  it("the break effect is not an agent self effect, so the combat-end sweep keeps it", async () => {
    const v = makeVool();
    await maybeBreakStakePick(v.actor, v.melee, "criticalFailure", { table });
    expect(v.effects[0].flags[MODULE].agentSelfEffect).toBeUndefined();
    expect(v.weapon.getFlag(MODULE, STAKE_PICK_FLAG)).toBe(true);
  });
});
