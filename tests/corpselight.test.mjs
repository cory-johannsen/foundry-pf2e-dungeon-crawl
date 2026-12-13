// #2301: Claim Corpse (Corpselight, AV book 1). Real pf2e 8.7.2 pack text (tests/fixtures/corpselight-real.json), live-shaped corpse records
// (`size` a short slug, `traits` an Array, times in world seconds) beside the compendium shape.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach } from "vitest";
import Ajv from "ajv";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { validateCorpseTable, corpseEntryFor, descriptorFromCorpseEntry, setCorpseTable } from "../scripts/npc-corpse-table.mjs";
import { corpsesNear } from "../scripts/corpses.mjs";
import {
  isCorpselight, isWispForm, isMerged, chooseClaimEffect, claimWindowOpen, sceneIsSunlit, wispFormAllows, dropWispRestricted, collapseOutcome,
  wispLossFails, WISP_FLAT_DC, CLAIM_WINDOW_SECONDS,
} from "../scripts/corpselight.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const REAL = load("tests/fixtures/corpselight-real.json");
const raw = load("data/npc-corpse-abilities.json");
const MODULE = "pf2e-dungeon-crawl";

const item = (name) => ({ id: `i-${name}`, type: REAL.items[name].type, name, system: structuredClone(REAL.items[name].system) });
const actorWith = (names, { merge = null } = {}) => ({
  id: "cl-actor",
  items: names.map(item),
  getFlag: (m, k) => (m === MODULE && k === "corpselightMerge" ? merge ?? undefined : undefined),
});
const wisp = (over = {}) => actorWith(["Wisp Form", "Claim Corpse", "Death Light"], over);

describe("the table entry (#2301)", () => {
  const { entries, problems } = validateCorpseTable(raw);
  const entry = entries.find((e) => e.key === "claim-corpse");

  it("validates with the shipped table and conforms to the schema", () => {
    expect(problems).toEqual([]);
    expect(entry).toBeTruthy();
    const validate = new Ajv({ allErrors: true }).compile(load("data/schema/npc-corpse-abilities.schema.json"));
    expect(validate(raw), JSON.stringify(validate.errors)).toBe(true);
  });

  it("pins the real Claim Corpse text, and a drifted text drops it", () => {
    expect(descriptionHash(REAL.items["Claim Corpse"].system.description.value)).toBe("009712f552bc1c");
    expect(entry).toMatchObject({ name: "Claim Corpse", descriptionHash: "009712f552bc1c", cost: 1, destroysCorpse: false });
    expect(entry.effect).toMatchObject({ kind: "claim", heal: "3d6" });
    expect(entry.effect.fleshyUuid).toBe("Compendium.pf2e.bestiary-effects.Item.auJ02rr1Jr88oD3Z");
    expect(entry.effect.skeletalUuid).toBe("Compendium.pf2e.bestiary-effects.Item.3np7EyJ8pyrVlpie");
    setCorpseTable(entries);
    expect(corpseEntryFor(item("Claim Corpse"))?.key).toBe("claim-corpse");
    const drifted = item("Claim Corpse");
    drifted.system.description.value = drifted.system.description.value.replace("3d6", "4d6");
    expect(corpseEntryFor(drifted)).toBeNull();
  });

  it("reads a Small or Medium corpse of any age, claimable once per 24 hours by ANY corpselight, adjacent", () => {
    expect(entry.corpse).toMatchObject({ maxAgeSeconds: null, minSize: "sm", maxSize: "med", claimWindowSeconds: 86400, oncePerCorpse: false, allowNonFlesh: true });
    expect(entry.corpse.excludeTraits).toEqual(["construct", "elemental", "incorporeal", "spirit"]); // an undead corpse (a skeleton) counts
  });

  it("becomes a corpseClaim descriptor carrying the heal and both effect uuids", () => {
    const d = descriptorFromCorpseEntry(entry);
    expect(d.family).toBe("corpseClaim");
    expect(d.cost).toBe(1);
    expect(d.params).toEqual({ formula: "3d6", fleshyUuid: entry.effect.fleshyUuid, skeletalUuid: entry.effect.skeletalUuid });
    expect(d.corpse).toMatchObject({ maxAgeSeconds: Infinity, minSize: "sm", maxSize: "med", claimWindowSeconds: 86400, oncePerCorpse: false });
  });

  it("is reached by parseSelfAbility for the real item", () => {
    setCorpseTable(entries);
    expect(parseSelfAbility(item("Claim Corpse"))?.family).toBe("corpseClaim");
  });

  it("rejects a claim entry with a bad formula, a missing uuid or a bad maxSize", () => {
    const bad = (patch) => validateCorpseTable({ version: 1, entries: [{ ...entry, ...patch }] }).entries.length;
    expect(bad({})).toBe(1);
    expect(bad({ effect: { ...entry.effect, heal: "lots" } })).toBe(0);
    expect(bad({ effect: { ...entry.effect, fleshyUuid: "nope" } })).toBe(0);
    expect(bad({ effect: { kind: "claim", heal: "3d6", fleshyUuid: entry.effect.fleshyUuid } })).toBe(0);
    expect(bad({ corpse: { ...entry.corpse, maxSize: "giant" } })).toBe(0);
    expect(bad({ corpse: { ...entry.corpse, claimWindowSeconds: -1 } })).toBe(0);
  });
});

describe("corpsesNear maxSize and the claim window (#2301)", () => {
  const MODULE_ID = MODULE;
  const tok = (id, x, record) => ({ id, x, y: 0, width: 1, height: 1, getFlag: (m, k) => (m === MODULE_ID && k === "corpse" ? record : undefined) });
  const rec = (size, extra = {}) => ({ diedAtWorldTime: 1000, size, traits: ["humanoid"], consumedBy: [], name: "x", ...extra });
  const from = { x: 0, y: 0, width: 1, height: 1 };
  const near = (tokens, opts = {}) => corpsesNear(tokens, from, { adjacent: true, now: 5000, ...opts }).map((c) => c.tokenId);

  it("maxSize keeps that size and smaller; an unknown-size record never passes", () => {
    const tokens = [tok("tiny", 100, rec("tiny")), tok("sm", 100, rec("sm")), tok("med", 100, rec("med")), tok("lg", 100, rec("lg")), tok("huge", 100, rec("huge")), tok("none", 100, rec(null))];
    expect(near(tokens, { maxSize: "med" }).sort()).toEqual(["med", "sm", "tiny"]);
    expect(near(tokens, { minSize: "sm", maxSize: "med" }).sort()).toEqual(["med", "sm"]);
    expect(near(tokens).sort()).toEqual(["huge", "lg", "med", "none", "sm", "tiny"]);
  });

  it("claimWindowSeconds refuses a corpse claimed inside the window by anyone, and allows one never claimed or claimed earlier", () => {
    const tokens = [
      tok("never", 100, rec("med")),
      tok("hour", 100, rec("med", { claimedByCorpselightAt: 5000 - 3600 })),
      tok("exact", 100, rec("med", { claimedByCorpselightAt: 5000 - 86400 })),
      tok("old", 100, rec("med", { claimedByCorpselightAt: 5000 - 90000 })),
    ];
    expect(near(tokens, { claimWindowSeconds: CLAIM_WINDOW_SECONDS }).sort()).toEqual(["exact", "never", "old"]);
    expect(near(tokens).sort()).toEqual(["exact", "hour", "never", "old"]); // no window requested: as before
  });
});

describe("claim effect, window and sunlight (#2301)", () => {
  it("chooseClaimEffect: skeletal for a skeleton trait or name, fleshy otherwise", () => {
    expect(chooseClaimEffect({ traits: ["undead", "skeleton"], name: "Guard" })).toBe("skeletal");
    expect(chooseClaimEffect({ traits: ["undead"], name: "Skeleton Guard" })).toBe("skeletal");
    expect(chooseClaimEffect({ traits: [], name: "Skeletal Champion" })).toBe("skeletal");
    expect(chooseClaimEffect({ traits: ["humanoid"], name: "Goblin" })).toBe("fleshy");
    expect(chooseClaimEffect({})).toBe("fleshy");
  });

  it("claimWindowOpen: never claimed, 1 hour ago, exactly 24 hours and 25 hours", () => {
    expect(claimWindowOpen({}, 100000)).toBe(true);
    expect(claimWindowOpen({ claimedByCorpselightAt: 100000 - 3600 }, 100000)).toBe(false);
    expect(claimWindowOpen({ claimedByCorpselightAt: 100000 - 86400 }, 100000)).toBe(true);
    expect(claimWindowOpen({ claimedByCorpselightAt: 100000 - 90000 }, 100000)).toBe(true);
    expect(claimWindowOpen({ claimedByCorpselightAt: 100000 }, undefined)).toBe(false); // no clock: never claim
  });

  it("sceneIsSunlit: globally lit at the scene's own darkness is sunlit, a dark scene is not, none is unknown", () => {
    const env = (enabled, darknessLevel, min = 0, max = 0.749) => ({ environment: { darknessLevel, globalLight: { enabled, darkness: { min, max } } } });
    expect(sceneIsSunlit(env(true, 0))).toBe(true); // the live shape of the Lobby scene
    expect(sceneIsSunlit(env(true, 0.9))).toBe(false); // darker than the global light reaches
    expect(sceneIsSunlit(env(false, 0))).toBe(false);
    expect(sceneIsSunlit({})).toBeNull();
    expect(sceneIsSunlit(null)).toBeNull();
    expect(sceneIsSunlit({ environment: {} })).toBeNull();
  });
});

describe("wisp form and the merge (#2301)", () => {
  it("isCorpselight needs the pinned Wisp Form item; a changed text is not one", () => {
    expect(isCorpselight(wisp())).toBe(true);
    expect(isCorpselight(actorWith(["Claim Corpse"]))).toBe(false);
    const drifted = wisp();
    drifted.items.find((i) => i.name === "Wisp Form").system.description.value += " (house rule)";
    expect(isCorpselight(drifted)).toBe(false);
  });

  it("is in wisp form without a merge flag, and merged with one", () => {
    expect(isWispForm(wisp())).toBe(true);
    expect(isMerged(wisp())).toBe(false);
    const merge = { corpseTokenId: "t1", effectKind: "fleshy", effectItemId: "e1", claimedAt: 10 };
    expect(isWispForm(wisp({ merge }))).toBe(false);
    expect(isMerged(wisp({ merge }))).toBe(true);
    expect(isWispForm(actorWith(["Claim Corpse"]))).toBe(false); // not a corpselight at all
  });

  it("reads the merge flag through actor.flags when there is no getFlag", () => {
    const a = { items: [item("Wisp Form")], flags: { [MODULE]: { corpselightMerge: { corpseTokenId: "t1" } } } };
    expect(isMerged(a)).toBe(true);
  });

  it("collapseOutcome is 1 HP and the effect to remove for a merged actor, and null otherwise", () => {
    const merge = { corpseTokenId: "t1", effectKind: "skeletal", effectItemId: "e9", claimedAt: 10 };
    expect(collapseOutcome(wisp({ merge }))).toEqual({ hp: 1, effectItemId: "e9", corpseTokenId: "t1" });
    expect(collapseOutcome(wisp())).toBeNull();
  });

  it("the wisp's end-of-turn flat check is DC 16: below fails, 16 and above passes", () => {
    expect(WISP_FLAT_DC).toBe(16);
    expect(wispLossFails(15)).toBe(true);
    expect(wispLossFails(16)).toBe(false);
    expect(wispLossFails(20)).toBe(false);
    expect(wispLossFails(NaN)).toBe(false); // an unreadable roll costs nothing
  });
});

describe("wispFormAllows (#2301): only Claim Corpse and Fly", () => {
  const claim = { type: "npcSelf", family: "corpseClaim", name: "Claim Corpse" };
  it("accepts Claim Corpse, a Stride-as-Fly move and End Turn", () => {
    expect(wispFormAllows(claim)).toBe(true);
    expect(wispFormAllows({ type: "stride", posture: "approach" })).toBe(true);
    expect(wispFormAllows({ type: "endTurn" })).toBe(true);
  });
  it("refuses a Strike, Death Light, a Seek and other self abilities", () => {
    expect(wispFormAllows({ type: "strike", actionSlug: "jaws" })).toBe(false);
    expect(wispFormAllows({ type: "npcAbility", name: "Death Light" })).toBe(false);
    expect(wispFormAllows({ type: "seek" })).toBe(false);
    expect(wispFormAllows({ type: "npcSelf", family: "selfHeal" })).toBe(false);
    expect(wispFormAllows({ type: "npcMove", kind: "teleport" })).toBe(false);
  });
  it("dropWispRestricted filters only a wisp-form corpselight, and returns the same array otherwise", () => {
    const list = [claim, { type: "strike" }, { type: "stride" }, { type: "endTurn" }];
    expect(dropWispRestricted(list, wisp()).map((c) => c.type)).toEqual(["npcSelf", "stride", "endTurn"]);
    const merged = wisp({ merge: { corpseTokenId: "t1", effectItemId: "e1" } });
    expect(dropWispRestricted(list, merged)).toBe(list);
    expect(dropWispRestricted(list, { items: [] })).toBe(list);
  });
});
