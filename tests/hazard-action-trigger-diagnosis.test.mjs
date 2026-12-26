import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { validateHazardReactionTable, resetHazardDriftWarnings } from "../scripts/hazard-reactions.mjs";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { fireActionFinished, onActionMessage } from "../scripts/hazard-action-trigger.mjs";
import { resetDiagnosisSession } from "../scripts/hazard-trigger-diagnosis.mjs";
import { FakeCollection } from "./helpers/hazard-pack.mjs";

// #3708: the trigger tells the active GM why a joined gallery did not fire. Same live-shaped fixtures as hazard-action-trigger.test.mjs: the real pack
// items (items a Collection), combatants as documents with getFlag, an unlinked synthetic actor whose flags are behind getFlag. The diagnosis renamed
// read is UNVERIFIED LIVE (see hazard-trigger-diagnosis.test.mjs); no test here depends on it.
const TABLE = validateHazardReactionTable(JSON.parse(readFileSync(new URL("../data/hazard-reactions.json", import.meta.url), "utf8"))).entries;
const { packsDir } = requirePf2eDataDir();
const pack = JSON.parse(readFileSync(`${packsDir}/hazards/poisoned-dart-gallery.json`, "utf8"));
const HF = "hazardCombatant";

function gallery({ flags = {}, hp = 56 } = {}) {
  const items = new FakeCollection();
  for (const i of structuredClone(pack.items)) items.set(i._id, { id: i._id, ...i });
  const dart = items.find((i) => i.name === "Poisoned Dart");
  const store = { ...flags };
  return { id: "act-gallery", name: pack.name, type: "hazard", items, system: { ...structuredClone(pack.system), attributes: { ...structuredClone(pack.system.attributes), hp: { value: hp, max: 56 } }, actions: [{ type: "strike", ready: true, item: dart, variants: [{ roll: vi.fn() }] }] }, getFlag: (_m, k) => store[k] };
}
const room = { x: 0, y: 0, width: 1000, height: 500, flags: { "pf2e-dungeon-crawl": { dungeonRoomBuilt: "r1" } } };
function creature(id, x, y, { type = "npc", name = id } = {}) {
  const actor = { id: `a-${id}`, name, type, system: { attributes: { immunities: [] } } };
  return { id: `c-${id}`, tokenId: id, actorId: actor.id, name, actor, token: { id, x, y, width: 1, height: 1, name, actor, getFlag: () => undefined }, isDefeated: false, flags: {}, getFlag: () => undefined };
}
function world({ actor = gallery(), others = [], token = true, tiles = [room], joined = true } = {}) {
  const h = { id: "c-gallery", tokenId: "t-gallery", actorId: actor.id, name: actor.name, actor, token: token ? { id: "t-gallery", x: 800, y: 100, width: 1, height: 1, actor } : null, isDefeated: false, flags: { "pf2e-dungeon-crawl": { [HF]: true } }, getFlag: (_m, k) => (k === HF ? true : undefined) };
  return { h, combat: { id: "cmb", scene: { id: "scene", grid: { size: 100 }, tiles, tokens: new FakeCollection() }, combatants: [...(joined ? [h] : []), ...others] } };
}
const baseDeps = (over = {}) => ({ isGM: () => true, table: TABLE, announce: vi.fn(), whisper: vi.fn(), triggerTrap: vi.fn(async () => "failure"), ...over });

beforeEach(() => { resetDiagnosisSession(); resetHazardDriftWarnings(); });

describe("#3708 fireActionFinished diagnoses a joined gallery that cannot fire", () => {
  it("no token on the scene: one no-token whisper (once per session), nothing fires", async () => {
    const goblin = creature("t-gob", 200, 200);
    const w = world({ others: [goblin], token: false });
    const deps = baseDeps();
    expect((await fireActionFinished(w.combat, goblin, deps)).fired).toEqual([]);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(deps.whisper.mock.calls[0][0]).toContain("Poisoned Dart Gallery");
    expect(deps.whisper.mock.calls[0][0]).toMatch(/token/);
    await fireActionFinished(w.combat, goblin, deps);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(deps.triggerTrap).not.toHaveBeenCalled();
  });
  it("a disabled gallery posts disabled", async () => {
    const goblin = creature("t-gob", 200, 200);
    const w = world({ others: [goblin], actor: gallery({ flags: { trapDisabled: true } }) });
    const deps = baseDeps();
    await fireActionFinished(w.combat, goblin, deps);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(deps.whisper.mock.calls[0][0]).toMatch(/disabled/);
  });
  it("a performed action by a creature outside the room posts nothing", async () => {
    const out = creature("t-out", 5000, 5000);
    const w = world({ others: [out] });
    const deps = baseDeps();
    await fireActionFinished(w.combat, out, { ...deps, executionResult: "moved" });
    expect(deps.whisper).not.toHaveBeenCalled();
    expect(deps.triggerTrap).not.toHaveBeenCalled();
  });
  it("an unperformed action (executionResult null) posts nothing even for a broken gallery", async () => {
    const goblin = creature("t-gob", 200, 200);
    const w = world({ others: [goblin], token: false });
    const deps = baseDeps();
    await fireActionFinished(w.combat, goblin, { ...deps, executionResult: null });
    expect(deps.whisper).not.toHaveBeenCalled();
  });
  it("a non-GM client posts nothing", async () => {
    const goblin = creature("t-gob", 200, 200);
    const w = world({ others: [goblin], token: false });
    const deps = baseDeps({ isGM: () => false });
    await fireActionFinished(w.combat, goblin, deps);
    expect(deps.whisper).not.toHaveBeenCalled();
  });
  it("a gallery that fires normally fires exactly as before and posts no diagnosis", async () => {
    const goblin = creature("t-gob", 200, 200);
    const w = world({ others: [goblin] });
    const deps = baseDeps();
    expect((await fireActionFinished(w.combat, goblin, deps)).fired).toEqual(["Poisoned Dart Gallery"]);
    expect(deps.triggerTrap).toHaveBeenCalledTimes(1);
    expect(deps.whisper).not.toHaveBeenCalled();
  });
  it("a throwing whisper never reaches the trigger and never blocks the barrage elsewhere", async () => {
    const goblin = creature("t-gob", 200, 200);
    const w = world({ others: [goblin], token: false });
    const deps = baseDeps({ whisper: vi.fn(async () => { throw new Error("no chat"); }) });
    await expect(fireActionFinished(w.combat, goblin, deps)).resolves.toEqual({ fired: [] });
  });
});

describe("#3708 onActionMessage diagnoses for a player character's action", () => {
  const pc = () => creature("t-pc", 300, 200, { type: "character", name: "Valeros" });
  const msg = { speaker: { scene: "scene", token: "t-pc" }, flags: { pf2e: { context: { type: "attack-roll" } } } };
  function setup(opts) {
    const p = pc();
    const w = world({ others: [p], ...opts });
    const tokens = new FakeCollection();
    tokens.set("t-pc", { ...p.token, id: "t-pc", actor: p.actor });
    w.combat.scene.tokens = tokens;
    const post = vi.fn();
    return { w, post, deps: baseDeps({ post, getScene: () => w.combat.scene, isPartyActor: (a) => a.type === "character", moduleCombatOn: () => w.combat }) };
  }
  it("a gallery whose room is missing posts no-room and no button", async () => {
    const { post, deps } = setup({ tiles: [] });
    await onActionMessage(msg, deps);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(deps.whisper.mock.calls[0][0]).toMatch(/room/);
    expect(post).not.toHaveBeenCalled();
  });
  it("a working gallery posts the button and no diagnosis", async () => {
    const { post, deps } = setup({});
    await onActionMessage(msg, deps);
    expect(post).toHaveBeenCalledTimes(1);
    expect(deps.whisper).not.toHaveBeenCalled();
  });
  it("a working gallery posts the button AND a sibling gallery with no token is still diagnosed", async () => {
    const { w, post, deps } = setup({});
    const broken = { ...w.h, id: "c-broken", tokenId: "t-b", token: null, actor: { ...gallery(), id: "act-broken" } };
    w.combat.combatants.push(broken);
    await onActionMessage(msg, deps);
    expect(post).toHaveBeenCalledTimes(1);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(deps.whisper.mock.calls[0][0]).toMatch(/token/);
  });
  it("a non-GM client posts nothing", async () => {
    const { deps } = setup({ tiles: [] });
    await onActionMessage(msg, { ...deps, isGM: () => false });
    expect(deps.whisper).not.toHaveBeenCalled();
  });
  it("a throwing diagnosis whisper does not stop the button for a working gallery's sibling", async () => {
    const { post, deps } = setup({ tiles: [] });
    await expect(onActionMessage(msg, { ...deps, whisper: vi.fn(async () => { throw new Error("x"); }) })).resolves.toBeUndefined();
    expect(post).not.toHaveBeenCalled();
  });
});
