import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { validateAttachTable } from "../scripts/npc-attach.mjs";
import { attachOf, setAttach, markDrained } from "../scripts/attach-record.mjs";
import { escapeAttachCandidates, executeAttachEscape, handleAttachEscape } from "../scripts/attach-rider.mjs";
import { buildNpcSummonVocabulary, buildNpcSummonCandidates } from "../scripts/npc-summon-vocabulary.mjs";
import { makeCombatant, makeCombat, recorderDeps } from "./helpers/attach-fixture.mjs";

// #2738 Task 2: the host's Escape. An AI host gets the escapeAttach candidate (one per attacher; a player character none); success ends the
// attach with NO bleed (even when drained); a player host's Escape card is read by handleAttachEscape.
void validateAttachTable;
function world({ hostType = "npc", hasPlayerOwner = false } = {}) {
  const bug = makeCombatant({ id: "bug", gx: 2, gy: 2, size: "tiny" });
  const bee = makeCombatant({ id: "bee", gx: 2, gy: 3, size: "tiny" });
  const host = makeCombatant({ id: "host", gx: 3, gy: 2, size: "lg", type: hostType, hasPlayerOwner });
  const combat = makeCombat([bug, bee, host]);
  combat.scene.id = "scene-1";
  const { deps, calls } = recorderDeps(combat);
  return { bug, bee, host, combat, deps, calls };
}
beforeEach(() => { globalThis.game = { users: { activeGM: { isSelf: true } }, combats: { contents: [] }, messages: { contents: [] } }; });
afterEach(() => { delete globalThis.game; });

describe("escapeAttachCandidates", () => {
  it("an AI host gets one candidate per attacher: the attacher's Athletics DC, or the entry's own 19", async () => {
    const w = world();
    await setAttach(w.combat, w.bug, w.host, { bleedOnEnd: true });
    await setAttach(w.combat, w.bee, w.host, { escapeDc: 19, offGuard: "both", bleedOnEnd: false });
    const found = escapeAttachCandidates(w.host, { combat: w.combat });
    expect(found.map((c) => [c.type, c.attackerId, c.dc, c.cost]).sort()).toEqual([["escapeAttach", "bee", 19, 1], ["escapeAttach", "bug", 14, 1]]);
  });
  it("none for a player character, a player-owned actor, a creature nothing is attached to, a defeated attacher or an unreadable DC", async () => {
    const pc = world({ hostType: "character" });
    await setAttach(pc.combat, pc.bug, pc.host, {});
    expect(escapeAttachCandidates(pc.host, { combat: pc.combat })).toEqual([]);
    const owned = world({ hasPlayerOwner: true });
    await setAttach(owned.combat, owned.bug, owned.host, {});
    expect(escapeAttachCandidates(owned.host, { combat: owned.combat })).toEqual([]);
    const clear = world();
    expect(escapeAttachCandidates(clear.host, { combat: clear.combat })).toEqual([]);
    const dead = world();
    await setAttach(dead.combat, dead.bug, dead.host, {});
    dead.bug.isDefeated = true;
    expect(escapeAttachCandidates(dead.host, { combat: dead.combat })).toEqual([]);
    const noDc = world();
    await setAttach(noDc.combat, noDc.bug, noDc.host, {});
    noDc.bug.actor.skills = {};
    expect(escapeAttachCandidates(noDc.host, { combat: noDc.combat })).toEqual([]);
  });
  it("the candidate survives the real vocabulary: a pick by type and slug yields it with its own id", async () => {
    const w = world();
    await setAttach(w.combat, w.bug, w.host, {});
    const [entry] = escapeAttachCandidates(w.host, { combat: w.combat });
    const vocabulary = buildNpcSummonVocabulary({ npcSummonEntries: [{ ...entry, itemId: null }] });
    const [c] = buildNpcSummonCandidates({ npcSummonVocabulary: vocabulary, picks: [{ type: "escapeAttach", slug: entry.slug }] });
    expect(c).toMatchObject({ type: "escapeAttach", id: "escapeAttach:bug", attackerId: "bug", dc: 14 });
  });
});

describe("executeAttachEscape", () => {
  it("rolls the better of Athletics and Acrobatics against the DC; a success ends the attach and causes no bleed, even for a drained attacher", async () => {
    const w = world();
    await setAttach(w.combat, w.bug, w.host, { bleedOnEnd: true });
    await markDrained(w.combat, "bug");
    w.deps.rollSkill = vi.fn(async () => "success");
    w.host.actor.skills = { athletics: { mod: 3 }, acrobatics: { mod: 8 } };
    const r = await executeAttachEscape(w.combat, w.host, { attackerId: "bug" }, w.deps);
    expect(r).toMatchObject({ performed: true, freed: true });
    expect(w.deps.rollSkill).toHaveBeenCalledWith(w.host, "acrobatics", 14);
    expect(attachOf(w.combat, "bug")).toBeNull();
    expect(w.calls.bleeds).toEqual([]);
  });
  it("the Bee Borer's Escape is DC 19", async () => {
    const w = world();
    await setAttach(w.combat, w.bee, w.host, { escapeDc: 19, offGuard: "both", bleedOnEnd: false });
    w.deps.rollSkill = vi.fn(async () => "criticalSuccess");
    await executeAttachEscape(w.combat, w.host, { attackerId: "bee" }, w.deps);
    expect(w.deps.rollSkill).toHaveBeenCalledWith(w.host, expect.any(String), 19);
    expect(attachOf(w.combat, "bee")).toBeNull();
  });
  it("a failure leaves the attach standing", async () => {
    const w = world();
    await setAttach(w.combat, w.bug, w.host, {});
    w.deps.rollSkill = async () => "failure";
    expect(await executeAttachEscape(w.combat, w.host, { attackerId: "bug" }, w.deps)).toMatchObject({ performed: true, freed: false });
    expect(attachOf(w.combat, "bug")).not.toBeNull();
  });
  it("is not performed when the record is gone, or belongs to another host", async () => {
    const w = world();
    expect(await executeAttachEscape(w.combat, w.host, { attackerId: "bug" }, w.deps)).toEqual({ performed: false });
    await setAttach(w.combat, w.bug, w.bee, {});
    expect(await executeAttachEscape(w.combat, w.host, { attackerId: "bug" }, w.deps)).toEqual({ performed: false });
  });
});

describe("handleAttachEscape (a player host's Escape card)", () => {
  const card = (host, over = {}) => ({ id: `m-${Math.random()}`, speaker: { scene: "scene-1", token: host.tokenId }, flags: { pf2e: { context: { type: "skill-check", options: ["action:escape", "skill:athletics"], outcome: "success", ...over } } } });
  async function pcWorld() {
    const w = world({ hostType: "character" });
    await setAttach(w.combat, w.bug, w.host, { bleedOnEnd: true });
    await markDrained(w.combat, "bug");
    globalThis.game.combats.contents = [w.combat];
    return w;
  }
  it.each(["success", "criticalSuccess"])("a %s Escape card from the host ends the attach with no bleed", async (outcome) => {
    const w = await pcWorld();
    await handleAttachEscape(card(w.host, { outcome }), w.deps);
    expect(attachOf(w.combat, "bug")).toBeNull();
    expect(w.calls.bleeds).toEqual([]);
  });
  it("a failure, a critical failure, a non-Escape check, an attack roll or an unrelated roller does not", async () => {
    const w = await pcWorld();
    await handleAttachEscape(card(w.host, { outcome: "failure" }), w.deps);
    await handleAttachEscape(card(w.host, { outcome: "criticalFailure" }), w.deps);
    await handleAttachEscape(card(w.host, { options: ["skill:athletics"] }), w.deps);
    await handleAttachEscape(card(w.host, { type: "attack-roll" }), w.deps);
    await handleAttachEscape(card(w.bee), w.deps);
    expect(attachOf(w.combat, "bug")).not.toBeNull();
  });
  // #3154 (refs #3135): an unlinked host's Escape (or a base-actor roll from a script) carries speaker.actor and no speaker.token.
  it.each([[{ scene: "scene-1", token: null }], [{ scene: "scene-1" }]])("an unlinked host's Escape card with speaker %j ends the attach", async (extra) => {
    const w = await pcWorld();
    const m = card(w.host);
    m.speaker = { ...extra, actor: w.host.actor.id, alias: "host" };
    await handleAttachEscape(m, w.deps);
    expect(attachOf(w.combat, "bug")).toBeNull();
  });
  it("a token that matches nothing, two combatants of the host's actor, or no actor do not end an attach", async () => {
    const w = await pcWorld();
    for (const speaker of [{ scene: "scene-1", actor: w.host.actor.id, token: "elsewhere" }, { scene: "scene-1" }, { scene: "scene-1", actor: null, token: null }]) {
      const m = card(w.host);
      m.speaker = speaker;
      await handleAttachEscape(m, w.deps);
    }
    const twin = makeCombatant({ id: "twin", gx: 6, gy: 6, type: "character" });
    twin.actor.id = w.host.actor.id;
    w.combat.combatants.add(twin);
    const m = card(w.host);
    m.speaker = { scene: "scene-1", actor: w.host.actor.id };
    await handleAttachEscape(m, w.deps);
    expect(attachOf(w.combat, "bug")).not.toBeNull();
  });
  it("a card is handled once, and a non-GM client ignores it", async () => {
    const w = await pcWorld();
    await setAttach(w.combat, w.bee, w.host, {});
    const m = card(w.host);
    m.id = "same";
    await handleAttachEscape(m, w.deps);
    await handleAttachEscape(m, w.deps);
    expect(attachOf(w.combat, "bee")).not.toBeNull(); // only one of the two attachers ended
    globalThis.game.users.activeGM.isSelf = false;
    await handleAttachEscape(card(w.host), w.deps);
    expect(attachOf(w.combat, "bee")).not.toBeNull();
  });
});
