import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyApproximate, restoreFromPlay, REMOVED_FROM_PLAY_FLAG, summarizeSequence, validateSequence } from "../scripts/feat-action-sequences.mjs";
import {
  applyAgentDecision,
  cleanupAgentSelfEffects,
  handleRemovedFromPlayMarkerDeleted,
} from "../scripts/dungeon-combat.mjs";
import { FEAT_ACTION_OVERRIDES } from "../scripts/feat-action-overrides.mjs";
import { resetMythicRefunds } from "../scripts/mythic-points.mjs";
import { installGlobals, makeCombatant, makeCombat, makeStrike, makeWeapon, turnState, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";
import { IMPRISON_FOE_PARAMS } from "./fixtures/sequence-fixture-entries.mjs";

// #1118: approximate results (per-entry opt-in): removeFromPlay hides the
// target token and marks it with a timed effect, restored on expiry, manual
// removal and combat end; gmNote whispers the unmodeled remainder.

const FAILURE = IMPRISON_FOE_PARAMS.steps[0].degrees.failure.approximate;
const NOTE = "Target transported to a cell in the actor's extradimensional dungeon for 1 minute.";

function pureDeps({ hidden = false, createFails = false, hideFails = false } = {}) {
  const token = { uuid: "Scene.s.Token.t1", hidden, update: vi.fn(async (patch) => { if (hideFails) throw new Error("hide failed"); Object.assign(token, patch); }) };
  const markers = [];
  const deps = {
    token,
    markers,
    createMarker: vi.fn(async (spec) => {
      if (createFails) throw new Error("create failed");
      const marker = { id: `m${markers.length + 1}`, spec };
      markers.push(marker);
      return marker;
    }),
    deleteMarker: vi.fn(async (marker) => {
      markers.splice(markers.indexOf(marker), 1);
    }),
    whisper: vi.fn(async () => {}),
    label: "Imprison Foe",
  };
  return deps;
}
const target = { id: "opp", name: "Orc" };
const source = { id: "atk", name: "Archfiend" };

describe("applyApproximate", () => {
  it("removeFromPlay marks the target with the timed effect, then hides its token", async () => {
    const deps = pureDeps();
    const r = await applyApproximate({ approximate: [FAILURE[0]], target: { ...target, token: deps.token }, source, deps });
    expect(r.applied).toBe(true);
    expect(deps.createMarker).toHaveBeenCalledTimes(1);
    expect(deps.createMarker.mock.calls[0][0]).toMatchObject({ durationSeconds: 60, restoreHidden: false });
    expect(deps.token.update).toHaveBeenCalledWith({ hidden: true });
    expect(deps.token.hidden).toBe(true);
    expect(r.text).toMatch(/removed from play/i);
  });

  it("records an already-hidden token so it stays hidden afterwards", async () => {
    const deps = pureDeps({ hidden: true });
    await applyApproximate({ approximate: [FAILURE[0]], target: { ...target, token: deps.token }, source, deps });
    expect(deps.createMarker.mock.calls[0][0].restoreHidden).toBe(true);
    expect(deps.token.update).not.toHaveBeenCalled();
  });

  it("a failed marker leaves the token alone; a failed hide takes the marker back out", async () => {
    const a = pureDeps({ createFails: true });
    const ra = await applyApproximate({ approximate: [FAILURE[0]], target: { ...target, token: a.token }, source, deps: a });
    expect(ra.applied).toBe(false);
    expect(a.token.update).not.toHaveBeenCalled();
    expect(ra.note).toMatch(/by hand/i);

    const b = pureDeps({ hideFails: true });
    const rb = await applyApproximate({ approximate: [FAILURE[0]], target: { ...target, token: b.token }, source, deps: b });
    expect(rb.applied).toBe(false);
    expect(b.deleteMarker).toHaveBeenCalledTimes(1);
    expect(b.markers).toEqual([]);
  });

  it("gmNote whispers the exact text", async () => {
    const deps = pureDeps();
    const r = await applyApproximate({ approximate: { kind: "gmNote", text: NOTE }, target: { ...target, token: deps.token }, source, deps });
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(deps.whisper.mock.calls[0][0]).toContain(NOTE);
    expect(r.applied).toBe(true);
    expect(deps.createMarker).not.toHaveBeenCalled();
  });

  it("applies the whole list (removeFromPlay + gmNote) and never throws on a whisper failure", async () => {
    const deps = pureDeps();
    deps.whisper = vi.fn(async () => { throw new Error("no chat"); });
    const r = await applyApproximate({ approximate: FAILURE, target: { ...target, token: deps.token }, source, deps });
    expect(r.applied).toBe(true);
    expect(r.note).toContain(NOTE);
    expect(deps.token.hidden).toBe(true);
  });

  it("a target without a token cannot be removed from play: reported, not thrown", async () => {
    const deps = pureDeps();
    const r = await applyApproximate({ approximate: [FAILURE[0]], target: { ...target, token: null }, source, deps });
    expect(r.applied).toBe(false);
    expect(r.note).toMatch(/by hand/i);
  });
});

describe("applyApproximate: the stored save (#1855)", () => {
  const WITH_SAVE = [{ kind: "removeFromPlay", durationSeconds: 60, save: { dc: "stored", turnSave: "will" } }];

  it("forwards the DC, the imprisoner and the token's space to createMarker when the entry asks for a stored save", async () => {
    const deps = pureDeps();
    Object.assign(deps.token, { x: 200, y: 300, width: 2, height: 2 });
    await applyApproximate({ approximate: WITH_SAVE, target: { ...target, token: deps.token }, source, deps, dc: 41 });
    expect(deps.createMarker.mock.calls[0][0].extras).toEqual({ dc: 41, imprisonerId: "atk", space: { x: 200, y: 300 } });
  });

  it("sends no extras for an entry without a save marker", async () => {
    const deps = pureDeps();
    await applyApproximate({ approximate: [{ kind: "removeFromPlay", durationSeconds: 60 }], target: { ...target, token: deps.token }, source, deps, dc: 41 });
    expect(deps.createMarker.mock.calls[0][0].extras).toBeUndefined();
  });

  it("validates: a save marker needs dc stored and turnSave will", () => {
    const base = { ...IMPRISON_FOE_PARAMS };
    const withSave = (save) => ({ ...base, steps: [{ ...base.steps[0], degrees: { ...base.steps[0].degrees, failure: { conditions: [], approximate: [{ kind: "removeFromPlay", durationSeconds: 60, save }] } } }] });
    expect(validateSequence(withSave({ dc: "stored", turnSave: "will" }), { slug: "x" }).ok).toBe(true);
    expect(validateSequence(withSave({ dc: 5, turnSave: "will" }), { slug: "x" }).ok).toBe(false);
    expect(validateSequence(withSave({ dc: "stored", turnSave: "fortitude" }), { slug: "x" }).ok).toBe(false);
  });
});

describe("restoreFromPlay", () => {
  const flagFor = (restoreHidden) => ({ restoreHidden, tokenUuid: "Scene.s.Token.t1" });

  it("shows the token again and is idempotent", async () => {
    const token = { hidden: true, update: vi.fn(async (p) => Object.assign(token, p)) };
    const deps = { tokenOf: async () => token, deleteMarkers: vi.fn(async () => {}) };
    expect(await restoreFromPlay("subject", deps, { markers: [flagFor(false)] })).toBe(true);
    expect(token.hidden).toBe(false);
    token.update.mockClear();
    // second call: the token is visible already -- no write, reports false
    expect(await restoreFromPlay("subject", deps, { markers: [flagFor(false)] })).toBe(false);
    expect(token.update).not.toHaveBeenCalled();
  });

  it("with a recorded space it asks deps.placeFree to put the token there before showing it (#1855)", async () => {
    const order = [];
    const token = { hidden: true, update: vi.fn(async (p) => { order.push("show"); Object.assign(token, p); }) };
    const deps = { tokenOf: async () => token, placeFree: vi.fn(async () => { order.push("place"); return { moved: true, note: "the original space was filled" }; }), whisper: vi.fn(async () => {}) };
    const flag = { ...flagFor(false), space: { x: 200, y: 300 } };
    expect(await restoreFromPlay("subject", deps, { markers: [flag] })).toBe(true);
    expect(deps.placeFree).toHaveBeenCalledWith(token, { x: 200, y: 300 });
    expect(order).toEqual(["place", "show"]);
    expect(deps.whisper.mock.calls[0][0]).toMatch(/original space was filled/);
  });

  it("without a recorded space it returns in place and whispers a note (#1855)", async () => {
    const token = { hidden: true, update: vi.fn(async (p) => Object.assign(token, p)) };
    const deps = { tokenOf: async () => token, placeFree: vi.fn(), whisper: vi.fn(async () => {}) };
    expect(await restoreFromPlay("subject", deps, { markers: [flagFor(false)] })).toBe(true);
    expect(deps.placeFree).not.toHaveBeenCalled();
    expect(deps.whisper.mock.calls[0][0]).toMatch(/not recorded/i);
  });

  it("a placement failure still shows the token (#1855)", async () => {
    const token = { hidden: true, update: vi.fn(async (p) => Object.assign(token, p)) };
    const deps = { tokenOf: async () => token, placeFree: vi.fn(async () => { throw new Error("no"); }), whisper: vi.fn(async () => {}) };
    expect(await restoreFromPlay("subject", deps, { markers: [{ ...flagFor(false), space: { x: 1, y: 1 } }] })).toBe(true);
    expect(token.hidden).toBe(false);
  });

  it("a token that was already hidden before stays hidden", async () => {
    const token = { hidden: true, update: vi.fn(async (p) => Object.assign(token, p)) };
    const deps = { tokenOf: async () => token };
    expect(await restoreFromPlay("subject", deps, { markers: [flagFor(true)] })).toBe(false);
    expect(token.hidden).toBe(true);
  });

  it("looks up the markers through deps when none are given, and removes them", async () => {
    const token = { hidden: true, update: vi.fn(async (p) => Object.assign(token, p)) };
    const deps = { tokenOf: async () => token, markers: () => [{ id: "m1", flag: flagFor(false) }], deleteMarkers: vi.fn(async () => {}) };
    expect(await restoreFromPlay("subject", deps)).toBe(true);
    expect(deps.deleteMarkers).toHaveBeenCalledWith("subject", ["m1"]);
  });

  it("logs a failure and returns false instead of throwing", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const token = { hidden: true, update: vi.fn(async () => { throw new Error("denied"); }) };
    expect(await restoreFromPlay("subject", { tokenOf: async () => token }, { markers: [flagFor(false)] })).toBe(false);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("exposes the flag name the marker uses", () => {
    expect(REMOVED_FROM_PLAY_FLAG).toBe("removedFromPlay");
  });
});

describe("summaries mark approximated entries", () => {
  it("names removed-from-play in the vocabulary text", () => {
    expect(summarizeSequence(IMPRISON_FOE_PARAMS, "Ogre", { dc: 41 })).toContain("approximate: removed from play 1 min");
  });
});

// --- through dungeon-combat: Imprison Foe's failure (fixture entry) ----------

const IMPRISON = "fixture-imprison-foe";
function imprisonItem() {
  return {
    id: "if1", slug: IMPRISON, name: "Fixture Imprison Foe", uuid: "Actor.atk.Item.if1", type: "feat", img: "feat.webp",
    system: { actionType: { value: "action" }, actions: { value: 1 }, traits: { value: ["mythic", "teleportation"] }, frequency: null, selfEffect: null, rules: [], description: { value: "<p>Spend 1 Mythic Point.</p>" } },
    flags: { pf2e: { rulesSelections: {} } },
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
  };
}

function setup({ saveOutcome = "failure", foeHidden = false } = {}) {
  const attacker = makeCombatant({ id: "atk", gx: 0, gy: 1, disposition: -1, type: "character", feat: [imprisonItem()] });
  attacker.actor.level = 14;
  attacker.actor.classDC = { dc: { value: 36 } };
  attacker.actor.spellcasting = { contents: [{ statistic: { dc: { value: 41 } } }] };
  attacker.actor.system.resources = { mythicPoints: { value: 3, max: 3 } };
  attacker.actor.update = vi.fn(async (patch) => { attacker.actor.system.resources.mythicPoints.value = patch["system.resources.mythicPoints.value"]; });
  const foe = makeCombatant({ id: "opp", gx: 1, gy: 1, disposition: 1 });
  foe.token.hidden = foeHidden;
  const conditions = [];
  foe.actor.getCondition = (slug) => conditions.find((c) => c.slug === slug) ?? null;
  foe.actor.increaseCondition = vi.fn(async (slug, o) => { conditions.push({ slug, value: o?.value ?? null }); });
  foe.actor.isImmuneTo = vi.fn(() => false);
  foe.actor.armorClass = { value: 18 };
  const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
  foe.actor.saves = { will: { roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(saveOutcome) })) } };
  const created = [];
  foe.actor.itemTypes.effect = created;
  foe.actor.createEmbeddedDocuments = vi.fn(async (_t, [src]) => {
    const doc = { id: `eff${created.length + 1}`, ...src };
    created.push(doc);
    return [doc];
  });
  foe.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    for (const id of ids) created.splice(created.findIndex((e) => e.id === id), 1);
    return [];
  });
  const combat = makeCombat(attacker, [foe], { picks: [{ type: "feat", slug: IMPRISON, targetId: "opp", rationale: "r" }] });
  combat.turns = [attacker, foe];
  for (const c of [attacker, foe]) c.parent = combat;
  combat.setFlag(MODULE_ID, "creatureEvents", { atk: { current: [{ round: 1, index: 0, worldTime: 0, kind: "cast", name: "Fireball", targetIds: ["opp"], damagedIds: ["opp"] }], previous: [], heldHpAtTurnEnd: {} } });
  return { attacker, foe, combat, created };
}

beforeEach(() => {
  installGlobals();
  resetMythicRefunds();
  globalThis.game.settings = { get: () => undefined };
  globalThis.game.users = { activeGM: { isSelf: true } };
  FEAT_ACTION_OVERRIDES.set(IMPRISON, { shape: "sequence", params: IMPRISON_FOE_PARAMS, verifiedText: ["Mythic"] });
  globalThis.fromUuid = vi.fn(async () => null);
});
afterEach(() => FEAT_ACTION_OVERRIDES.delete(IMPRISON));

describe("Imprison Foe failure: removed from play (#1118)", () => {
  it("hides the target token, marks it with an agent-tagged 1-minute effect, whispers the note and spends the point", async () => {
    const { attacker, foe, combat, created } = setup();
    await applyAgentDecision(combat, "atk", "feat:if1:opp", "r");
    expect(foe.token.hidden).toBe(true);
    expect(created).toHaveLength(1);
    const marker = created[0];
    expect(marker.flags[MODULE_ID]).toMatchObject({ agentSelfEffect: true, [REMOVED_FROM_PLAY_FLAG]: { restoreHidden: false, tokenUuid: foe.token.uuid } });
    expect(marker.system.duration).toMatchObject({ value: 1, unit: "minutes" });
    expect(attacker.actor.system.resources.mythicPoints.value).toBe(2);
    const whispers = ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n");
    expect(whispers).toContain("extradimensional dungeon");
  });

  it("the marker stores the Will DC (higher of class and spell DC), the imprisoner and the token's space (#1855)", async () => {
    const { foe, combat, created } = setup();
    foe.token.x = 280;
    foe.token.y = 140;
    await applyAgentDecision(combat, "atk", "feat:if1:opp", "r");
    expect(created[0].flags[MODULE_ID][REMOVED_FROM_PLAY_FLAG]).toMatchObject({ dc: 41, imprisonerId: "atk", space: { x: 280, y: 140 } });
  });

  it("success applies only Stunned 2 and never hides the token", async () => {
    const { foe, combat, created } = setup({ saveOutcome: "success" });
    await applyAgentDecision(combat, "atk", "feat:if1:opp", "r");
    expect(foe.token.hidden).toBe(false);
    expect(created).toHaveLength(0);
    expect(foe.actor.increaseCondition).toHaveBeenCalledWith("stunned", { value: 2 });
  });

  it("the marker's manual removal (or expiry) shows the token again", async () => {
    const { foe, combat, created } = setup();
    await applyAgentDecision(combat, "atk", "feat:if1:opp", "r");
    const marker = created.pop(); // the system deleted the expired / removed effect
    globalThis.fromUuid = vi.fn(async (uuid) => (uuid === foe.token.uuid ? foe.token : null));
    await handleRemovedFromPlayMarkerDeleted(marker);
    expect(foe.token.hidden).toBe(false);
    await handleRemovedFromPlayMarkerDeleted(marker); // idempotent
    expect(foe.token.hidden).toBe(false);
  });

  it("combat end restores the token and removes the marker", async () => {
    const { foe, combat, created } = setup();
    await applyAgentDecision(combat, "atk", "feat:if1:opp", "r");
    expect(foe.token.hidden).toBe(true);
    globalThis.fromUuid = vi.fn(async (uuid) => (uuid === foe.token.uuid ? foe.token : null));
    await cleanupAgentSelfEffects(combat);
    expect(foe.token.hidden).toBe(false);
    expect(created).toHaveLength(0);
  });

  it("a token that was already hidden before stays hidden after the marker goes", async () => {
    const { foe, combat, created } = setup({ foeHidden: true });
    await applyAgentDecision(combat, "atk", "feat:if1:opp", "r");
    expect(created[0].flags[MODULE_ID][REMOVED_FROM_PLAY_FLAG].restoreHidden).toBe(true);
    globalThis.fromUuid = vi.fn(async (uuid) => (uuid === foe.token.uuid ? foe.token : null));
    await cleanupAgentSelfEffects(combat);
    expect(foe.token.hidden).toBe(true);
  });

  it("a hook error is logged and never throws into the combat flow", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    globalThis.fromUuid = vi.fn(async () => { throw new Error("lookup failed"); });
    await expect(handleRemovedFromPlayMarkerDeleted({ flags: { [MODULE_ID]: { [REMOVED_FROM_PLAY_FLAG]: { restoreHidden: false, tokenUuid: "x" } } } })).resolves.toBeUndefined();
    err.mockRestore();
  });

  it("non-GM clients and unrelated items are ignored", async () => {
    globalThis.game.users = { activeGM: { isSelf: false } };
    await handleRemovedFromPlayMarkerDeleted({ flags: { [MODULE_ID]: { [REMOVED_FROM_PLAY_FLAG]: { restoreHidden: false, tokenUuid: "x" } } } });
    expect(globalThis.fromUuid).not.toHaveBeenCalled();
    globalThis.game.users = { activeGM: { isSelf: true } };
    await handleRemovedFromPlayMarkerDeleted({ flags: {} });
    expect(globalThis.fromUuid).not.toHaveBeenCalled();
  });
});

describe("module wiring", () => {
  it("registers the marker-deleted handler on deleteItem", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8")).toContain('Hooks.on("deleteItem", handleRemovedFromPlayMarkerDeleted);');
  });
});
