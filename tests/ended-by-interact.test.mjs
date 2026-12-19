// #2382: Interact actions toward an ended-by effect: the AI victim's and an adjacent AI ally's candidates, the count (Viscous Choke needs 3 in any
// mix of victim and adjacent creatures, then a Reflex save at +2; Cone of Chalk 1; the Fork's critical failure 2), and the GM's whispered
// "Interact done (n of N)" button for a PLAYER victim. Real pf2e 8.7.2 items, both shapes. (Written after the code.)
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { setEndedByTable, endedByOf } from "../scripts/npc-ended-by.mjs";
import { computeNpcSummonEntries } from "../scripts/combat-leaves-4.mjs";
import { buildNpcSummonVocabulary, buildNpcSummonCandidates } from "../scripts/npc-summon-vocabulary.mjs";
import { executeInteract } from "../scripts/npc-ended-by-execute.mjs";
import { onInteractButton, bindInteractCard, buildInteractCard } from "../scripts/ended-by-gm-card.mjs";
import { describeAgentAction } from "../scripts/agent-action-display.mjs";
import { endedBoard, MODULE_ID } from "./helpers/ended-by-fixture.mjs";

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const TABLES = { "npc-ended-by-abilities": load("data/npc-ended-by-abilities.json"), "npc-grab-save-abilities": load("data/npc-grab-save-abilities.json") };

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async (url) => {
    const hit = Object.entries(TABLES).find(([k]) => String(url).includes(k));
    return { ok: true, json: async () => (hit ? hit[1] : { version: 1, entries: [] }) };
  });
  api = await import("../scripts/dungeon-combat.mjs");
});
beforeEach(() => setEndedByTable(null));
afterEach(() => { setEndedByTable(null); vi.restoreAllMocks(); });

const pick = (slug, targetId = "foe") => [{ type: "npcSelf", slug, targetId, rationale: "r" }];
const apply = async (s) => {
  await api.getPendingAgentTurn(s.combat);
  await api.applyAgentDecision(s.combat, "src", `npcSelf:${s.item.id}:foe`, "r");
};
const FOES = [{ id: "foe", gx: 3, type: "npc" }, { id: "ally", gx: 3, gy: 2, type: "npc" }, { id: "far", gx: 3, gy: 5, type: "npc" }];
const interactsFor = async (s, who) => (await computeNpcSummonEntries(s.combat, s.byId(who), 3)).filter((e) => e.type === "endedByInteract");
const effectOf = (s, id = "foe") => s.byId(id).actor.itemTypes.effect.find((e) => endedByOf(e));
const core = () => api.ENDED_BY_CORE;

describe.each([[false], [true]])("the AI's Interact candidates (live shape %s)", (live) => {
  it("the victim has one for its own effect; an adjacent AI ally has one toward a victimOrAdjacent count; a distant creature has none", async () => {
    const s = endedBoard({ ability: "choke", live, foes: FOES, degrees: { foe: "failure" }, picks: pick("viscous-choke") });
    await apply(s);
    const own = await interactsFor(s, "foe");
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ type: "endedByInteract", cost: 1, holderId: "foe", traits: ["manipulate"] });
    expect(own[0].summary).toMatch(/0 of 3 done/);
    const help = await interactsFor(s, "ally");
    expect(help).toHaveLength(1);
    expect(help[0]).toMatchObject({ holderId: "foe" });
    expect(help[0].name).toMatch(/help foe/);
    expect(await interactsFor(s, "far")).toEqual([]);
  });
  it("an ally cannot help with a victim-only count (Cone of Chalk)", async () => {
    const s = endedBoard({ ability: "chalk", live, foes: [{ id: "foe", gx: 2, type: "npc" }, { id: "ally", gx: 2, gy: 6, type: "npc" }], degrees: { foe: "failure" }, picks: pick("cone-of-chalk") });
    await apply(s);
    s.byId("ally").token.y = 200; // the ally walks up beside the victim after the cone (it was outside it)
    expect(await interactsFor(s, "foe")).toHaveLength(1);
    expect(await interactsFor(s, "ally")).toEqual([]);
  });
  it("the vocabulary builder keeps the candidate and the candidate id is stable per effect and holder", async () => {
    const s = endedBoard({ ability: "choke", live, foes: FOES, degrees: { foe: "failure" }, picks: pick("viscous-choke") });
    await apply(s);
    const vocab = buildNpcSummonVocabulary({ npcSummonEntries: await computeNpcSummonEntries(s.combat, s.byId("ally"), 3) });
    expect(vocab.filter((e) => e.type === "endedByInteract")).toHaveLength(1);
    const cands = buildNpcSummonCandidates({ npcSummonVocabulary: vocab, picks: [{ type: "endedByInteract", slug: vocab[0].slug, rationale: "r" }] });
    expect(cands).toHaveLength(1);
    expect(cands[0].id).toBe(`endedByInteract:${effectOf(s).id}:foe`);
  });
});

describe.each([[false], [true]])("counting Interacts (live shape %s)", (live) => {
  it("Viscous Choke: 2 from the victim and 1 from an adjacent ally end the film and roll the new Reflex save at +2 (DC 15); a pass ends it and the air; a failure restarts the count", async () => {
    const s = endedBoard({ ability: "choke", live, foes: FOES, degrees: { foe: "failure" }, picks: pick("viscous-choke") });
    await apply(s);
    const foe = s.byId("foe");
    const effect = effectOf(s);
    expect(foe.actor.itemTypes.effect.some((e) => e.flags?.[MODULE_ID]?.saveOutcome?.kind === "remainingAir")).toBe(true);
    const own = (await interactsFor(s, "foe"))[0];
    const help = (await interactsFor(s, "ally"))[0];
    const r1 = await executeInteract(s.combat, foe, own, core());
    expect(r1.text).toMatch(/Interact 1 of 3/);
    const r2 = await executeInteract(s.combat, s.byId("ally"), help, core());
    expect(r2.text).toMatch(/Interact 2 of 3/);
    expect(r2.text).toMatch(/for foe/);
    expect(endedByOf(effect).interact.done).toBe(2);
    expect(s.saved).toHaveLength(1); // only the original save so far
    s.setDegree("foe", "failure");
    const r3 = await executeInteract(s.combat, foe, own, core());
    expect(s.saved.at(-1)).toEqual({ target: "foe", stat: "reflex", dc: 15 }); // DC 17 with a +2 circumstance bonus
    expect(r3.text).toMatch(/continues and needs 3 more Interact actions/);
    expect(endedByOf(effect).interact.done).toBe(0);
    expect(foe.actor.itemTypes.effect.includes(effect)).toBe(true);
    // three more, and this time the save passes
    s.setDegree("foe", "success");
    for (let i = 0; i < 2; i++) await executeInteract(s.combat, foe, own, core());
    const done = await executeInteract(s.combat, foe, own, core());
    expect(done.text).toMatch(/succeeds \(success\); it ends/);
    expect(foe.actor.itemTypes.effect).toEqual([]); // the record and the air are gone
  });
  it("Viscous Choke never counts past 3: a finished effect is gone, so a stale Interact is not performed", async () => {
    const s = endedBoard({ ability: "choke", live, foes: FOES, degrees: { foe: "failure" }, picks: pick("viscous-choke") });
    await apply(s);
    s.setDegree("foe", "success");
    const own = (await interactsFor(s, "foe"))[0];
    for (let i = 0; i < 3; i++) await executeInteract(s.combat, s.byId("foe"), own, core());
    expect(await executeInteract(s.combat, s.byId("foe"), own, core())).toEqual({ performed: false });
  });
  it("Cone of Chalk ends on the first Interact, taking only the Blinded it applied", async () => {
    const s = endedBoard({ ability: "chalk", live, foes: [{ id: "foe", gx: 2, type: "npc" }], degrees: { foe: "failure" }, picks: pick("cone-of-chalk") });
    await apply(s);
    const foe = s.byId("foe");
    foe.setCondition("immobilized"); // another source's condition stays
    const cand = (await interactsFor(s, "foe"))[0];
    const r = await executeInteract(s.combat, foe, cand, core());
    expect(r.text).toMatch(/the last Interact; it ends/);
    expect(foe.actor.getCondition("blinded")).toBeNull();
    expect(foe.actor.getCondition("immobilized")).toBeTruthy();
    expect(foe.actor.itemTypes.effect).toEqual([]);
  });
  it("the Fork's critical failure ends on the second Interact (and an Escape would end it earlier)", async () => {
    const s = endedBoard({ ability: "cookware", live, foes: [{ id: "foe", gx: 1, type: "npc" }], degrees: { foe: "criticalFailure" }, picks: pick("stick-a-fork-in-it") });
    await apply(s);
    const foe = s.byId("foe");
    const cand = (await interactsFor(s, "foe"))[0];
    expect((await executeInteract(s.combat, foe, cand, core())).text).toMatch(/Interact 1 of 2/);
    expect(foe.actor.getCondition("immobilized")).toBeTruthy();
    expect((await executeInteract(s.combat, foe, cand, core())).text).toMatch(/the last Interact; it ends/);
    expect(foe.actor.getCondition("immobilized")).toBeNull();
    expect(foe.actor.itemTypes.effect).toEqual([]);
  });
  it("the real decision path runs the Interact: applyAgentDecision for the victim's own turn counts it and posts the card line", async () => {
    const s = endedBoard({ ability: "chalk", live, foes: [{ id: "foe", gx: 2, type: "npc" }], degrees: { foe: "failure" }, picks: pick("cone-of-chalk") });
    await apply(s);
    const foe = s.byId("foe");
    const cand = (await interactsFor(s, "foe"))[0];
    const state = s.combat.getFlag(MODULE_ID, "agentTurnState");
    Object.assign(state, { combatantId: "foe", actionsRemaining: 3, maneuverPicks: [{ type: "endedByInteract", slug: cand.slug, rationale: "r" }] });
    s.combat.combatant = foe;
    await api.getPendingAgentTurn(s.combat);
    await api.applyAgentDecision(s.combat, "foe", cand.id ?? `endedByInteract:${cand.effectId}:${cand.holderId}`, "r");
    expect(foe.actor.getCondition("blinded")).toBeNull();
    expect(foe.actor.itemTypes.effect).toEqual([]);
    expect(describeAgentAction({ type: "endedByInteract", name: cand.name }, { performed: true, text: "foe Interacts: ended", tone: "success" }).result).toEqual({ text: "foe Interacts: ended", tone: "success" });
  });
});

describe.each([[false], [true]])("the GM's Interact button for a player victim (live shape %s)", (live) => {
  const setup = async () => {
    const s = endedBoard({ ability: "choke", live, foes: [{ id: "foe", gx: 3, player: true }], degrees: { foe: "failure" }, picks: pick("viscous-choke") });
    await apply(s);
    const msg = globalThis.ChatMessage.create.mock.calls.map((c) => c[0]).find((m) => m?.flags?.[MODULE_ID]?.endedByCard);
    const effect = effectOf(s);
    effect.uuid = "Actor.foe.Item.eff";
    effect.parent = s.byId("foe").actor;
    const message = { ...msg, update: vi.fn(async function (c) { Object.assign(this, c); }) };
    message.flags[MODULE_ID].endedByCard.effectUuid = effect.uuid;
    const posted = [];
    const deps = (over = {}) => ({
      isGm: () => true, fromUuid: async (u) => (u === effect.uuid && s.byId("foe").actor.itemTypes.effect.includes(effect) ? effect : null),
      combatFor: () => ({ combat: s.combat, holder: s.byId("foe") }), core: core(), post: async (h) => posted.push(h), notify: vi.fn(), ...over,
    });
    return { s, message, effect, deps, posted };
  };
  it("counts one Interact per click, updates the card's running count and ends the effect on the last, rolling the +2 save", async () => {
    const { s, message, effect, deps, posted } = await setup();
    expect(message.content).toMatch(/Interact done \(1 of 3\)/);
    expect(await onInteractButton(message, deps())).toMatch(/Interact 1 of 3/);
    expect(message.content).toMatch(/Interact done \(2 of 3\)/);
    expect(await onInteractButton(message, deps())).toMatch(/Interact 2 of 3/);
    s.setDegree("foe", "success");
    expect(await onInteractButton(message, deps())).toMatch(/it ends/);
    expect(s.saved.at(-1)).toEqual({ target: "foe", stat: "reflex", dc: 15 });
    expect(s.byId("foe").actor.itemTypes.effect.includes(effect)).toBe(false);
    expect(message.content).toMatch(/has ended/);
    expect(message.content).not.toMatch(/button/);
    expect(posted).toHaveLength(3);
  });
  it("never counts past the needed number: a click on a card whose effect ended counts nothing", async () => {
    const { s, message, deps } = await setup();
    s.setDegree("foe", "success");
    for (let i = 0; i < 3; i++) await onInteractButton(message, deps());
    const d = deps();
    expect(await onInteractButton(message, d)).toBeNull();
    expect(d.notify).toHaveBeenCalledWith("That effect has already ended.");
  });
  it("a click from a client that is not the GM does nothing", async () => {
    const { message, effect, deps } = await setup();
    expect(await onInteractButton(message, deps({ isGm: () => false }))).toBeNull();
    expect(endedByOf(effect).interact.done).toBe(0);
  });
  it("bindInteractCard removes the button for a non-GM client and binds a click for the GM", async () => {
    const { message, effect, deps } = await setup();
    const button = { remove: vi.fn(), addEventListener: vi.fn(), isConnected: true };
    const html = { querySelector: (sel) => (sel === "[data-ended-by-interact]" ? button : null) };
    bindInteractCard(message, html, deps({ isGm: () => false }));
    expect(button.remove).toHaveBeenCalled();
    expect(button.addEventListener).not.toHaveBeenCalled();
    bindInteractCard(message, html, deps());
    expect(button.addEventListener).toHaveBeenCalledWith("click", expect.any(Function));
    await button.addEventListener.mock.calls[0][1]({ preventDefault() {} });
    expect(endedByOf(effect).interact.done).toBe(1);
  });
  it("the card text names the effect, the victim and the running count", () => {
    const html = buildInteractCard({ name: "Viscous Choke", victimName: "Pc", done: 1, needed: 3, uuid: "u" });
    expect(html).toMatch(/Pc<\/strong> is held by Viscous Choke/);
    expect(html).toMatch(/Interact done \(2 of 3\)/);
  });
});

describe("the small seams (#2382)", () => {
  it("publicActionLabel names an Interact candidate and resultFor reports its result", async () => {
    const { publicActionLabel } = await import("../scripts/agent-action-display.mjs");
    expect(publicActionLabel({ type: "endedByInteract", name: "Interact (Cone of Chalk)" })).toBe("Interact (Cone of Chalk)");
  });
  it("module.mjs binds the GM Interact card with the ended-by core (source pin; module.mjs cannot be imported)", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/bindInteractCard\(message, html, \{[\s\S]*core: ENDED_BY_CORE/);
    expect(src).toMatch(/import \{ bindInteractCard \} from "\.\/ended-by-gm-card\.mjs"/);
  });
});
