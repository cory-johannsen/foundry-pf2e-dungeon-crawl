import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { actorMatchesNames, validateAllyAreaTable } from "../scripts/npc-ally-area-table.mjs";
import { allyMatchesBuffFilter } from "../scripts/combat-leaves-2.mjs";

// #2468: a renamed swarm is still matched by its compendium source. Live shape (reporter's read of 18 NPCs, 2026-12-12): `actor.slug` and
// `actor.system.slug` are null, `actor._stats.compendiumSource` is "Compendium.pf2e.<pack>.Actor.<16-char id>" (also on the token's actor),
// `flags.core.sourceId` is unset. Ids read from the pf2e 8.7.2 pack JSON (_id of the two actors).
const SWARM = "ksJuhQGIyTejZYWS", DAMNED = "Kz35FBcrdy5ej0Lr", GORUM = "VUnzeDyz7gkJbS15";
const { entries } = validateAllyAreaTable(JSON.parse(readFileSync(new URL("../data/npc-ally-area-effects.json", import.meta.url), "utf8")));
const spawning = entries.find((e) => e.name === "Chaotic Spawning").filters.find((f) => f.type === "nameMatches");
const live = (name, over = {}) => ({ name, slug: null, system: { slug: null }, _stats: { compendiumSource: null }, flags: {}, ...over });
const fromPack = (id, pack = "pathfinder-monster-core") => ({ _stats: { compendiumSource: `Compendium.pf2e.${pack}.Actor.${id}` } });

describe("Chaotic Spawning's list carries the two pack ids (#2468)", () => {
  it("names stay as the last fallback, ids are the real 16-character _ids", () => {
    expect(spawning.value).toEqual(["Vescavor Swarm", "Damned Vescavor Swarm", SWARM, DAMNED]);
  });
  it("a swarm renamed 'Buzzing Cloud' still matches by its live compendium source", () => {
    expect(actorMatchesNames(live("Buzzing Cloud", fromPack(SWARM)), spawning.value)).toBe(true);
  });
  it("the Damned Vescavor Swarm (PFS pack) renamed still matches", () => {
    expect(actorMatchesNames(live("Rotting Cloud", fromPack(DAMNED, "pfs-season-6-bestiary")), spawning.value)).toBe(true);
  });
  it("a token's actor source works the same, and so does flags.core.sourceId for a world imported another way", () => {
    expect(actorMatchesNames(live("Cloud", { flags: { core: { sourceId: `Compendium.pf2e.pathfinder-monster-core.Actor.${SWARM}` } } }), spawning.value)).toBe(true);
    expect(actorMatchesNames(live("Cloud", { token: { actor: fromPack(SWARM) } }), spawning.value)).toBe(true);
  });
  it("a creature with no source still matches by name, and a copy without a source or name does not", () => {
    expect(actorMatchesNames(live("Vescavor Swarm"), spawning.value)).toBe(true);
    expect(actorMatchesNames(live("Damned Vescavor Swarm"), spawning.value)).toBe(true);
    expect(actorMatchesNames(live("Buzzing Cloud"), spawning.value)).toBe(false);
  });
  it("a creature with another id and another name is not matched (the queen's own id too)", () => {
    expect(actorMatchesNames(live("Wasp Swarm", fromPack("mOr6eIUhNuggjCKH")), spawning.value)).toBe(false);
    expect(actorMatchesNames(live("Wasp Swarm", fromPack("AAAAAAAAAAAAAAAA")), spawning.value)).toBe(false);
  });
  it("a bare id string in an unrelated source field never matches (only the last path segment of a source does)", () => {
    expect(actorMatchesNames(live("Cloud", { _stats: { compendiumSource: `${SWARM}x.y` } }), spawning.value)).toBe(false);
  });
});

describe("Commanding Shout is unchanged (regression)", () => {
  const shout = entries.find((e) => e.filters?.some((f) => f.type === "nameMatches" && f.value.includes(GORUM)));
  it("its id still matches a renamed Gorumite Infantry, and its list is untouched", () => {
    expect(shout).toBeTruthy();
    const f = shout.filters.find((x) => x.type === "nameMatches");
    expect(actorMatchesNames(live("Dagger Squad", fromPack(GORUM, "pfs-season-5-bestiary")), f.value)).toBe(true);
    expect(actorMatchesNames(live("Dagger Squad", fromPack("AAAAAAAAAAAAAAAA")), f.value)).toBe(false);
  });
});

describe("the real buff filter (combat-leaves-2) with the shipped descriptor", () => {
  it("offers a renamed swarm with the live source shape", () => {
    expect(allyMatchesBuffFilter(spawning, live("Buzzing Cloud", fromPack(SWARM)), live("Queen"))).toBe(true);
    expect(allyMatchesBuffFilter(spawning, live("Wasp Swarm"), live("Queen"))).toBe(false);
  });
});
