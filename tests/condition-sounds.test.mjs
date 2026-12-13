// #2235: the createItem handler that plays a condition's sound slot. Pure deps are injected; no Foundry, no audio.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { conditionSlotFor, shouldPlayConditionSound, handleConditionCreatedSound, resetConditionSoundDedupe } from "../scripts/condition-sounds.mjs";

const SCENE = "scene1";
/** Live shape: a prepared condition has item.slug set (getter of system.slug); the compendium shape has system.slug null. */
const cond = ({ name = "Prone", slug, sysSlug, type = "condition", actor } = {}) => ({
  type,
  name,
  slug,
  system: { slug: sysSlug ?? null },
  parent: actor === undefined ? linked() : actor,
});
/** A linked actor: getActiveTokens() returns an ARRAY of Token objects (each with scene.id). */
const linked = (sceneIds = [SCENE]) => ({ getActiveTokens: () => sceneIds.map((id) => ({ scene: { id } })) });
/** An unlinked token's synthetic actor: no tokens through getActiveTokens, but actor.token is a TokenDocument (parent = scene). */
const unlinked = (sceneId = SCENE) => ({ getActiveTokens: () => [], token: { parent: { id: sceneId } } });

const base = (over = {}) => ({ isActiveGM: true, ready: true, viewedSceneId: SCENE, now: 1000, last: new Map(), ...over });

describe("conditionSlotFor", () => {
  it("reads the live item.slug", () => expect(conditionSlotFor(cond({ slug: "prone" }))).toBe("condition.prone"));
  it("falls back to system.slug", () => expect(conditionSlotFor(cond({ sysSlug: "off-guard" }))).toBe("condition.off-guard"));
  it("compendium shape: system.slug null and a name falls back to the sluggified name", () => {
    expect(conditionSlotFor(cond({ name: "Off-Guard" }))).toBe("condition.off-guard");
    expect(conditionSlotFor(cond({ name: "Persistent Damage" }))).toBe("condition.persistent-damage");
  });
  it("ignores a non-condition item and a condition with no slot", () => {
    expect(conditionSlotFor(cond({ type: "effect", name: "Prone" }))).toBeNull();
    expect(conditionSlotFor(cond({ name: "Not A Condition" }))).toBeNull();
    expect(conditionSlotFor(null)).toBeNull();
  });
});

describe("shouldPlayConditionSound", () => {
  const item = cond({ slug: "prone" });
  it("plays for an active GM, ready, with a token on the viewed scene", () => expect(shouldPlayConditionSound({ item, ...base() })).toBe(true));
  it("a linked actor with tokens only on another scene is silent", () => {
    expect(shouldPlayConditionSound({ item: cond({ slug: "prone", actor: linked(["other"]) }), ...base() })).toBe(false);
  });
  it("an unlinked token's synthetic actor counts through actor.token", () => {
    expect(shouldPlayConditionSound({ item: cond({ slug: "prone", actor: unlinked() }), ...base() })).toBe(true);
    expect(shouldPlayConditionSound({ item: cond({ slug: "prone", actor: unlinked("other") }), ...base() })).toBe(false);
  });
  it("accepts TokenDocuments (parent.id) from getActiveTokens(false, true)", () => {
    const actor = { getActiveTokens: () => [{ parent: { id: SCENE } }] };
    expect(shouldPlayConditionSound({ item: cond({ slug: "prone", actor }), ...base() })).toBe(true);
  });
  it("no parent, a world item or an actor with no token is silent (sidebar import or duplicate)", () => {
    expect(shouldPlayConditionSound({ item: cond({ slug: "prone", actor: null }), ...base() })).toBe(false);
    expect(shouldPlayConditionSound({ item: cond({ slug: "prone", actor: { getActiveTokens: () => [] } }), ...base() })).toBe(false);
  });
  it("a non-GM or non-active GM client is silent; not ready is silent; no viewed scene is silent", () => {
    expect(shouldPlayConditionSound({ item, ...base({ isActiveGM: false }) })).toBe(false);
    expect(shouldPlayConditionSound({ item, ...base({ ready: false }) })).toBe(false);
    expect(shouldPlayConditionSound({ item, ...base({ viewedSceneId: undefined }) })).toBe(false);
  });
  it("a non-condition item is silent", () => expect(shouldPlayConditionSound({ item: cond({ type: "effect", slug: "prone" }), ...base() })).toBe(false));
  it("500 ms per-slot dedupe: within the window false, after it true, other slugs independent", () => {
    const last = new Map([["condition.prone", 1000]]);
    expect(shouldPlayConditionSound({ item, ...base({ last, now: 1499 }) })).toBe(false);
    expect(shouldPlayConditionSound({ item, ...base({ last, now: 1500 }) })).toBe(true);
    expect(shouldPlayConditionSound({ item: cond({ slug: "blinded" }), ...base({ last, now: 1100 }) })).toBe(true);
  });
});

describe("handleConditionCreatedSound", () => {
  let play, log;
  beforeEach(() => {
    resetConditionSoundDedupe();
    play = vi.fn();
    log = vi.fn();
  });
  const deps = (over = {}) => ({ play, log, isActiveGM: true, ready: true, viewedSceneId: SCENE, now: 1000, ...over });

  it("a first application plays the slot once", () => {
    handleConditionCreatedSound(cond({ slug: "prone" }), deps());
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith("condition.prone");
  });
  it("a second createItem of the same slug within 500 ms plays nothing, after 500 ms plays again", () => {
    handleConditionCreatedSound(cond({ slug: "prone" }), deps({ now: 1000 }));
    handleConditionCreatedSound(cond({ slug: "prone" }), deps({ now: 1400 }));
    expect(play).toHaveBeenCalledTimes(1);
    handleConditionCreatedSound(cond({ slug: "prone" }), deps({ now: 1500 }));
    expect(play).toHaveBeenCalledTimes(2);
  });
  it("six tokens in one tick play once; different slugs in the same tick each play", () => {
    for (let i = 0; i < 6; i++) handleConditionCreatedSound(cond({ slug: "frightened" }), deps());
    expect(play).toHaveBeenCalledTimes(1);
    handleConditionCreatedSound(cond({ slug: "blinded" }), deps());
    handleConditionCreatedSound(cond({ slug: "prone" }), deps());
    expect(play).toHaveBeenCalledTimes(3);
  });
  it("a non-condition item, an actor-less item, a non-GM client and not ready are silent", () => {
    handleConditionCreatedSound(cond({ type: "weapon", slug: "prone" }), deps());
    handleConditionCreatedSound(cond({ slug: "prone", actor: null }), deps());
    handleConditionCreatedSound(cond({ slug: "prone" }), deps({ isActiveGM: false }));
    handleConditionCreatedSound(cond({ slug: "prone" }), deps({ ready: false }));
    expect(play).not.toHaveBeenCalled();
  });
  it("a system-applied (null system.slug, by name) and an unlinked-token condition both play", () => {
    handleConditionCreatedSound(cond({ name: "Off-Guard" }), deps());
    handleConditionCreatedSound(cond({ slug: "blinded", actor: unlinked() }), deps());
    expect(play.mock.calls.map((c) => c[0])).toEqual(["condition.off-guard", "condition.blinded"]);
  });
  it("a throwing sound is logged once and the handler returns; an async rejection is logged too", async () => {
    play.mockImplementation(() => {
      throw new Error("boom");
    });
    expect(() => handleConditionCreatedSound(cond({ slug: "prone" }), deps())).not.toThrow();
    expect(log).toHaveBeenCalledTimes(1);
    play.mockImplementation(() => Promise.reject(new Error("later")));
    handleConditionCreatedSound(cond({ slug: "blinded" }), deps());
    await new Promise((r) => setTimeout(r, 0));
    expect(log).toHaveBeenCalledTimes(2);
  });
  it("a throwing deps lookup (game not there) never throws", () => {
    expect(() => handleConditionCreatedSound(cond({ slug: "prone" }), { play, log, get isActiveGM() { throw new Error("x"); } })).not.toThrow();
  });
});

describe("module.mjs wiring (source shape)", () => {
  const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
  it("registers exactly one createItem listener for condition sounds", () => {
    expect(src.match(/Hooks\.on\("createItem",\s*\(item\) => handleConditionCreatedSound\(item\)\)/g)?.length).toBe(1);
    expect(src).toMatch(/import \{[^}]*handleConditionCreatedSound[^}]*\} from "\.\/condition-sounds\.mjs"/);
  });
});
