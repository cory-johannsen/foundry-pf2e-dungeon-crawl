// #4306: module.api.testing.runCandidate. Live shapes: scene.getFlag("pf2e-dungeon-crawl", "holdAi" | "scratch") (scratch = { runId, createdAt, actorIds }), scene named "zz...",
// `combat.combatants` a Collection-like with `.contents`, `game.messages` a Collection-like of { id, content, whisper: [userIds] } (a GM whisper has a non-empty whisper array),
// the pending turn `{ combatantId, candidates: [{ id, type, summary, name? }] }` as getPendingAgentTurn builds it.
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createRunCandidateApi, MAX_NOTES } from "../scripts/scratch-run-candidate.mjs";

const MODULE = "pf2e-dungeon-crawl";
const scene = (over = {}) => {
  const flags = { holdAi: true, scratch: { runId: "r", createdAt: 1, actorIds: ["a1"] }, ...(over.flags ?? {}) };
  return { id: "sc1", name: over.name ?? "zz-scratch", getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), tiles: [], tokens: [] };
};
const npc = (id = "k1", actorId = "a1", actor = {}) => ({ id, name: `N-${id}`, isDefeated: false, token: { id: `t-${id}` }, getFlag: () => undefined, actor: { id: actorId, type: "npc", hasPlayerOwner: false, ...actor } });
const CANDIDATES = [
  { id: "npcAbility:chorus", type: "npcAbility", name: "Frightful Chorus", summary: "Frightful Chorus (2 actions): will DC 20" },
  { id: "strike:claw", type: "strike", summary: "Claw: strike pc" },
  { id: "strike:claw2", type: "strike", summary: "Claw: strike npc2" },
  { id: "endTurn", type: "endTurn", summary: "End turn" },
];

function world({ sc = scene(), current = npc(), candidates = CANDIDATES } = {}) {
  const combat = { id: "cb1", round: 3, turn: 1, scene: sc, combatants: { contents: [current] }, combatant: current };
  const messages = { contents: [{ id: "m0", content: "old", whisper: [] }] };
  const settings = { get: vi.fn(), set: vi.fn() };
  globalThis.game = { combats: { get: (id) => (id === "cb1" ? combat : undefined) }, messages, settings };
  const getPending = vi.fn(async () => ({ combatantId: current.id, candidates }));
  const apply = vi.fn(async () => {
    messages.contents.push({ id: "m1", content: "<p>Public <b>card</b></p>", whisper: [] }, { id: "m2", content: "<p>GM <em>only</em> &amp; note</p><p>line two</p>", whisper: ["gm1"] });
    return { combatantId: current.id, candidates: [] };
  });
  const deps = { isGm: () => true, getPending, apply, messages: () => messages.contents };
  return { combat, messages, settings, getPending, apply, deps, api: createRunCandidateApi(deps) };
}

describe("guards refuse before getPending or apply is called", () => {
  const cases = [
    ["not the GM", (w) => { w.deps.isGm = () => false; }, /GM/],
    ["no such combat", () => { globalThis.game.combats.get = () => undefined; }, /no combat/],
    ["no holdAi", (w) => { w.combat.scene = scene({ flags: { holdAi: false } }); }, /holdAi/],
    ["a real-play scene", (w) => { w.combat.scene = scene({ flags: { encounterScene: true } }); }, /real-play/],
    ["a scene not named zz", (w) => { w.combat.scene = scene({ name: "Dungeon" }); }, /zz/],
    ["a combatantId that is not the current combatant", (w) => { w.opts = { combatantId: "other" }; }, /current combatant/],
    ["no current combatant", (w) => { w.combat.combatant = null; }, /current combatant/],
    ["an actor not in scratch.actorIds", (w) => { w.combat.combatant.actor.id = "real"; }, /scratch/],
    ["a character", (w) => { w.combat.combatant.actor.type = "character"; }, /character|Party/],
    ["a Party member", (w) => { w.combat.combatant.actor.type = "party"; }, /character|Party/],
    ["a player-owned actor", (w) => { w.combat.combatant.actor.hasPlayerOwner = true; }, /player/],
  ];
  for (const [name, mutate, re] of cases) {
    it(`${name}`, async () => {
      const w = world();
      mutate(w);
      const api = createRunCandidateApi(w.deps);
      const opts = { candidateId: "strike:claw", ...(w.opts ?? {}) };
      await expect(api.runCandidate("cb1", opts)).rejects.toThrow(/nothing run/);
      await expect(api.runCandidate("cb1", opts)).rejects.toThrow(re);
      expect(w.getPending).not.toHaveBeenCalled();
      expect(w.apply).not.toHaveBeenCalled();
      expect(w.settings.set).not.toHaveBeenCalled();
    });
  }
  it("a call already in flight is refused", async () => {
    const w = world();
    let release;
    w.apply.mockImplementation(() => new Promise((r) => { release = r; }));
    const first = w.api.runCandidate("cb1", { candidateId: "strike:claw" });
    await new Promise((r) => setTimeout(r, 0));
    await expect(w.api.runCandidate("cb1", { candidateId: "strike:claw" })).rejects.toThrow(/already running/);
    release(null);
    await expect(first).resolves.toMatchObject({ ok: true });
  });
});

describe("the pick", () => {
  it("by candidateId runs apply once with (combat, combatantId, id, null)", async () => {
    const w = world();
    await w.api.runCandidate("cb1", { candidateId: "strike:claw" });
    expect(w.apply).toHaveBeenCalledTimes(1);
    expect(w.apply.mock.calls[0]).toEqual([w.combat, "k1", "strike:claw", null]);
  });
  it("by exact name picks the single match (the name field, or the summary's leading name)", async () => {
    const w = world();
    const r = await w.api.runCandidate("cb1", { name: "Frightful Chorus" });
    expect(w.apply.mock.calls[0][2]).toBe("npcAbility:chorus");
    expect(r.candidate).toEqual({ id: "npcAbility:chorus", type: "npcAbility", name: "Frightful Chorus" });
  });
  it("a candidate with no name field answers to the leading words of its summary, up to a parenthesis too (added late: mutant H19 survived)", async () => {
    const w = world({ candidates: [{ id: "x1", type: "npcAbility", summary: "Frightful Roar (2 actions) will DC 20" }, { id: "end", type: "endTurn", summary: "End turn" }] });
    const r = await w.api.runCandidate("cb1", { name: "Frightful Roar" });
    expect(r.candidate.id).toBe("x1");
  });
  it("a name is exact and case-sensitive", async () => {
    const w = world();
    await expect(w.api.runCandidate("cb1", { name: "frightful chorus" })).rejects.toThrow(/no candidate/);
    expect(w.apply).not.toHaveBeenCalled();
  });
  for (const [label, opts, re] of [
    ["an unknown id", { candidateId: "nope" }, /no candidate with id "nope"/],
    ["an unknown name", { name: "Nothing" }, /no candidate named "Nothing"/],
    ["an ambiguous name", { name: "Claw" }, /more than one candidate named "Claw"/],
    ["neither id nor name", {}, /candidateId or a name/],
  ]) {
    it(`${label} refuses without running and lists the candidates' ids and names`, async () => {
      const w = world();
      const err = await w.api.runCandidate("cb1", opts).catch((e) => e);
      expect(err.message).toMatch(re);
      expect(err.message).toMatch(/nothing run/);
      expect(err.message).toContain("npcAbility:chorus");
      expect(err.message).toContain("Frightful Chorus");
      expect(w.apply).not.toHaveBeenCalled();
    });
  }
  it("a pending turn for another combatant, or none, refuses without running", async () => {
    const w = world();
    w.getPending.mockResolvedValueOnce(null);
    await expect(w.api.runCandidate("cb1", { candidateId: "strike:claw" })).rejects.toThrow(/no pending turn/);
    w.getPending.mockResolvedValueOnce({ combatantId: "someone-else", candidates: CANDIDATES });
    await expect(w.api.runCandidate("cb1", { candidateId: "strike:claw" })).rejects.toThrow(/no pending turn/);
    expect(w.apply).not.toHaveBeenCalled();
  });
});

describe("the result", () => {
  it("has the full plain-JSON shape: messages only from the call, notes only from whispers, stripped to text", async () => {
    const w = world();
    const r = await w.api.runCandidate("cb1", { candidateId: "strike:claw" });
    expect(r).toEqual({
      ok: true, ran: true, candidate: { id: "strike:claw", type: "strike", name: "Claw" },
      messages: ["m1", "m2"], notes: ["GM only & note", "line two"], round: 3, turn: 1,
    });
    expect(JSON.parse(JSON.stringify(r))).toEqual(r);
  });
  it("a public message is not in notes and an old whisper is not in messages", async () => {
    const w = world();
    w.messages.contents.push({ id: "old2", content: "<p>earlier whisper</p>", whisper: ["gm1"] });
    const r = await w.api.runCandidate("cb1", { candidateId: "strike:claw" });
    expect(r.notes.join("|")).not.toContain("Public");
    expect(r.notes.join("|")).not.toContain("earlier");
    expect(r.messages).not.toContain("old2");
  });
  it(`notes are capped at ${MAX_NOTES}`, async () => {
    const w = world();
    w.apply.mockImplementation(async () => { w.messages.contents.push({ id: "big", content: Array.from({ length: 30 }, (_, i) => `<p>n${i}</p>`).join(""), whisper: ["gm1"] }); return {}; });
    const r = await w.api.runCandidate("cb1", { candidateId: "strike:claw" });
    expect(r.notes).toHaveLength(12);
    expect(MAX_NOTES).toBe(12);
    expect(r.notes[0]).toBe("n0");
  });
  it("apply resolving null gives ran false", async () => {
    const w = world();
    w.apply.mockResolvedValueOnce(null);
    const r = await w.api.runCandidate("cb1", { candidateId: "strike:claw" });
    expect(r.ran).toBe(false);
  });
  it("a throw from apply rethrows and clears the in-flight flag", async () => {
    const w = world();
    w.apply.mockRejectedValueOnce(new Error("boom"));
    await expect(w.api.runCandidate("cb1", { candidateId: "strike:claw" })).rejects.toThrow("boom");
    await expect(w.api.runCandidate("cb1", { candidateId: "strike:claw" })).resolves.toMatchObject({ ok: true });
  });
  it("writes no setting and never reads the Agent Service URL", async () => {
    const w = world();
    await w.api.runCandidate("cb1", { candidateId: "strike:claw" });
    expect(w.settings.set).not.toHaveBeenCalled();
    expect(w.settings.get.mock.calls.filter(([, key]) => /agent|url/i.test(String(key)))).toEqual([]);
  });
});

describe("wiring", () => {
  it("module.mjs passes the production getPendingAgentTurn and applyAgentDecision into the testing API's extraApi", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/import \{ createRunCandidateApi \} from "\.\/scratch-run-candidate\.mjs";/);
    expect(src).toMatch(/\.\.\.createRunCandidateApi\(\{ getPending: \(c\) => getPendingAgentTurn\(c\), apply: applyAgentDecision, burstCenters: BURST_CENTERS\.burstCenters, setCenter: setBurstCenter, clearCenter: clearBurstCenter, registry: playerReactionRegistry, answer: answerPlayerReactionPrompt \}\)/); // #4380: the registry and the GM answer joined the deps; #4483: and the burst centre option (a deliberate pin change)
    expect(src).toMatch(/safeRegister\("scratchPlayerResolver", \(\) => setScratchPlayerResolver\(/); // #4380
    expect(src).toMatch(/Hooks\.once\("ready", \(\) => safeRegister\("scratchPlayerResolver"/); // registered at ready, never at load
  });
});

// #4380: a flagged zz clone playing as a player character runs through runCandidate; every other player-owned / character / Party combatant is still refused.
describe("runCandidate and a scratch player character (#4380)", () => {
  const clone = (over = {}) => ({
    id: "pc1", name: "zz-Healer", type: "character", hasPlayerOwner: true,
    getFlag: (m, k) => (m === MODULE && k === "zzScratch" ? "run1" : undefined), ...over,
  });
  const playerWorld = ({ actor = clone(), tokens = [{ id: "t1", actorId: "pc1" }], partyMemberIds = [] } = {}) => {
    const sc = scene();
    sc.tokens = tokens;
    const current = npc("k1", actor.id, {});
    current.actor = actor;
    const w = world({ sc, current });
    w.deps.partyMemberIds = () => partyMemberIds;
    w.api = createRunCandidateApi(w.deps);
    return w;
  };
  it("a flagged zz clone with a token on the held scene runs the candidate (not in scratch.actorIds)", async () => {
    const w = playerWorld();
    await expect(w.api.runCandidate("cb1", { candidateId: "strike:claw" })).resolves.toMatchObject({ ok: true, candidate: { id: "strike:claw" } });
    expect(w.apply).toHaveBeenCalledTimes(1);
  });
  const stillRefused = [
    ["a real player-owned character is still refused", () => playerWorld({ actor: clone({ name: "Seraphina", getFlag: () => undefined, id: "a1" }) }), /character|Party/],
    ["a real character recorded in scratch.actorIds is still refused", () => playerWorld({ actor: clone({ name: "Seraphina", getFlag: () => undefined, id: "a1", hasPlayerOwner: false }) }), /character|Party/],
    ["a party-type actor carrying the flag is refused", () => playerWorld({ actor: clone({ type: "party" }) }), /character|Party/],
    ["a Party member carrying the flag and a zz name is refused", () => playerWorld({ partyMemberIds: ["pc1"] }), /character|Party/],
    ["an unflagged zz character is refused", () => playerWorld({ actor: clone({ getFlag: () => undefined }) }), /character|Party/],
    ["a flagged clone with no token on this scene is refused", () => playerWorld({ tokens: [{ id: "t9", actorId: "other" }] }), /character|Party/],
  ];
  for (const [name, build, re] of stillRefused) {
    it(name, async () => {
      const w = build();
      await expect(w.api.runCandidate("cb1", { candidateId: "strike:claw" })).rejects.toThrow(/nothing run/);
      await expect(w.api.runCandidate("cb1", { candidateId: "strike:claw" })).rejects.toThrow(re);
      expect(w.getPending).not.toHaveBeenCalled();
      expect(w.apply).not.toHaveBeenCalled();
    });
  }
  it("a flagged clone on a scene that is not held / not zz is refused with the scene's own message", async () => {
    const w = playerWorld();
    w.combat.scene = Object.assign(scene({ flags: { holdAi: false } }), { tokens: [{ id: "t1", actorId: "pc1" }] });
    await expect(w.api.runCandidate("cb1", { candidateId: "strike:claw" })).rejects.toThrow(/holdAi/);
    expect(w.apply).not.toHaveBeenCalled();
  });
});

// #4380: answerReaction answers an open reaction prompt of a scratch player character, as the GM, through the module's own prompt registry.
describe("answerReaction (#4380)", () => {
  const clone = (over = {}) => ({ id: "pc1", name: "zz-Healer", type: "character", hasPlayerOwner: true, getFlag: (m, k) => (m === MODULE && k === "zzScratch" ? "run1" : undefined), ...over });
  const setup = ({ actor = clone(), tokens = [{ id: "t1", actorId: "pc1" }], open = { promptId: "p1", optionIds: ["rs:redirecting-shot", "rs:other"], optionLabels: { "rs:redirecting-shot": "Redirecting Shot", "rs:other": "Other" } }, agent = false, gm = true } = {}) => {
    const sc = scene(); sc.tokens = tokens;
    const reactor = { id: "r1", name: "Healer", isDefeated: false, token: { id: "t1" }, actor, getFlag: (m, k) => (k === "agentControlled" ? agent : undefined) };
    const current = npc("k1", "a1");
    const combat = { id: "cb1", round: 1, turn: 0, scene: sc, combatants: { contents: [current, reactor] }, combatant: current };
    globalThis.game = { combats: { get: () => combat }, messages: { contents: [] }, settings: { get: vi.fn(), set: vi.fn() }, user: { id: "gm1", isGM: true } };
    const registry = { openFor: vi.fn(() => open) };
    const answer = vi.fn(() => true);
    let first = true;
    answer.mockImplementation(() => { const r = first; first = false; if (r) registry.openFor.mockReturnValue(null); return r; });
    const api = createRunCandidateApi({ isGm: () => gm, getPending: vi.fn(), apply: vi.fn(), registry, answer, partyMemberIds: () => [] });
    return { api, registry, answer, combat };
  };
  it("answers by choiceId as the GM user", async () => {
    const w = setup();
    const r = await w.api.answerReaction("cb1", { reactorId: "r1", choiceId: "rs:redirecting-shot" });
    expect(r).toMatchObject({ ok: true, promptId: "p1", choiceId: "rs:redirecting-shot" });
    expect(w.answer).toHaveBeenCalledWith("p1", "rs:redirecting-shot", expect.objectContaining({ isGM: true }));
  });
  it("answers by option name, and 'Decline' / a null choiceId declines", async () => {
    let w = setup();
    expect(await w.api.answerReaction("cb1", { reactorId: "r1", name: "Redirecting Shot" })).toMatchObject({ ok: true, choiceId: "rs:redirecting-shot" });
    w = setup();
    expect(await w.api.answerReaction("cb1", { reactorId: "r1", name: "Decline" })).toMatchObject({ ok: true, choiceId: null });
    expect(w.answer).toHaveBeenCalledWith("p1", null, expect.anything());
    w = setup();
    expect(await w.api.answerReaction("cb1", { reactorId: "r1", choiceId: null })).toMatchObject({ ok: true, choiceId: null });
  });
  it("an unknown choice or name refuses, lists the open choices, and answers nothing", async () => {
    const w = setup();
    await expect(w.api.answerReaction("cb1", { reactorId: "r1", choiceId: "nope" })).rejects.toThrow(/nothing run[\s\S]*Redirecting Shot|Redirecting Shot[\s\S]*nothing run/);
    await expect(w.api.answerReaction("cb1", { reactorId: "r1", name: "Nope" })).rejects.toThrow(/Redirecting Shot/);
    expect(w.answer).not.toHaveBeenCalled();
  });
  it("answering twice: the second call refuses", async () => {
    const w = setup();
    await w.api.answerReaction("cb1", { reactorId: "r1", choiceId: "rs:other" });
    await expect(w.api.answerReaction("cb1", { reactorId: "r1", choiceId: "rs:other" })).rejects.toThrow(/no open reaction prompt/);
  });
  it("a prompt that does not accept the answer (settled in the meantime) refuses", async () => {
    const w = setup();
    w.answer.mockImplementation(() => false);
    await expect(w.api.answerReaction("cb1", { reactorId: "r1", choiceId: "rs:other" })).rejects.toThrow(/did not accept/);
  });
  it("no open prompt refuses; while the reactor is still agent-controlled it says to turn its AI control off", async () => {
    let w = setup({ open: null });
    await expect(w.api.answerReaction("cb1", { reactorId: "r1", choiceId: null })).rejects.toThrow(/no open reaction prompt/);
    w = setup({ open: null, agent: true });
    await expect(w.api.answerReaction("cb1", { reactorId: "r1", choiceId: null })).rejects.toThrow(/agent-controlled: turn off its AI control/);
  });
  const refused = [
    ["a real character reactor", { actor: clone({ name: "Seraphina", getFlag: () => undefined }) }],
    ["an unflagged zz reactor", { actor: clone({ getFlag: () => undefined }) }],
    ["a flagged clone with no token on the scene", { tokens: [] }],
    ["a non-GM", { gm: false }],
  ];
  for (const [name, over] of refused) {
    it(`refuses ${name} and answers nothing`, async () => {
      const w = setup(over);
      await expect(w.api.answerReaction("cb1", { reactorId: "r1", choiceId: null })).rejects.toThrow(/nothing run|GM/);
      expect(w.answer).not.toHaveBeenCalled();
    });
  }
  it("refuses a combat that is not a held zz scratch combat, and an unknown reactor", async () => {
    const w = setup();
    w.combat.scene = Object.assign(scene({ flags: { holdAi: false } }), { tokens: [{ id: "t1", actorId: "pc1" }] });
    await expect(w.api.answerReaction("cb1", { reactorId: "r1", choiceId: null })).rejects.toThrow(/is not flagged holdAi/);
    const w2 = setup();
    await expect(w2.api.answerReaction("cb1", { reactorId: "nobody", choiceId: null })).rejects.toThrow(/no combatant/);
    expect(w2.answer).not.toHaveBeenCalled();
  });
});
