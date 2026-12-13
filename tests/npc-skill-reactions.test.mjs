import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { findBestiaryEntry } from "../scripts/linked-effect.mjs";
import {
  validateSkillReactionTable,
  loadSkillReactionTable,
  skillReactionFor,
  setSkillReactionTable,
  getSkillReactionTable,
  usesLeft,
  spendUse,
} from "../scripts/npc-skill-reactions.mjs";

// #1893: the reviewed luck / reroll / boost table (data/npc-skill-reactions.json), one row per distinct real text,
// pinned by descriptionHash, each carrying its GATE VERDICT (`on` or `off` with a reason).
//
// Gate verdicts (Task 2 Step 1), read from the code that would apply each row. Nothing here was verified with a live
// write; every `on` row rests on code paths other shipped features already use live, and every row the code cannot
// confirm is `off` (fail closed):
//  (a) halfling-luck-thiarvo, halfling-luck-paga, fates-threads: ON. The Check.roll wrapper holds ANY non-quiet roll
//      for the reroll decider (check-roll-intercept.mjs:171-178), on every client, and rolls it twice through
//      rollWithReaction (the path Cat's Luck holds saves with and Rewrite Fate holds skill checks with, #1035/#1117).
//      A module-rolled save (check-roll-install.mjs:103-106, isModuleRollingSave) only stands Cat's Luck down because
//      applySaveReactions owns that registry row; these items are not registry rows, so nothing else answers them and
//      the held roll hands the module's caller the winning roll (the Rewrite Fate precedent, check-roll-install.mjs:98-101).
//      A check with no DC cannot be judged a failure, so it is never rerolled.
//  (b) rewind-fate: OFF. It names attack rolls too, and a held attack roll is two Check.roll calls: pf2e's Check.roll
//      spends a thrown consumable weapon on EVERY call (pf2e.mjs:19465), so a held attack would consume two, and no
//      attack roll has ever been held live. No partial offers (skill checks alone would leave half the text off).
//  (c) nanite-surge, quick-lesson: ON. The GM intercept's CHECK_ROLL_MODIFIERS are pushed on the check before the
//      original runs (check-roll-intercept.mjs:122-128) and StatisticModifier#push recalculates the total that
//      Check.roll rolls (pf2e.mjs:41123, :19345); that is the type-agnostic path #1403's Tail Lash penalty uses, and the
//      reactors' rollers are NPC rolls made on the GM client, where the intercept runs. Nanite Surge's glow is the pack
//      effect itself (TokenLight, 1 round), created through the existing createLinkedEffectOnSelf.
//  (d) indispensable-savvy: OFF. The Deception modifier replaces the check's whole modifier stack for this and every
//      later check of the skill; the stack is not just the skill's own, so the swap cannot be computed exactly, and
//      the per-skill carry state across rolls is not modeled.
//  (e) guidance-through-tales: OFF. It acts after a FAILED skill check; the card-edit path #1392 shipped covers
//      saving-throw cards only (reaction-intercept.mjs interceptSaveMessage), so a skill-check result cannot be changed.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-skill-reactions-slice.json");
const raw = load("data/npc-skill-reactions.json");
const { entries, problems } = validateSkillReactionTable(raw);
const real = (hash) => slice.find((r) => r.descriptionHash === hash && r.system.actionType.value === "reaction");
const asItem = (r, html) => ({ id: `i-${r.descriptionHash}`, type: "action", name: r.name, system: { ...r.system, description: { value: html ?? r.system.description.value } } });
const row = (key) => entries.find((e) => e.key === key);

const ON = ["halfling-luck-thiarvo", "halfling-luck-paga", "fates-threads", "nanite-surge", "quick-lesson"];
const OFF = ["rewind-fate", "indispensable-savvy", "guidance-through-tales"];
const HASHES = {
  "halfling-luck-thiarvo": "1bb5fb130c8e20",
  "halfling-luck-paga": "05fa03a20c3850",
  "fates-threads": "0b659166a16ea6",
  "rewind-fate": "0b259ebc20f4d2",
  "indispensable-savvy": "13a60f3572150a",
  "nanite-surge": "03c5c97d523e06",
  "guidance-through-tales": "1fd850772059d1",
  "quick-lesson": "1615d24ada464d",
};

describe("the shipped table (#1893)", () => {
  it("validates with no problems and holds the eight rows, keyed skill-reaction|<slug>", () => {
    expect(problems).toEqual([]);
    expect(entries.map((e) => e.key.replace("skill-reaction|", "")).sort()).toEqual(Object.keys(HASHES).sort());
    for (const e of entries) expect(e.key).toBe(`skill-reaction|${e.key.split("|")[1]}`);
  });

  it("conforms to its JSON schema", () => {
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/npc-skill-reactions.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });

  it("each row's hash is the real item's, and its fixture is the row's own name and hash", () => {
    for (const [slug, hash] of Object.entries(HASHES)) {
      const e = row(`skill-reaction|${slug}`);
      expect(e.descriptionHash, slug).toBe(hash);
      const item = real(hash);
      expect(item, slug).toBeTruthy();
      expect(item.name).toBe(e.name);
      expect(descriptionHash(item.system.description.value)).toBe(hash);
      expect(e.fixture).toEqual({ name: e.name, descriptionHash: hash });
    }
  });

  it("an on row has no reason and an off row has one; the verdicts are the Task 2 gate's", () => {
    expect(entries.filter((e) => e.status === "on").map((e) => e.key.split("|")[1]).sort()).toEqual([...ON].sort());
    expect(entries.filter((e) => e.status === "off").map((e) => e.key.split("|")[1]).sort()).toEqual([...OFF].sort());
    for (const e of entries) {
      if (e.status === "on") expect(e.reason, e.key).toBeNull();
      else expect(e.reason.length, e.key).toBeGreaterThan(40);
    }
  });

  it("each row's numbers agree with its REAL item text (range, per-day limit, bonus, roll types)", () => {
    for (const [slug, hash] of Object.entries(HASHES)) {
      const e = row(`skill-reaction|${slug}`);
      const item = real(hash);
      const text = item.system.description.value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      const trigger = /Trigger\s*(.*?)(?:Effect|$)/.exec(text)?.[1] ?? text;
      // roll kinds the trigger names
      const named = [/skill check/i.test(trigger) && "skill-check", /saving throw/i.test(trigger) && "saving-throw", /attack( roll)?\b/i.test(trigger) && "attack-roll"].filter(Boolean);
      expect([...e.rollTypes].sort(), slug).toEqual(named.sort());
      // range
      const feet = /within (\d+) feet/.exec(trigger)?.[1];
      expect(e.range?.feet ?? null, slug).toBe(feet ? Number(feet) : null);
      expect(Boolean(e.range?.requires?.includes("sees")), slug).toBe(/\bcan see\b/.test(trigger) || /that they can see/.test(trigger));
      expect(Boolean(e.range?.requires?.includes("hears")), slug).toBe(/can hear/.test(trigger));
      // per-day limit is the item's own frequency
      expect(e.perDay, slug).toBe(item.system.frequency?.per === "day" ? item.system.frequency.max : null);
      // the bonus
      const bonus = /\+(\d+) (status|circumstance) bonus/.exec(text);
      expect(e.bonus ?? null, slug).toEqual(bonus ? { value: Number(bonus[1]), type: bonus[2] } : null);
    }
  });

  it("Nanite Surge's linked glow effect is the real pack entry", () => {
    const e = row("skill-reaction|nanite-surge");
    expect(e.linkedEffect).toMatch(/^Compendium\.pf2e\.bestiary-effects\.Item\.[A-Za-z0-9]{16}$/);
    const index = JSON.parse(readFileSync(`${process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`}/bestiary-effects/effect-nanite-surge-glow.json`, "utf8"));
    expect(index.name).toBe("Effect: Nanite Surge (Glow)");
    expect(e.linkedEffect.endsWith(index._id)).toBe(true);
    // the shared resolver finds it by that id and by the name the item text links
    const packIndex = [{ _id: index._id, name: index.name }, { _id: "AAAAAAAAAAAAAAAA", name: "Other" }];
    expect(findBestiaryEntry(packIndex, e.linkedEffect)?.name).toBe(index.name);
    expect(real(HASHES["nanite-surge"]).system.description.value).toContain("Effect: Nanite Surge (Glow)");
  });
});

describe("validateSkillReactionTable (#1893)", () => {
  const good = entries.find((e) => e.status === "on");
  it("drops an unknown kind, an off row with no reason, an on row with a reason, a bad hash and a duplicate, keeping the rest", () => {
    const res = validateSkillReactionTable({ version: 1, entries: [
      { ...good, key: "skill-reaction|a", kind: "teleport" },
      { ...good, key: "skill-reaction|b", status: "off", reason: null },
      { ...good, key: "skill-reaction|c", reason: "an on row must not carry a reason" },
      { ...good, key: "skill-reaction|d", descriptionHash: "xyz" },
      { ...good, key: "skill-reaction|e" },
      { ...good, key: "skill-reaction|f" },
    ] });
    expect(res.entries.map((e) => e.key)).toEqual(["skill-reaction|e"]);
    for (const k of ["a", "b", "c", "d", "f"]) expect(res.problems.filter((m) => m.includes(`(skill-reaction|${k})`)).length, k).toBeGreaterThan(0);
  });
  it("rejects non-objects", () => {
    expect(validateSkillReactionTable(null).problems.length).toBeGreaterThan(0);
    expect(validateSkillReactionTable({ entries: [1] }).entries).toEqual([]);
  });
});

describe("skillReactionFor over the real items (#1893)", () => {
  setSkillReactionTable(entries);
  it("returns each row for its own real item", () => {
    for (const [slug, hash] of Object.entries(HASHES)) {
      expect(skillReactionFor(asItem(real(hash)))?.key, slug).toBe(`skill-reaction|${slug}`);
    }
  });
  it("a one-word change disables the row, and the other Halfling Luck texts match nothing", () => {
    for (const hash of Object.values(HASHES)) {
      const r = real(hash);
      expect(skillReactionFor(asItem(r, r.system.description.value.replace(/<\/p>\s*$/, " Also this.</p>"))), r.name).toBeNull();
    }
    // the two Halfling Luck texts are two rows: each item finds its OWN, never the other's
    const thiarvo = real(HASHES["halfling-luck-thiarvo"]);
    const paga = real(HASHES["halfling-luck-paga"]);
    expect(skillReactionFor(asItem(thiarvo))?.key).toBe("skill-reaction|halfling-luck-thiarvo");
    expect(skillReactionFor(asItem(paga))?.key).toBe("skill-reaction|halfling-luck-paga");
    // the free-action Halfling Luck items of other creatures (other texts) are not rows
    for (const other of slice.filter((r) => r.name === "Halfling Luck" && r.system.actionType.value === "free")) expect(skillReactionFor(asItem(other))).toBeNull();
  });
  it("the table read is the cached one, and a missing table matches nothing", () => {
    expect(getSkillReactionTable()).toHaveLength(8);
    expect(skillReactionFor(asItem(real(HASHES["nanite-surge"])), [])).toBeNull();
  });
});

describe("usesLeft and spendUse (#1893)", () => {
  const item = (frequency) => ({ system: { frequency }, update: vi.fn(async () => {}) });
  it("reads the item's own frequency: the derived live value, else the compendium shape's max, else unlimited", () => {
    expect(usesLeft(item({ max: 3, per: "day", value: 2 }))).toBe(2); // live (derived) shape
    expect(usesLeft(item({ max: 3, per: "day" }))).toBe(3); // compendium shape: no value yet
    expect(usesLeft(item({ max: 1, per: "day", value: 0 }))).toBe(0);
    expect(usesLeft(item(null))).toBe(Infinity);
    expect(usesLeft(item(undefined))).toBe(Infinity);
    expect(usesLeft({})).toBe(Infinity);
  });
  it("spends one use, never below zero, and leaves an item with no frequency alone", async () => {
    const a = item({ max: 3, per: "day", value: 3 });
    await spendUse(a);
    expect(a.update).toHaveBeenCalledWith({ "system.frequency.value": 2 });
    const b = item({ max: 3, per: "day" });
    await spendUse(b);
    expect(b.update).toHaveBeenCalledWith({ "system.frequency.value": 2 });
    const c = item({ max: 1, per: "day", value: 0 });
    await spendUse(c);
    expect(c.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    const d = item(null);
    await spendUse(d);
    expect(d.update).not.toHaveBeenCalled();
  });
  it("a real Fate's Threads item survives the round trip", async () => {
    const fate = asItem(real(HASHES["fates-threads"]));
    expect(usesLeft(fate)).toBe(3);
    fate.update = vi.fn(async () => {});
    await spendUse(fate);
    expect(fate.update).toHaveBeenCalledWith({ "system.frequency.value": 2 });
  });
});

describe("loading (#1893)", () => {
  it("loads and validates the shipped file, and a failed fetch yields no rows without throwing", async () => {
    setSkillReactionTable(null);
    const realFetch = globalThis.fetch;
    try {
      globalThis.fetch = async () => ({ ok: false, status: 404 });
      expect(await loadSkillReactionTable()).toEqual([]);
      expect(getSkillReactionTable()).toEqual([]);
      globalThis.fetch = async (url) => {
        expect(url).toBe("modules/pf2e-dungeon-crawl/data/npc-skill-reactions.json");
        return { ok: true, json: async () => raw };
      };
      expect((await loadSkillReactionTable()).map((e) => e.key)).toEqual(entries.map((e) => e.key));
    } finally {
      globalThis.fetch = realFetch;
      setSkillReactionTable(entries);
    }
  });
  it("module.mjs loads the table once at ready", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src.match(/import \{ loadSkillReactionTable \} from "\.\/npc-skill-reactions\.mjs";/g) ?? []).toHaveLength(1);
    expect(src.match(/Hooks\.once\("ready", \(\) => loadSkillReactionTable\(\)\);/g) ?? []).toHaveLength(1);
  });
});
