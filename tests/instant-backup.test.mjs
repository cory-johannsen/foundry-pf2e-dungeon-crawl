// #2290: Instant Backup (Gunslinger 4, reaction, "Your attack with a firearm misfires"). The feat is the real pf2e
// 8.7.2 compendium item (tests/fixtures/instant-backup-real.json); the weapons are real compendium weapons through
// liveWeapon (nested system.equipped, module flags through getFlag), beside plain objects.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { REACTION_DEFS, REACTION_TRIGGERS, reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { handsHeldOf, isJammed } from "../scripts/firearm-state.mjs";
import { swapWeapons, offerInstantBackup, installInstantBackup } from "../scripts/instant-backup.mjs";
import { liveWeapon, installGlobals } from "./helpers/firearm-fixture.mjs";

const REAL = JSON.parse(readFileSync(new URL("./fixtures/instant-backup-real.json", import.meta.url), "utf8")).feat;
const featItem = (over = {}) => ({ id: "feat1", name: REAL.name, type: REAL.type, system: structuredClone(REAL.system), ...over });

/** liveWeapon whose update applies the dotted equipped changes (as the document would) and records the calls. */
function swappable(slug, over = {}) {
  const w = liveWeapon(slug, over);
  w.update = vi.fn(async (changes) => {
    for (const [key, value] of Object.entries(changes)) {
      const [, , field] = key.split("."); // system.equipped.<field>
      if (key.startsWith("system.equipped.")) w.system.equipped = { ...w.system.equipped, [field]: value };
    }
  });
  return w;
}
const carried = (slug, over = {}) => swappable(slug, { carryType: "worn", handsHeld: 0, ...over });

describe("the Instant Backup row", () => {
  it("is pinned to the real feat's name and text hash", () => {
    expect(descriptionHash(REAL.system.description.value)).toBe("17cb8bc41fbe24");
    expect(REAL.system.actionType.value).toBe("reaction");
    expect(REAL.system.traits.value).toContain("gunslinger");
    const rows = reactionItemsFor({ type: "character", items: [featItem()] }).map((f) => f.def.id);
    expect(rows).toEqual(["instant-backup"]);
  });
  it("matches a live-shaped feat item (prepared document: type feat, nested system, string actionType)", () => {
    const live = { ...featItem(), system: { ...structuredClone(REAL.system), slug: "instant-backup" }, slug: "instant-backup" };
    const found = reactionItemsFor({ type: "character", items: [live] });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ def: { id: "instant-backup", kind: "weaponSwap", characterDerived: true, triggers: ["misfired"] } });
  });
  it("a drifted text disables it, and a same-named item with another text never matches; no other row claims the feat", () => {
    const drifted = featItem();
    drifted.system.description.value += "<p>Extra clause.</p>";
    expect(reactionItemsFor({ type: "character", items: [drifted] }).find((f) => f.def.id === "instant-backup")).toBeUndefined();
    const other = reactionItemsFor({ type: "character", items: [featItem()] });
    expect(other.filter((f) => f.def.id !== "instant-backup")).toEqual([]);
    expect(REACTION_DEFS.filter((d) => d.match.test("Instant Backup")).map((d) => d.id)).toEqual(["instant-backup"]);
  });
  it("misfired is a known trigger and the policy needs a backup", () => {
    expect(REACTION_TRIGGERS).toContain("misfired");
    const def = REACTION_DEFS.find((d) => d.id === "instant-backup");
    expect(def.policy({ backupId: "w1" })).toBe(true);
    expect(def.policy({ backupId: null })).toBe(false);
    expect(def.policy({})).toBe(false);
  });
});

describe("swapWeapons", () => {
  it("releases the jammed one-handed firearm to worn with no hands held (still in the inventory, jam untouched) and draws the backup", async () => {
    const released = swappable("flintlock-pistol");
    await released.setFlag("pf2e-dungeon-crawl", "jammed", true);
    const backup = carried("longsword");
    expect(await swapWeapons({}, released, backup)).toBe(true);
    expect(released.system.equipped).toMatchObject({ carryType: "worn", handsHeld: 0 });
    expect(released.system.equipped.carryType).not.toBe("dropped");
    expect(isJammed(released)).toBe(true);
    expect(backup.system.equipped).toMatchObject({ carryType: "held", handsHeld: 1 });
    expect(handsHeldOf(backup)).toBe(1);
    expect(released.update.mock.invocationCallOrder[0]).toBeLessThan(backup.update.mock.invocationCallOrder[0]);
  });
  it("draws a two-handed backup with both hands when the released weapon is two-handed", async () => {
    const released = swappable("crossbow", { rounds: 0, handsHeld: 2 });
    const backup = carried("crossbow", { rounds: 1 });
    expect(await swapWeapons({}, released, backup)).toBe(true);
    expect(backup.system.equipped).toMatchObject({ carryType: "held", handsHeld: 2 });
  });
  it("restores the released weapon when the draw update fails, and reports false", async () => {
    const released = swappable("flintlock-pistol");
    const backup = carried("longsword");
    backup.update = vi.fn(async () => { throw new Error("draw refused"); });
    expect(await swapWeapons({}, released, backup)).toBe(false);
    expect(released.system.equipped).toMatchObject({ carryType: "held", handsHeld: 1 });
    expect(backup.system.equipped).toMatchObject({ carryType: "worn", handsHeld: 0 });
  });
  it("changes nothing when the first update fails", async () => {
    const released = swappable("flintlock-pistol");
    released.update = vi.fn(async () => { throw new Error("release refused"); });
    const backup = carried("longsword");
    expect(await swapWeapons({}, released, backup)).toBe(false);
    expect(backup.update).not.toHaveBeenCalled();
    expect(released.system.equipped).toMatchObject({ carryType: "held", handsHeld: 1 });
  });
});

describe("offerInstantBackup", () => {
  let combat, marks;
  const gunslinger = ({ weapons, feat = featItem(), type = "character", agent = true } = {}) => ({
    id: "gs", name: "Gunslinger", isDefeated: false, token: { id: "t" },
    getFlag: (_m, k) => (k === "agentControlled" ? agent : undefined),
    actor: { id: "gsa", type, items: [...weapons, ...(feat ? [feat] : [])], itemTypes: { weapon: weapons } },
  });
  const run = async (c, weapon, opts) => offerInstantBackup(combat, c, weapon, opts);
  beforeEach(() => {
    installGlobals();
    marks = [];
    combat = { id: "c", round: 2, getFlag: () => ({}) };
    installInstantBackup(Object.freeze({
      getReactionUsed: vi.fn((_c, id, round) => marks.some((m) => m[0] === id && m[1] === round)),
      markReactionUsed: vi.fn(async (_c, id, round) => { marks.push([id, round]); }),
      // the real resolveReactions runs in the wiring test; here the AI policy decides
      resolveReactions: vi.fn(async (_c, event, execute) => {
        const out = [];
        for (const option of event.options) if (option.def.policy(option.ctx)) out.push({ ...option, result: await execute(option, { source: "policy" }) });
        return out;
      }),
    }));
  });

  it("swaps the weapons, spends the reaction once and returns the card line", async () => {
    const released = swappable("flintlock-pistol");
    const backup = carried("longsword");
    const line = await run(gunslinger({ weapons: [released, backup] }), released);
    expect(line).toContain("Instant Backup");
    expect(line).toContain(released.name);
    expect(line).toContain(backup.name);
    expect(backup.system.equipped.carryType).toBe("held");
    expect(released.system.equipped.carryType).toBe("worn");
    expect(marks).toEqual([["gs", 2]]);
  });
  it("offers nothing and changes nothing with no eligible backup", async () => {
    const released = swappable("flintlock-pistol");
    const crossbow = carried("crossbow", { rounds: 1 }); // two hands: refused
    expect(await run(gunslinger({ weapons: [released, crossbow] }), released)).toBeNull();
    expect(released.update).not.toHaveBeenCalled();
    expect(marks).toEqual([]);
  });
  it.each([
    ["a feat-less actor", { feat: null }],
    ["a non-character", { type: "npc" }],
    ["a feat whose text drifted", { feat: (() => { const f = featItem(); f.system.description.value += "x"; return f; })() }],
  ])("sees no offer for %s", async (_n, over) => {
    const released = swappable("flintlock-pistol");
    const backup = carried("longsword");
    expect(await run(gunslinger({ weapons: [released, backup], ...over }), released)).toBeNull();
    expect(backup.update).not.toHaveBeenCalled();
  });
  it("sees no offer once the reaction is spent", async () => {
    const released = swappable("flintlock-pistol");
    const backup = carried("longsword");
    marks.push(["gs", 2]);
    expect(await run(gunslinger({ weapons: [released, backup] }), released)).toBeNull();
    expect(backup.update).not.toHaveBeenCalled();
  });
  it("does not spend the reaction when the swap fails", async () => {
    const released = swappable("flintlock-pistol");
    const backup = carried("longsword");
    backup.update = vi.fn(async () => { throw new Error("no"); });
    expect(await run(gunslinger({ weapons: [released, backup] }), released)).toBeNull();
    expect(marks).toEqual([]);
    expect(released.system.equipped.carryType).toBe("held");
  });
  it("never throws: a failing resolver is logged and nothing changes", async () => {
    installInstantBackup(Object.freeze({ getReactionUsed: () => false, markReactionUsed: async () => {}, resolveReactions: async () => { throw new Error("boom"); } }));
    const released = swappable("flintlock-pistol");
    const backup = carried("longsword");
    expect(await run(gunslinger({ weapons: [released, backup] }), released)).toBeNull();
  });
  it("without an installed core it offers nothing", async () => {
    installInstantBackup(null);
    const released = swappable("flintlock-pistol");
    const backup = carried("longsword");
    expect(await run(gunslinger({ weapons: [released, backup] }), released)).toBeNull();
    expect(backup.update).not.toHaveBeenCalled();
  });
  it("a player Gunslinger goes through the Use/Decline card: Use swaps, Decline leaves the weapons unchanged", async () => {
    // the real resolveReactions with an injected owner list and prompt (the #1386 path)
    const { resolveReactions } = await import("../scripts/combat-leaves-3.mjs");
    installInstantBackup(Object.freeze({ getReactionUsed: (_c, id, round) => marks.some((m) => m[0] === id && m[1] === round), markReactionUsed: async (_c, id, round) => { marks.push([id, round]); }, resolveReactions }));
    for (const answer of ["use", "decline"]) {
      marks = [];
      const released = swappable("flintlock-pistol");
      const backup = carried("longsword");
      const c = gunslinger({ weapons: [released, backup], agent: false });
      const asked = [];
      const line = await offerInstantBackup(combat, c, released, {
        ownersFor: () => [{ id: "u1" }],
        requestPlayerDecisionFor: async (_cmb, _reactor, _owners, { candidates }) => {
          asked.push(candidates.map((x) => x.id));
          return answer === "use" ? { choiceId: candidates[0].id, source: "player" } : { choiceId: "decline", source: "player" };
        },
      });
      expect(asked).toHaveLength(1);
      expect(asked[0]).toContain("decline");
      if (answer === "use") {
        expect(line).toContain(backup.name);
        expect(backup.system.equipped.carryType).toBe("held");
        expect(marks).toEqual([["gs", 2]]);
      } else {
        expect(line).toBeNull();
        expect(backup.update).not.toHaveBeenCalled();
        expect(released.system.equipped.carryType).toBe("held");
        expect(marks).toEqual([]);
      }
    }
  });
});
