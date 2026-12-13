// #2277 WIRING (owner lesson from #2663: a step the fixtures skip failed live): Ostentatious Reload offered through the REAL turn
// builder, getPendingAgentTurn -> buildPendingAgentTurn (computeGunslingerVocabularyEntries -> buildFeatVocabulary ->
// buildFeatCandidates). Real feat text, real flintlock pistol and ammunition data; nothing here calls a builder directly.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { setMisfireRule } from "../scripts/firearm-state.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { liveWeapon, osSetup, pistol, turnState } from "./helpers/ostentatious-fixture.mjs";

beforeEach(() => installGlobals());
afterEach(() => { setMisfireRule(null); vi.restoreAllMocks(); });

const ours = (list) => list.filter((e) => e.gunslingerKind === "ostentatiousReload");
const offered = async (s) => ours((await getPendingAgentTurn(s.combat)).featVocabulary);

describe("the real turn builder offers Ostentatious Reload with two held one-handed firearms", () => {
  it.each([[1, 0], [1, 1], [0, 0]])("is offered once at cost 1 with no target and both weapons (rounds %s/%s)", async (a, b) => {
    const s = osSetup({ weapons: [pistol({ rounds: a }), pistol({ rounds: b })] });
    const entries = await offered(s);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ type: "feat", kind: "gunslinger", cost: 1, targetId: null, weaponId: s.weapons[0].id, secondWeaponId: s.weapons[1].id, slug: "gunslinger:ostentatious-reload" });
    expect(entries[0].effectSummary).toMatch(/Performance/);
    expect(entries[0].traits).toEqual([]); // the entry carries only the gating traits (flourish, attack, ...); this feat has none
  });
  it("is offered even with no foe in sight (it only reloads)", async () => {
    const s = osSetup();
    s.combat.combatants = [s.gunslinger];
    expect(await offered(s)).toHaveLength(1);
  });
  it("is not gated on the owner-pinned misfire rule (its text has no misfire)", async () => {
    setMisfireRule({ pinned: false });
    expect(await offered(osSetup())).toHaveLength(1);
  });
  it("is not offered with one weapon, a crossbow, a two-handed firearm or a third held weapon", async () => {
    expect(await offered(osSetup({ weapons: [pistol({ rounds: 1 })] }))).toEqual([]);
    expect(await offered(osSetup({ weapons: [pistol({ rounds: 1 }), liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 })] }))).toEqual([]);
    expect(await offered(osSetup({ weapons: [pistol({ rounds: 1 }), liveWeapon("arquebus", { handsHeld: 2, rounds: 1 })] }))).toEqual([]);
    expect(await offered(osSetup({ weapons: [pistol(), pistol(), liveWeapon("dagger", { handsHeld: 1 })] }))).toEqual([]);
  });
  it("is not offered with no actions left, without the feat, without a readable Performance skill, or when the text drifted", async () => {
    expect(await offered(osSetup({ actions: 0 }))).toEqual([]);
    expect(await offered(osSetup({ withFeat: false }))).toEqual([]);
    expect(await offered(osSetup({ performance: false }))).toEqual([]);
    const drifted = osSetup();
    drifted.feat.system.description.value = drifted.feat.system.description.value.replace("two rounds", "three rounds");
    expect(await offered(drifted)).toEqual([]);
  });
  it("is still offered after a finisher (no attack trait) and after a flourish", async () => {
    const s = osSetup();
    turnState(s.combat).finisherUsed = true;
    turnState(s.combat).flourishUsed = true;
    expect(await offered(s)).toHaveLength(1);
  });
  it("a persisted pick becomes a real candidate carrying both weapons, no target and the feat's cost", async () => {
    const s = osSetup();
    const [entry] = await offered(s);
    turnState(s.combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: null, rationale: "r" }];
    const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.type === "feat" && c.gunslingerKind === "ostentatiousReload");
    expect(candidate).toMatchObject({ kind: "gunslinger", targetId: null, weaponId: s.weapons[0].id, secondWeaponId: s.weapons[1].id, cost: 1, itemId: s.feat.id });
  });
});
