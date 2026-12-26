import { describe, it, expect, beforeEach, vi } from "vitest";
import { handleRemovedFromPlayMarkerDeleted, cleanupAgentSelfEffects } from "../scripts/dungeon-combat.mjs";
import { REMOVED_FROM_PLAY_FLAG } from "../scripts/feat-action-sequences.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1855: the imprisoned creature returns to the space it occupied, or to the
// nearest free one by footprint.

const G = 100;
function scene(tokens = []) {
  return { grid: { size: G }, tokens, dimensions: { sceneRect: { x: 0, y: 0, width: 20 * G, height: 20 * G } } };
}
function tok(id, gx, gy, { size = 1, hidden = false, sc } = {}) {
  const t = { id, uuid: `Scene.s.Token.${id}`, x: gx * G, y: gy * G, width: size, height: size, hidden, parent: sc };
  t.update = vi.fn(async function (changes) {
    Object.assign(this, changes);
  });
  return t;
}
const flagFor = (token, over = {}) => ({ restoreHidden: false, tokenUuid: token.uuid, dc: 41, imprisonerId: "atk", space: { x: token.x, y: token.y }, ...over });
const marker = (flag) => ({ id: "mk", flags: { [MODULE_ID]: { [REMOVED_FROM_PLAY_FLAG]: flag } } });
const cellOf = (t) => [Math.round(t.x / G), Math.round(t.y / G)];

beforeEach(() => {
  installGlobals();
  globalThis.game.users = { activeGM: { isSelf: true } };
});

async function restore(token, flag) {
  globalThis.fromUuid = vi.fn(async (uuid) => (uuid === token.uuid ? token : null));
  await handleRemovedFromPlayMarkerDeleted(marker(flag));
}

describe("the return of an imprisoned creature (#1855)", () => {
  it("a free original space: the token is un-hidden in place", async () => {
    const sc = scene();
    const t = tok("opp", 5, 5, { hidden: true, sc });
    sc.tokens.push(t);
    await restore(t, flagFor(t));
    expect(t.hidden).toBe(false);
    expect(cellOf(t)).toEqual([5, 5]);
    expect(t.update).toHaveBeenCalledTimes(1);
  });

  it("the original space now filled: the token returns to the nearest free cell", async () => {
    const sc = scene();
    const t = tok("opp", 5, 5, { hidden: true, sc });
    const blocker = tok("orc", 5, 5, { sc });
    sc.tokens.push(t, blocker);
    await restore(t, flagFor(t));
    expect(t.hidden).toBe(false);
    const [gx, gy] = cellOf(t);
    expect(Math.max(Math.abs(gx - 5), Math.abs(gy - 5))).toBe(1);
    expect(t.update.mock.calls.some((c) => c[1]?.pf2edcScripted === true)).toBe(true);
  });

  it("a 2x2 target gets a 2x2 gap, not overlapping anything", async () => {
    const sc = scene();
    const t = tok("ogre", 5, 5, { size: 2, hidden: true, sc });
    const blockers = [tok("a", 6, 6, { sc }), tok("b", 4, 5, { sc })];
    sc.tokens.push(t, ...blockers);
    await restore(t, flagFor(t));
    const [gx, gy] = cellOf(t);
    const mine = { gx, gy, gw: 2, gh: 2 };
    for (const b of blockers) {
      const [bx, by] = cellOf(b);
      const overlap = mine.gx < bx + 1 && mine.gx + 2 > bx && mine.gy < by + 1 && mine.gy + 2 > by;
      expect(overlap).toBe(false);
    }
    expect(t.hidden).toBe(false);
  });

  it("a creature that was moved while imprisoned is put back on its recorded space when free", async () => {
    const sc = scene();
    const t = tok("opp", 9, 9, { hidden: true, sc });
    sc.tokens.push(t);
    await restore(t, flagFor(t, { space: { x: 5 * G, y: 5 * G } }));
    expect(cellOf(t)).toEqual([5, 5]);
  });

  it("another hidden token does not count as occupying the space", async () => {
    const sc = scene();
    const t = tok("opp", 5, 5, { hidden: true, sc });
    sc.tokens.push(t, tok("ghost", 5, 5, { hidden: true, sc }));
    await restore(t, flagFor(t));
    expect(cellOf(t)).toEqual([5, 5]);
  });

  it("no recorded space: returns in place and whispers the GM a note", async () => {
    const sc = scene();
    const t = tok("opp", 5, 5, { hidden: true, sc });
    sc.tokens.push(t, tok("orc", 5, 5, { sc }));
    await restore(t, flagFor(t, { space: undefined }));
    expect(t.hidden).toBe(false);
    expect(cellOf(t)).toEqual([5, 5]);
    expect(ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n")).toMatch(/was not recorded/i);
  });

  it("a manual delete or expiry restores once: a second delete changes nothing", async () => {
    const sc = scene();
    const t = tok("opp", 5, 5, { hidden: true, sc });
    sc.tokens.push(t, tok("orc", 5, 5, { sc }));
    const flag = flagFor(t);
    await restore(t, flag);
    const where = cellOf(t);
    t.update.mockClear();
    await restore(t, flag);
    expect(t.update).not.toHaveBeenCalled();
    expect(cellOf(t)).toEqual(where);
  });

  it("combat end restores the token through the cleanup and removes the marker", async () => {
    const sc = scene();
    const t = tok("opp", 5, 5, { hidden: true, sc });
    sc.tokens.push(t, tok("orc", 5, 5, { sc }));
    const atk = makeCombatant({ id: "atk", gx: 0, gy: 1, disposition: -1 });
    const foe = makeCombatant({ id: "opp", gx: 5, gy: 5, disposition: 1 });
    const mk = { id: "mk1", flags: { [MODULE_ID]: { agentSelfEffect: true, [REMOVED_FROM_PLAY_FLAG]: flagFor(t) } } };
    foe.actor.itemTypes.effect = [mk];
    foe.actor.deleteEmbeddedDocuments = vi.fn(async () => []);
    const combat = makeCombat(atk, [foe], { picks: [] });
    globalThis.fromUuid = vi.fn(async (uuid) => (uuid === t.uuid ? t : null));
    await cleanupAgentSelfEffects(combat);
    expect(t.hidden).toBe(false);
    expect(cellOf(t)).not.toEqual([5, 5]);
    expect(foe.actor.deleteEmbeddedDocuments).toHaveBeenCalled();
  });

  it("a token already hidden before the imprisonment stays hidden and is not moved", async () => {
    const sc = scene();
    const t = tok("opp", 5, 5, { hidden: true, sc });
    sc.tokens.push(t, tok("orc", 5, 5, { sc }));
    await restore(t, flagFor(t, { restoreHidden: true }));
    expect(t.hidden).toBe(true);
    expect(t.update).not.toHaveBeenCalled();
  });

  it("no free cell nearby: returns in place with a GM note instead of throwing", async () => {
    const sc = scene();
    const t = tok("opp", 5, 5, { hidden: true, sc });
    sc.tokens.push(t);
    for (let x = 0; x < 20; x += 1) for (let y = 0; y < 20; y += 1) sc.tokens.push(tok(`b${x}-${y}`, x, y, { sc }));
    await restore(t, flagFor(t));
    expect(t.hidden).toBe(false);
    expect(cellOf(t)).toEqual([5, 5]);
    expect(ChatMessage.create.mock.calls.map((c) => c[0].content).join("\n")).toMatch(/no free space/i);
  });
});
