// #3352 Task 3: the first-attack driver. Items come from the REAL pf2e 8.7.2 packs (tools/lib/pf2e-data-dir.mjs fails loudly otherwise).
// Live shapes (pf2e.mjs RollOptionRuleElement, ActorPF2e#toggleRollOption): `actor.toggleRollOption(domain, option, itemId, value)` finds the
// item-sourced RollOption rule by domain (default `all`), option AND the carrier item's id; an item's `id` is a 16-char string; module effects
// carry `flags["pf2e-dungeon-crawl"] = { agentSelfEffect, markTargetTokenUuid, markedBy }`; `actor.itemTypes.effect` is an Array and `actor.items`
// a Collection (iterable of items); `actor.flags[module]` holds actor flags.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readFirstAttackDocs } from "../tools/audit-first-attack-rows.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  withFirstAttackToggle, markedTargetsOf, setFirstAttackTable, validateFirstAttackTable, USED_FLAG, DESIGNATED_FLAG,
} from "../scripts/first-attack-toggle.mjs";
import { withMarkedToggle } from "../scripts/combat-leaves-2.mjs";

const MODULE = "pf2e-dungeon-crawl";
const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const table = validateFirstAttackTable(JSON.parse(readFileSync(new URL("../data/npc-first-attack-toggles.json", import.meta.url), "utf8"))).entries;
const DOCS = readFirstAttackDocs(check.packsDir);
const real = (name, actorName) => {
  const d = DOCS.find((x) => x.name === actorName);
  return structuredClone(d.items ? d.items.find((i) => i.name === name) : d);
};
const T = "Scene.s.Token.target1";
const OTHER = "Scene.s.Token.other2";

let n = 0;
/** A live-shaped item: id, name, system.description, flags, setFlag. */
function item(source, extra = {}) {
  const it = { ...source, id: `it${String(++n).padStart(14, "0")}`, flags: { ...(source.flags ?? {}) }, ...extra };
  it.setFlag = vi.fn(async (m, k, v) => { it.flags[m] = { ...(it.flags[m] ?? {}), [k]: v }; });
  return it;
}
const markEffect = (markedBy, tokenUuid = T, source = null) => item(source ?? { name: `Effect: ${markedBy}`, type: "effect", system: { description: { value: "" }, rules: [] } }, { flags: { [MODULE]: { agentSelfEffect: true, markTargetTokenUuid: tokenUuid, markedBy } } });

function actorWith({ items = [], effects = [], designated = null } = {}) {
  const on = new Set();
  const calls = [];
  const actor = {
    items,
    itemTypes: { effect: effects },
    flags: designated ? { [MODULE]: { [DESIGNATED_FLAG]: designated } } : {},
    on,
    calls,
    toggleRollOption: vi.fn(async (domain, option, itemId, value) => {
      calls.push([domain, option, itemId, value]);
      const k = `${domain}|${option}|${itemId}`;
      if (value) on.add(k); else on.delete(k);
      return true;
    }),
  };
  return actor;
}
const combatant = (actor) => ({ id: "c-npc", actor, token: { uuid: "Scene.s.Token.npc" } });
const target = (uuid = T) => ({ id: "t1", token: { uuid } });
const combat = (round = 2) => ({ id: "combat1", round });
const flipped = (actor) => actor.calls.filter((c) => c[3] === true).map((c) => `${c[0]}:${c[1]}`).sort();
/** `run` that records which toggles were live while it ran. */
const spy = (actor, result = "success") => { const seen = { during: [] }; const run = vi.fn(async () => { seen.during = [...actor.on]; return result; }); return { run, seen }; };

beforeEach(() => setFirstAttackTable(table));

describe("markedTargetsOf (live shapes)", () => {
  it("reads the module's mark effects (markedBy) and the designatedPrey flag; ignores unmarked or foreign effects", () => {
    const a = actorWith({
      effects: [markEffect("mark-for-death"), item({ name: "Other", type: "effect", system: { rules: [] } }), item({ name: "x", type: "effect", system: { rules: [] } }, { flags: { [MODULE]: { markTargetTokenUuid: T } } })],
      designated: { tokenUuid: OTHER, source: "hunt-prey" },
    });
    expect(markedTargetsOf(a)).toEqual([{ tokenUuid: T, source: "mark-for-death", kind: "effect" }, { tokenUuid: OTHER, source: "hunt-prey", kind: "designated" }]);
    expect(markedTargetsOf(null)).toEqual([]);
    expect(markedTargetsOf({ itemTypes: { effect: [{ get flags() { throw new Error("x"); } }] } })).toEqual([]);
  });
});

describe("Mark for Death (the executioner's own item, the mark effect on it)", () => {
  const make = (round = 2) => {
    const mfd = item(real("Mark for Death", "Executioner"));
    const a = actorWith({ items: [mfd], effects: [markEffect("mark-for-death")] });
    return { a, mfd, c: combatant(a), cb: combat(round) };
  };
  it("flips first-attack on the item's id for the marked target during the Strike and clears it after; a hit spends the round", async () => {
    const { a, mfd, c, cb } = make();
    const { run, seen } = spy(a);
    expect(await withFirstAttackToggle(cb, c, target(), "strike", run, {})).toBe("success");
    expect(seen.during).toEqual([`all|first-attack|${mfd.id}`]);
    expect(a.on.size).toBe(0);
    expect(mfd.setFlag).toHaveBeenCalledWith(MODULE, USED_FLAG, { combatId: "combat1", round: 2 });
  });
  it("a second hit the same round gets no toggle; the next round does", async () => {
    const { a, c, cb } = make();
    await withFirstAttackToggle(cb, c, target(), "strike", async () => "criticalSuccess");
    const second = spy(a);
    await withFirstAttackToggle(cb, c, target(), "strike", second.run);
    expect(second.seen.during).toEqual([]);
    const third = spy(a);
    await withFirstAttackToggle(combat(3), c, target(), "strike", third.run);
    expect(third.seen.during).toHaveLength(1);
  });
  it("a MISS does not spend it (the next Strike still gets it), nor a failed or critically failed one", async () => {
    const { a, mfd, c, cb } = make();
    for (const outcome of ["failure", "criticalFailure", undefined, null]) await withFirstAttackToggle(cb, c, target(), "strike", async () => outcome);
    expect(mfd.setFlag).not.toHaveBeenCalled();
    const next = spy(a);
    await withFirstAttackToggle(cb, c, target(), "strike", next.run);
    expect(next.seen.during).toHaveLength(1);
  });
  it("a throwing roll clears the toggle, spends nothing and rethrows", async () => {
    const { a, mfd, c, cb } = make();
    await expect(withFirstAttackToggle(cb, c, target(), "strike", async () => { throw new Error("roll failed"); })).rejects.toThrow("roll failed");
    expect(a.on.size).toBe(0);
    expect(mfd.setFlag).not.toHaveBeenCalled();
  });
  it("a different target gets no toggle and the roll just runs", async () => {
    const { a, c, cb } = make();
    const { run, seen } = spy(a);
    expect(await withFirstAttackToggle(cb, c, target(OTHER), "strike", run)).toBe("success");
    expect(seen.during).toEqual([]);
    expect(a.calls).toEqual([]);
  });
  it("only Strikes: a Seek against the mark flips nothing (first-attack is a Strike option)", async () => {
    const { a, c, cb } = make();
    await withFirstAttackToggle(cb, c, target(), "seek", async () => "success");
    expect(a.calls).toEqual([]);
  });
  it("without the mark effect (only a designation), Mark for Death's row never applies", async () => {
    const mfd = item(real("Mark for Death", "Executioner"));
    const a = actorWith({ items: [mfd], designated: { tokenUuid: T, source: "hunt-prey" } });
    await withFirstAttackToggle(combat(), combatant(a), target(), "strike", async () => "success");
    expect(a.calls).toEqual([]);
  });
  it("a changed description drops the row", async () => {
    const changed = real("Mark for Death", "Executioner");
    changed.system.description.value += "<p>changed</p>";
    const a = actorWith({ items: [item(changed)], effects: [markEffect("mark-for-death")] });
    await withFirstAttackToggle(combat(), combatant(a), target(), "strike", async () => "success");
    expect(a.calls).toEqual([]);
  });
});

describe("the Hunt Prey family (the designatedPrey flag)", () => {
  it("a Strike on the designated prey flips hunted-prey and first-attack; a Seek or Track flips only hunted-prey", async () => {
    const hp = item(real("Hunt Prey", "Isgeri Slayer"));
    const a = actorWith({ items: [hp], designated: { tokenUuid: T, source: "hunt-prey" } });
    const c = combatant(a);
    const s = spy(a);
    await withFirstAttackToggle(combat(), c, target(), "strike", s.run);
    expect(s.seen.during.sort()).toEqual([`all|first-attack|${hp.id}`, `all|hunted-prey|${hp.id}`]);
    for (const action of ["seek", "track"]) {
      a.calls.length = 0;
      await withFirstAttackToggle(combat(), c, target(), action, async () => "success");
      expect(flipped(a), action).toEqual(["all:hunted-prey"]);
    }
    expect(a.on.size).toBe(0);
  });
  it("a text whose first-attack is in the damage domain flips it there (Athamaru Swab)", async () => {
    const hp = item(real("Hunt Prey", "Athamaru Swab"));
    const a = actorWith({ items: [hp], designated: { tokenUuid: T, source: "hunt-prey" } });
    await withFirstAttackToggle(combat(), combatant(a), target(), "strike", async () => "success");
    expect(flipped(a)).toEqual(["all:hunted-prey", "damage:first-attack"]);
  });
  it("the prey bonus (perAction) flips on every Strike while first-attack is spent after the first hit", async () => {
    const hp = item(real("Hunt Prey", "Isgeri Slayer"));
    const a = actorWith({ items: [hp], designated: { tokenUuid: T, source: "hunt-prey" } });
    const c = combatant(a);
    await withFirstAttackToggle(combat(), c, target(), "strike", async () => "success");
    a.calls.length = 0;
    await withFirstAttackToggle(combat(), c, target(), "strike", async () => "success");
    expect(flipped(a)).toEqual(["all:hunted-prey"]);
  });
  it("a different creature than the designated prey gets nothing; no designation means nothing", async () => {
    const hp = item(real("Hunt Prey", "Isgeri Slayer"));
    const a = actorWith({ items: [hp], designated: { tokenUuid: OTHER, source: "hunt-prey" } });
    await withFirstAttackToggle(combat(), combatant(a), target(), "strike", async () => "success");
    expect(a.calls).toEqual([]);
    const b = actorWith({ items: [item(real("Hunt Prey", "Isgeri Slayer"))] });
    await withFirstAttackToggle(combat(), combatant(b), target(), "strike", async () => "success");
    expect(b.calls).toEqual([]);
  });
  it("a Hunt Prey whose first-hit switch is `precision-edge` (Werebear) flips it in the damage domain and spends it on a hit", async () => {
    const hp = item(real("Hunt Prey", "Werebear"));
    const a = actorWith({ items: [hp], designated: { tokenUuid: T, source: "hunt-prey" } });
    const c = combatant(a);
    await withFirstAttackToggle(combat(), c, target(), "strike", async () => "success");
    expect(flipped(a)).toEqual(["all:hunted-prey", "damage:precision-edge"]);
    a.calls.length = 0;
    await withFirstAttackToggle(combat(), c, target(), "strike", async () => "success");
    expect(flipped(a)).toEqual(["all:hunted-prey"]);
  });
  it("a passive Precision Edge on the designated prey flips its own item's first-attack", async () => {
    const pe = item(real("Precision Edge", "Aspis Veteran Guard"));
    const a = actorWith({ items: [pe], designated: { tokenUuid: T, source: "hunt-prey" } });
    await withFirstAttackToggle(combat(), combatant(a), target(), "strike", async () => "success");
    expect(a.calls[0]).toEqual(["all", "first-attack", pe.id, true]);
  });
  it("a changed description drops only its own row: the other carrier on the same actor still flips", async () => {
    const hp = real("Hunt Prey", "Isgeri Slayer");
    hp.system.description.value += "<p>changed</p>";
    const pe = item(real("Precision Edge", "Aspis Veteran Guard"));
    const a = actorWith({ items: [item(hp), pe], designated: { tokenUuid: T, source: "hunt-prey" } });
    await withFirstAttackToggle(combat(), combatant(a), target(), "strike", async () => "success");
    expect(a.calls.filter((c) => c[3]).map((c) => c[2])).toEqual([pe.id]);
  });
  it("the Hunt Prey effect the marked-target family creates (markedBy hunt-prey / on-the-hunt) is the designation", async () => {
    for (const markedBy of ["hunt-prey", "on-the-hunt"]) {
      const hp = item(real("Hunt Prey", "Isgeri Slayer"));
      const a = actorWith({ items: [hp], effects: [markEffect(markedBy)] });
      await withFirstAttackToggle(combat(), combatant(a), target(), "strike", async () => "success");
      expect(flipped(a), markedBy).toEqual(["all:first-attack", "all:hunted-prey"]);
    }
  });
  it("an effect mark of another ability (markedBy) does not satisfy a designated-prey row", async () => {
    const hp = item(real("Hunt Prey", "Isgeri Slayer"));
    const a = actorWith({ items: [hp], effects: [markEffect("denounce")] });
    await withFirstAttackToggle(combat(), combatant(a), target(), "strike", async () => "success");
    expect(a.calls).toEqual([]);
  });
});

describe("Effect: Hunt Will (the effect is both the mark and the carrier)", () => {
  it("flips target:mark:hunt-will and first-attack on the EFFECT's id", async () => {
    const eff = markEffect("hunt-will", T, real("Effect: Hunt Will", "Effect: Hunt Will"));
    const a = actorWith({ effects: [eff] });
    await withFirstAttackToggle(combat(), combatant(a), target(), "strike", async () => "success");
    expect(flipped(a)).toEqual(["all:first-attack", "all:target:mark:hunt-will"]);
    expect(a.calls.every((c) => c[2] === eff.id)).toBe(true);
    expect(eff.setFlag).toHaveBeenCalledWith(MODULE, USED_FLAG, { combatId: "combat1", round: 2 });
  });
});

describe("a carrier is read from its own place only", () => {
  it("an item-carrier text found among the effects (or an effect-carrier text among the items) is not driven", async () => {
    const mfd = item(real("Mark for Death", "Executioner"));
    const wrong = actorWith({ effects: [mfd, markEffect("mark-for-death")] });
    await withFirstAttackToggle(combat(), combatant(wrong), target(), "strike", async () => "success");
    expect(wrong.calls).toEqual([]);
    const hw = markEffect("hunt-will", T, real("Effect: Hunt Will", "Effect: Hunt Will"));
    const wrong2 = actorWith({ items: [hw], effects: [markEffect("hunt-will")] });
    await withFirstAttackToggle(combat(), combatant(wrong2), target(), "strike", async () => "success");
    expect(wrong2.calls).toEqual([]);
  });
});

describe("failure handling", () => {
  it("a missing toggleRollOption is a GM note and the roll still runs", async () => {
    const mfd = item(real("Mark for Death", "Executioner"));
    const a = actorWith({ items: [mfd], effects: [markEffect("mark-for-death")] });
    delete a.toggleRollOption;
    const gmNote = vi.fn();
    const run = vi.fn(async () => "success");
    expect(await withFirstAttackToggle(combat(), combatant(a), target(), "strike", run, { gmNote })).toBe("success");
    expect(run).toHaveBeenCalledTimes(1);
    expect(gmNote).toHaveBeenCalledTimes(1);
    expect(mfd.setFlag).not.toHaveBeenCalled();
  });
  it("an unreadable actor or no table just runs the roll", async () => {
    const run = vi.fn(async () => "success");
    expect(await withFirstAttackToggle(combat(), { actor: null }, target(), "strike", run)).toBe("success");
    setFirstAttackTable([]);
    const mfd = item(real("Mark for Death", "Executioner"));
    const a = actorWith({ items: [mfd], effects: [markEffect("mark-for-death")] });
    expect(await withFirstAttackToggle(combat(), combatant(a), target(), "strike", run, { table: [] })).toBe("success");
    expect(a.calls).toEqual([]);
  });
  it("a failing used-flag write never breaks the Strike", async () => {
    const mfd = item(real("Mark for Death", "Executioner"));
    mfd.setFlag = vi.fn(async () => { throw new Error("no"); });
    const a = actorWith({ items: [mfd], effects: [markEffect("mark-for-death")] });
    expect(await withFirstAttackToggle(combat(), combatant(a), target(), "strike", async () => "success")).toBe("success");
    expect(a.on.size).toBe(0);
  });
});

describe("withMarkedToggle takes the driver (the Strike and Seek paths in dungeon-combat already call it)", () => {
  it("a Strike through withMarkedToggle flips first-attack and keeps the { result, riders } shape; the older toggles are untouched", async () => {
    const mfd = item(real("Mark for Death", "Executioner"));
    const a = actorWith({ items: [mfd], effects: [markEffect("mark-for-death")] });
    const { run, seen } = spy(a, "success");
    const out = await withMarkedToggle(combat(), combatant(a), target(), "strike", run);
    expect(out).toEqual({ result: "success", riders: [] });
    expect(seen.during).toEqual([`all|first-attack|${mfd.id}`]);
    expect(a.on.size).toBe(0);
  });
  it("a Seek through withMarkedToggle flips the prey bonus of a designated prey", async () => {
    const hp = item(real("Hunt Prey", "Isgeri Slayer"));
    const a = actorWith({ items: [hp], designated: { tokenUuid: T, source: "hunt-prey" } });
    const { run, seen } = spy(a, "ok");
    await withMarkedToggle(combat(), combatant(a), target(), "seek", run);
    expect(seen.during).toEqual([`all|hunted-prey|${hp.id}`]);
  });
  it("a miss through the real path does not spend the first hit; harsh-judgement style effects still pass through", async () => {
    const mfd = item(real("Mark for Death", "Executioner"));
    const a = actorWith({ items: [mfd], effects: [markEffect("mark-for-death")] });
    await withMarkedToggle(combat(), combatant(a), target(), "strike", async () => "failure");
    expect(mfd.setFlag).not.toHaveBeenCalled();
    const plain = actorWith({});
    expect(await withMarkedToggle(combat(), combatant(plain), target(), "strike", async () => "x")).toEqual({ result: "x", riders: [] });
  });
});

describe("source pin", () => {
  it("withMarkedToggle routes its run through withFirstAttackToggle", () => {
    const src = readFileSync(new URL("../scripts/combat-leaves-2.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/withFirstAttackToggle\(combat, combatant, target, action, /);
  });
});

describe("the table is loaded only for an actor that has a mark on the target", () => {
  it("an actor with no marks never fetches the table", async () => {
    setFirstAttackTable(null);
    const fetchMock = vi.fn(async () => { throw new Error("must not fetch"); });
    vi.stubGlobal("fetch", fetchMock);
    const a = actorWith({ items: [item(real("Mark for Death", "Executioner"))] });
    expect(await withFirstAttackToggle(combat(), combatant(a), target(), "strike", async () => "success")).toBe("success");
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
