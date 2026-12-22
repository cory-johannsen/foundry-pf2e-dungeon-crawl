import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import {
  loadAfflictionTable, resolveAffliction, resolveAfflictionForItem, matchesSourceItem, applyExposure, enterStage, onAfflictionTurn, findAfflictions, MODULE_ID,
} from "../scripts/afflictions.mjs";
import { isConditionLocked } from "../scripts/unveil-secret.mjs";

// #3562: variant resolution by item text, onset dice, lock lists. Live shape: the creature's own action item (`system.description.value` is the pack html),
// a marker effect carrying `flags[MODULE].affliction`; compendium shape: the table's `reviewed.sourceText` (the same html).
const raw = JSON.parse(readFileSync(new URL("../data/npc-afflictions.json", import.meta.url), "utf8"));
const table = loadAfflictionTable(raw, { hashOf: descriptionHash });
const row = (slug) => table.entries.get(slug);
const html = (slug) => row(slug).reviewed.sourceText;

describe("resolveAfflictionForItem (#3562)", () => {
  it("every row loads and filth fever has one row per DC variant", () => {
    expect(table.disabled).toEqual([]);
    const filth = [...table.entries.values()].filter((d) => d.name === "Filth Fever");
    expect(filth.map((d) => `${d.slug}:${d.save.dc}`).sort()).toEqual(["filth-fever-dc14:14", "filth-fever-dc19:19", "filth-fever-dc20-day:20", "filth-fever-dc20:20", "filth-fever-dc25:25"]);
  });
  it("a live item with the DC 14 text resolves to the DC 14 row, the DC 25 text to the DC 25 row, never the first filth-fever row", () => {
    expect(resolveAfflictionForItem("Filth Fever", html("filth-fever-dc14"), table, descriptionHash).slug).toBe("filth-fever-dc14");
    expect(resolveAfflictionForItem("Filth Fever", html("filth-fever-dc25"), table, descriptionHash).slug).toBe("filth-fever-dc25");
    expect(resolveAfflictionForItem("Filth Fever", html("filth-fever-dc20-day"), table, descriptionHash).slug).toBe("filth-fever-dc20-day");
  });
  it("a pinned alternate wording (another creature's DC 14 and DC 20 text) resolves to the same row", () => {
    for (const slug of ["filth-fever-dc14", "filth-fever-dc20"]) {
      const alt = row(slug).reviewed.alternates[0];
      expect(alt.sourceText).not.toBe(html(slug));
      expect(resolveAfflictionForItem("Filth Fever", alt.sourceText, table, descriptionHash).slug).toBe(slug);
      expect(matchesSourceItem(row(slug), alt.sourceText, { hashOf: descriptionHash })).toBe(true);
    }
  });
  it("a changed text with the shared name resolves to nothing (no wrong DC); a name that one entry owns still resolves", () => {
    expect(resolveAfflictionForItem("Filth Fever", `${html("filth-fever-dc14")}<p>changed</p>`, table, descriptionHash)).toBeNull();
    expect(resolveAfflictionForItem("Filth Fever", null, table, descriptionHash)).toBeNull();
    expect(resolveAfflictionForItem("Befouled Body", "<p>other</p>", table, descriptionHash).slug).toBe("befouled-body");
    expect(resolveAfflictionForItem("Jungle Drake Venom", null, table, descriptionHash).slug).toBe("jungle-drake-venom");
  });
  it("resolveAffliction: a bare ambiguous name is null, an exact slug resolves", () => {
    expect(resolveAffliction("Filth Fever", table)).toBeNull();
    expect(resolveAffliction("filth-fever-dc19", table).slug).toBe("filth-fever-dc19");
  });
  it("an alternate whose text no longer hashes disables the whole entry", () => {
    const bad = structuredClone(raw.find((d) => d.slug === "filth-fever-dc14"));
    bad.reviewed.alternates[0].sourceText += "<p>x</p>";
    expect(loadAfflictionTable([bad], { hashOf: descriptionHash }).disabled.map((d) => d.slug)).toEqual(["filth-fever-dc14"]);
  });
});

function fakeEffect(data) {
  const e = {
    id: `e${Math.random().toString(36).slice(2, 8)}`, name: data.name, type: "effect", flags: structuredClone(data.flags ?? {}), system: structuredClone(data.system ?? {}),
    update: vi.fn(async (u) => {
      for (const [k, v] of Object.entries(u)) {
        if (k === "name") e.name = v;
        else if (k.startsWith("flags.")) { const [, mod, key] = k.split("."); e.flags[mod] ??= {}; e.flags[mod][key] = structuredClone(v); }
        else if (k === "system.description.value") e.system.description = { value: v };
      }
    }),
  };
  return e;
}
function setup({ degree = "failure", dice = 2, sourceHtml = null, sourceName = "Filth Fever" } = {}) {
  const actor = {
    name: "Victim", uuid: "Actor.v", items: [], system: { attributes: { immunities: [] } },
    get itemTypes() { return { effect: actor.items.filter((i) => i.type === "effect") }; },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => { const made = docs.map(fakeEffect); actor.items.push(...made); return made; }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => { actor.items = actor.items.filter((i) => !ids.includes(i.id)); }),
  };
  const target = { name: "Victim", actor, token: { id: "t1" } };
  const rolls = [];
  const deps = {
    table, hashOf: descriptionHash, worldTime: () => 1000, round: () => 2,
    rollSave: vi.fn(async () => degree), rollDice: vi.fn(async (f) => { rolls.push(f); return dice; }),
    applyCondition: vi.fn(async () => true), removeCondition: vi.fn(async () => {}), applyDamage: vi.fn(async () => {}),
    post: vi.fn(async () => {}), whisper: vi.fn(async () => {}), killTarget: vi.fn(async () => "defeated"),
  };
  const source = { name: "Rat", token: { id: "src" }, actor: { items: sourceHtml ? [{ name: sourceName, system: { description: { value: sourceHtml } } }] : [] } };
  return { actor, target, deps, rolls, ctx: { combatant: source, item: { name: sourceName }, target, afflictions: deps } };
}
const expose = (name) => ({ kind: "expose", affliction: name, source: "sourceItem", saveOnExposure: true });
const rec = (actor) => findAfflictions(actor)[0].flags[MODULE_ID].affliction;

describe("applyExposure picks the variant from the source item (#3562)", () => {
  it("a creature carrying the DC 14 text exposes the target to the DC 14 row and the save uses DC 14", async () => {
    const s = setup({ sourceHtml: html("filth-fever-dc14") });
    await applyExposure(s.ctx, expose("filth fever"));
    expect(rec(s.actor).slug).toBe("filth-fever-dc14");
    expect(s.deps.rollSave.mock.calls[0][1].save.dc).toBe(14);
  });
  it("a creature carrying the DC 25 text exposes to DC 25", async () => {
    const s = setup({ sourceHtml: html("filth-fever-dc25") });
    await applyExposure(s.ctx, expose("Filth Fever"));
    expect(s.deps.rollSave.mock.calls[0][1].save.dc).toBe(25);
  });
  it("a creature whose filth fever text changed, or with no such item, applies nothing and says to apply by hand", async () => {
    for (const sourceHtml of [`${html("filth-fever-dc14")}<p>edited</p>`, null]) {
      const s = setup({ sourceHtml });
      await expect(applyExposure(s.ctx, expose("filth fever"))).rejects.toThrow();
      expect(s.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
      expect(s.deps.whisper).toHaveBeenCalled();
    }
  });
  it("a table slug (a reviewed ability row) still resolves exactly", async () => {
    const s = setup();
    await applyExposure(s.ctx, expose("filth-fever-dc19"));
    expect(rec(s.actor).slug).toBe("filth-fever-dc19");
  });
});

describe("onset dice, dice stage and day stages (#3562)", () => {
  it("Befouled Body's 1d4 days onset rolls once, holds stage 0 with onsetUntil set, and starts stage 1 when it passes", async () => {
    const s = setup({ dice: 3, sourceHtml: html("befouled-body"), sourceName: "Befouled Body" });
    await applyExposure(s.ctx, expose("befouled body"));
    expect(s.rolls).toEqual(["1d4"]);
    expect(rec(s.actor)).toMatchObject({ slug: "befouled-body", stage: 0, pending: false, onsetUntil: 1000 + 3 * 86400, onsetStage: 1 });
    s.deps.worldTime = () => 1000 + 3 * 86400 - 1;
    await onAfflictionTurn({}, s.target, s.deps);
    expect(rec(s.actor).stage).toBe(0);
    s.deps.worldTime = () => 1000 + 3 * 86400;
    await onAfflictionTurn({}, s.target, s.deps);
    expect(rec(s.actor)).toMatchObject({ stage: 1, afflictedAt: 1000 + 3 * 86400 });
    expect(s.rolls).toEqual(["1d4"]);
  });
  it("an onset roll that cannot be read whispers the GM and starts the stage now", async () => {
    const s = setup({ sourceHtml: html("befouled-body"), sourceName: "Befouled Body" });
    s.deps.rollDice = vi.fn(async () => NaN);
    await applyExposure(s.ctx, expose("befouled body"));
    expect(rec(s.actor)).toMatchObject({ stage: 1 });
    expect(s.deps.whisper.mock.calls.flat().join()).toMatch(/onset/);
  });
  it("a filth-fever stage 1 (1d4 hours) rolls its dice once and a 1-day stage saves after 86400 s, not before", async () => {
    const s = setup({ dice: 3, sourceHtml: html("filth-fever-dc20"), sourceName: "Filth Fever" });
    await applyExposure(s.ctx, expose("filth fever"));
    expect(rec(s.actor)).toMatchObject({ slug: "filth-fever-dc20", stage: 1, stageDuration: 3 * 3600 });
    expect(s.rolls).toEqual(["1d4"]);
    await enterStage(s.target, findAfflictions(s.actor)[0], 2, s.deps);
    expect(rec(s.actor)).toMatchObject({ stage: 2, lastSaveAt: 1000 });
    expect(rec(s.actor).stageDuration).toBeUndefined();
    s.deps.rollSave.mockClear();
    s.deps.worldTime = () => 1000 + 86399;
    await onAfflictionTurn({}, s.target, s.deps);
    expect(s.deps.rollSave).not.toHaveBeenCalled();
    s.deps.worldTime = () => 1000 + 86400;
    await onAfflictionTurn({}, s.target, s.deps);
    expect(s.deps.rollSave).toHaveBeenCalledTimes(1);
  });
  it("the Injured Weak Otyugh variant's stage 1 is a fixed day with no dice", async () => {
    const s = setup({ sourceHtml: html("filth-fever-dc20-day") });
    await applyExposure(s.ctx, expose("filth fever"));
    expect(rec(s.actor)).toMatchObject({ slug: "filth-fever-dc20-day", stage: 1 });
    expect(s.rolls).toEqual([]);
    expect(row("filth-fever-dc20-day").stages[0].duration).toBe(86400);
  });
  it("a stage 5 death outcome runs through killTarget", async () => {
    const s = setup({ sourceHtml: html("filth-fever-dc14") });
    await applyExposure(s.ctx, expose("filth fever"));
    await enterStage(s.target, findAfflictions(s.actor)[0], 5, s.deps);
    expect(s.deps.killTarget).toHaveBeenCalledTimes(1);
  });
});

describe("rejected definitions (#3562)", () => {
  const vargouille = () => structuredClone(raw.find((d) => d.slug === "vargouilles-kiss"));
  const reasons = (d) => loadAfflictionTable([d], { hashOf: descriptionHash }).disabled.map((x) => x.reason);
  it("onsetDice: a bad formula and onset plus onsetDice", () => {
    const a = structuredClone(raw.find((d) => d.slug === "befouled-body"));
    a.onsetDice.formula = "d4";
    expect(reasons(a).join()).toMatch(/onsetDice/);
    const b = structuredClone(raw.find((d) => d.slug === "befouled-body"));
    b.onset = 60;
    expect(reasons(b).join()).toMatch(/both onset and onsetDice/);
  });
  it("lockedConditions: naming a condition the stage does not list, an empty list, and both lock forms", () => {
    const a = vargouille();
    a.stages[3].lockedConditions = ["stupefied", "paralyzed"];
    expect(reasons(a).join()).toMatch(/lockedConditions/);
    const b = vargouille();
    b.stages[3].lockedConditions = [];
    expect(reasons(b).join()).toMatch(/lockedConditions/);
    const c = vargouille();
    c.stages[3].lockedCondition = "unconscious";
    expect(reasons(c).join()).toMatch(/both lockedCondition and lockedConditions/);
  });
  it("haltedBy: an unknown kind and a magicalLight without a rank", () => {
    const a = vargouille();
    a.haltedBy = [{ kind: "moonlight" }];
    expect(reasons(a).join()).toMatch(/haltedBy/);
    const b = vargouille();
    b.haltedBy = [{ kind: "magicalLight" }];
    expect(reasons(b).join()).toMatch(/minRank/);
  });
});

describe("lockedConditions at stage 4 (#3562)", () => {
  it("a stage 4 Vargouille's Kiss victim has both stupefied and unconscious locked; stage 3 locks only stupefied; stage 2 only sickened", async () => {
    const s = setup({ sourceHtml: html("vargouilles-kiss"), sourceName: "Vargouille's Kiss", degree: "criticalFailure" });
    await applyExposure(s.ctx, expose("vargouille's kiss"));
    const marker = () => findAfflictions(s.actor)[0];
    expect(rec(s.actor).stage).toBe(2);
    expect(isConditionLocked(s.actor, "sickened")).toBe(true);
    expect(isConditionLocked(s.actor, "stupefied")).toBe(false);
    await enterStage(s.target, marker(), 3, s.deps);
    expect(isConditionLocked(s.actor, "stupefied")).toBe(true);
    expect(isConditionLocked(s.actor, "unconscious")).toBe(false);
    await enterStage(s.target, marker(), 4, s.deps);
    expect(rec(s.actor).lockedConditions).toEqual(["stupefied", "unconscious"]);
    expect(rec(s.actor).lockedCondition).toBeUndefined();
    expect(isConditionLocked(s.actor, "stupefied")).toBe(true);
    expect(isConditionLocked(s.actor, "unconscious")).toBe(true);
    expect(isConditionLocked(s.actor, "sickened")).toBe(false);
    await enterStage(s.target, marker(), 3, s.deps); // a lowering save: the list is dropped with the stage
    expect(rec(s.actor).lockedConditions).toBeUndefined();
    expect(rec(s.actor).lockedCondition).toBe("stupefied");
  });
});
