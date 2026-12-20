import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { computeSelfEffectVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import { handleMountainStanceCard } from "../scripts/mountain-stance.mjs";
import { pickUnarmedStrike, isUnarmedMeleeStrike } from "../scripts/flurry-of-blows-logic.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";

// #2587: the AI is offered Mountain Stance only when unarmored and touching the ground; a player's stance effect is refused when it fails (stance-guard.mjs); the card notes an unreadable value.
// Fixture: the real feat and effect from pf2e 8.7.2.
const REAL = JSON.parse(readFileSync(new URL("./fixtures/mountain-stance-real.json", import.meta.url), "utf8"));
const UUID = REAL.feat.system.selfEffect.uuid;

const featItem = (over = {}) => ({
  id: "ms-id", uuid: "Actor.m.Item.ms-id", slug: "mountain-stance", name: "Mountain Stance", type: "feat",
  system: { ...structuredClone(REAL.feat.system), frequency: null, rules: [] },
  flags: { pf2e: { rulesSelections: {} } },
  getOriginData: () => ({ rollOptions: ["origin:item:mountain-stance"] }),
  ...over,
});
const effectDoc = () => ({ slug: "stance-mountain-stance", system: structuredClone(REAL.effect.system), toObject: () => ({ _id: "src", name: REAL.effect.name, type: "effect", system: { ...structuredClone(REAL.effect.system) } }) });
const monk = ({ worn = null, token = { elevation: 0, movementAction: "walk" }, feat = featItem() } = {}) => ({
  type: "character", getRollOptions: () => [], items: [], conditions: [], wornArmor: worn,
  getActiveTokens: () => (token ? [{ document: token }] : []),
  itemTypes: { action: [], feat: [feat], effect: [], armor: worn ? [worn] : [] },
});
const armor = (category) => ({ type: "armor", slug: "chain-shirt", system: { category, equipped: { carryType: "worn", inSlot: true } } });

beforeEach(() => {
  installGlobals();
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === UUID ? effectDoc() : null));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("computeSelfEffectVocabularyEntries: Mountain Stance (#2587)", () => {
  const names = async (a) => (await computeSelfEffectVocabularyEntries(a, 3)).map((e) => e.slug);
  it("offered when unarmored and on the ground", async () => {
    expect(await names(monk())).toEqual(["mountain-stance"]);
    expect(await names(monk({ worn: armor("unarmored") }))).toEqual(["mountain-stance"]);
  });
  it("not offered when armored, flying, swimming or elevated", async () => {
    expect(await names(monk({ worn: armor("light") }))).toEqual([]);
    expect(await names(monk({ token: { elevation: 0, movementAction: "fly" } }))).toEqual([]);
    expect(await names(monk({ token: { elevation: 0, movementAction: "swim" } }))).toEqual([]);
    expect(await names(monk({ token: { elevation: 15, movementAction: "walk" } }))).toEqual([]);
  });
  it("offered with a note when the ground cannot be read; another stance is not gated", async () => {
    const entries = await computeSelfEffectVocabularyEntries(monk({ token: null }), 3);
    expect(entries.map((e) => e.slug)).toEqual(["mountain-stance"]);
    expect(entries[0].effectSummary).toContain("could not be read");
  });
  it("a drifted feat text turns the additions off: offered as before, even when armored", async () => {
    const drifted = featItem();
    drifted.system.description.value = drifted.system.description.value.replace("avalanche", "landslide");
    expect(await names(monk({ worn: armor("heavy"), feat: drifted }))).toEqual(["mountain-stance"]);
  });
});

describe("handleMountainStanceCard (a player's feat card)", () => {
  const message = (slug = "mountain-stance") => ({ flags: { pf2e: { origin: { type: "feat", rollOptions: [`origin:item:slug:${slug}`] } } }, author: { isSelf: true }, speaker: { actor: "m" } });
  const feat = featItem();
  const deps = (actor) => ({ actorOf: () => actor, post: vi.fn(async () => {}) });
  it("posts a note only when the requirement cannot be read (a failing one is refused by stance-guard.mjs), and stays quiet when it holds", async () => {
    const unreadable = deps(monk({ token: null }));
    await handleMountainStanceCard(message(), unreadable);
    expect(unreadable.post).toHaveBeenCalledTimes(1);
    expect(unreadable.post.mock.calls[0][0]).toContain("could not be read");
    const armored = deps(monk({ worn: armor("heavy") }));
    await handleMountainStanceCard(message(), armored);
    expect(armored.post).not.toHaveBeenCalled();
    const ok = deps(monk());
    await handleMountainStanceCard(message(), ok);
    expect(ok.post).not.toHaveBeenCalled();
  });
  it("ignores another feat's card, a roll, and a card from another user", async () => {
    const d = deps(monk({ worn: armor("heavy") }));
    await handleMountainStanceCard(message("crane-stance"), d);
    await handleMountainStanceCard({ ...message(), flags: { pf2e: { context: { type: "attack-roll" }, origin: message().flags.pf2e.origin } } }, d);
    await handleMountainStanceCard({ ...message(), author: { isSelf: false } }, d);
    expect(d.post).not.toHaveBeenCalled();
    expect(feat.slug).toBe("mountain-stance");
  });
});

describe("Flurry of Blows picker finds the falling-stone Strike (#2587)", () => {
  // Live shape: actor.system.actions entry { type: "strike", ready, item: { system: { category: "unarmed" }, isMelee } }; the Strike rule
  // (category unarmed, replaceAll) makes the falling stone the only melee Strike.
  const fallingStone = { type: "strike", ready: true, totalModifier: 7, item: { slug: "falling-stone", isMelee: true, system: { category: "unarmed" } } };
  it("returns it when it is the only melee Strike and the foe is in reach", () => {
    expect(isUnarmedMeleeStrike(fallingStone)).toBe(true);
    expect(pickUnarmedStrike([fallingStone], 1, { reachOf: () => 1 })).toBe(fallingStone);
    expect(pickUnarmedStrike([fallingStone], 3, { reachOf: () => 1 })).toBe(null);
  });
});
