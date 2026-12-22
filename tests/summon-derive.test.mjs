import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import {
  mountRankFor,
  speedsForRank,
  deriveMountStats,
  summonerStatsOf,
} from "../scripts/summon-derive.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1909: a missing pf2e data directory skips; a present one at the wrong version fails.
const data = checkPf2eDataDir();

const { summoners } = JSON.parse(
  readFileSync(new URL("./fixtures/phantom-mount-summoners.json", import.meta.url), "utf8"),
);

const summonerOf = (s) => ({
  level: s.level,
  hp: { max: s.hp },
  ac: s.ac,
  fortitude: s.fortitude,
  reflex: s.reflex,
  will: s.will,
});

describe("mountRankFor (#1069)", () => {
  it.each([[1, 2], [4, 2], [6, 3], [8, 4], [10, 5], [12, 6], [20, 6]])("level %i -> rank %i", (level, rank) => {
    expect(mountRankFor(level)).toBe(rank);
  });
});

describe("speedsForRank (Marvelous Mount heightening)", () => {
  it("follows the spell's heightening table", () => {
    expect(speedsForRank(2)).toEqual({ land: 40, fly: null, walkOnWater: false });
    expect(speedsForRank(3)).toEqual({ land: 40, fly: null, walkOnWater: true, endsOnGround: true });
    expect(speedsForRank(4)).toEqual({ land: 60, fly: null, walkOnWater: true });
    expect(speedsForRank(5)).toEqual({ land: 60, fly: 60, walkOnWater: true, endsOnSurface: true });
    expect(speedsForRank(6)).toEqual({ land: 80, fly: 80, walkOnWater: true });
  });

  it("#3471: only rank 3 'must end its turn on solid ground or sink'; ranks 4-6 carry no condition", () => {
    expect([2, 3, 4, 5, 6].map((r) => speedsForRank(r).endsOnGround === true)).toEqual([false, true, false, false, false]);
    expect([2, 3, 4, 5, 6].map((r) => deriveMountStats({ summoner: { level: r * 2, hp: { max: 90 }, ac: 20, fortitude: 10, reflex: 10, will: 10 } }).walkOnWaterEndsOnGround === true)).toEqual([false, true, false, false, false]);
  });
});

describe("#3614: the rank-5 'must end its turn on a surface or fall' clause", () => {
  it("only rank 5 carries it (the 4th and 6th ranks drop the clause)", () => {
    expect([2, 3, 4, 5, 6].map((r) => speedsForRank(r).endsOnSurface === true)).toEqual([false, false, false, true, false]);
    expect([2, 3, 4, 5, 6].map((r) => deriveMountStats({ summoner: { level: r * 2, hp: { max: 90 }, ac: 20, fortitude: 10, reflex: 10, will: 10 } }).flyEndsOnSurface === true)).toEqual([false, false, false, true, false]);
  });
});

describe("deriveMountStats", () => {
  const base = { level: 8, hp: { max: 175 }, ac: 30, fortitude: 20, reflex: 18, will: 16 };

  it("applies the -4 offsets and one-third HP, size lg, speeds by rank", () => {
    const d = deriveMountStats({ summoner: base });
    expect(d).toMatchObject({
      rank: 4, level: 8, size: "lg", hp: { max: 58 }, ac: 26,
      saves: { fortitude: 16, reflex: 14, will: 12 },
      speeds: { land: 60, fly: null, walkOnWater: true }, walkOnWater: true,
      traits: ["summoned", "minion"],
    });
  });

  it("rounds HP down", () => {
    const hp = (n) => deriveMountStats({ summoner: { ...base, hp: { max: n } } }).hp.max;
    expect([hp(175), hp(176), hp(177)]).toEqual([58, 58, 59]);
  });

  it("level 12 is rank 6 (80/80)", () => {
    const d = deriveMountStats({ summoner: { ...base, level: 12 } });
    expect(d.rank).toBe(6);
    expect(d.speeds).toEqual({ land: 80, fly: 80, walkOnWater: true });
  });

  it("honours explicit spellRank, offsets and divisor", () => {
    const d = deriveMountStats({ summoner: base, spellRank: 2, offsets: { ac: -2, save: -1 }, hpDivisor: 5 });
    expect(d).toMatchObject({ rank: 2, ac: 28, hp: { max: 35 }, saves: { fortitude: 19, reflex: 17, will: 15 } });
  });

  it("throws TypeError on a missing or non-finite statistic", () => {
    expect(() => deriveMountStats({ summoner: { ...base, ac: undefined } })).toThrow(TypeError);
    expect(() => deriveMountStats({ summoner: { ...base, reflex: NaN } })).toThrow(TypeError);
    expect(() => deriveMountStats({ summoner: { ...base, hp: {} } })).toThrow(TypeError);
    expect(() => deriveMountStats({})).toThrow(TypeError);
  });
});

describe("oracle: the real graveknights' printed steed headers (#1069)", () => {
  const numbers = (header) => ({
    ac: Number(/AC (\d+)/.exec(header)[1]),
    fortitude: Number(/Fort \+(\d+)/.exec(header)[1]),
    reflex: Number(/Ref \+(\d+)/.exec(header)[1]),
    will: Number(/Will \+(\d+)/.exec(header)[1]),
    hp: Number((/HP (\d+)/.exec(header) ?? /(\d+) Hit Points/.exec(header))[1]),
  });

  it("has both fixture summoners", () => {
    expect(summoners.map((s) => s.name)).toEqual(["graveknight", "graveknight-warmaster"]);
  });

  for (const s of summoners) {
    it(`${s.name}: derived HP and saves equal the printed header; AC equals it (or the recorded erratum)`, () => {
      const printed = numbers(s.printedHeader);
      const d = deriveMountStats({ summoner: summonerOf(s) });
      expect(d.hp.max).toBe(printed.hp);
      expect(d.saves).toEqual({ fortitude: printed.fortitude, reflex: printed.reflex, will: printed.will });
      // Warmaster's printed AC is one above the stated "4 lower" rule; the fixture records it.
      expect(d.ac).toBe(s.acErratum ? printed.ac - 1 : printed.ac);
    });
  }
});

describe("summonerStatsOf", () => {
  const actor = (over = {}) => ({
    system: { details: { level: { value: 10 } }, attributes: { hp: { max: 175 }, ac: { value: 31 } } },
    saves: { fortitude: { mod: 21 }, reflex: { mod: 19 }, will: { mod: 18 } },
    ...over,
  });

  it("reads the prepared statistics", () => {
    expect(summonerStatsOf(actor())).toEqual({
      level: 10, hp: { max: 175 }, ac: 31, fortitude: 21, reflex: 19, will: 18,
    });
  });

  it("is null when any statistic is not a finite number", () => {
    expect(summonerStatsOf(actor({ saves: { fortitude: { mod: 21 }, reflex: { mod: NaN }, will: { mod: 18 } } }))).toBeNull();
    expect(summonerStatsOf(null)).toBeNull();
    expect(summonerStatsOf({ system: {} })).toBeNull();
  });
});

// The fixture's summoner numbers are copied from the installed pf2e packs; when
// that data checkout is available (~/pf2e-data or PF2E_DATA_PACKS_DIR), confirm the copy is
// faithful and that the printed headers match the real ability text.
const PACKS = data.packsDir;
describe.skipIf(data.missing)("oracle fixture matches the installed pf2e packs (#1069)", () => {
  beforeAll(() => { requirePf2eDataDir(); });
  for (const s of summoners) {
    it(`${s.name}: statistics and Phantom Mount header`, () => {
      const actor = JSON.parse(readFileSync(`${PACKS}/${s.pack}/${s.name}.json`, "utf8"));
      expect(actor.system.details.level.value).toBe(s.level);
      expect(actor.system.attributes.hp.max).toBe(s.hp);
      expect(actor.system.attributes.ac.value).toBe(s.ac);
      expect(actor.system.saves.fortitude.value).toBe(s.fortitude);
      expect(actor.system.saves.reflex.value).toBe(s.reflex);
      expect(actor.system.saves.will.value).toBe(s.will);
      const ability = actor.items.find((i) => i.name === "Phantom Mount");
      const firstParagraph = /<p>(.*?)<\/p>/s.exec(ability.system.description.value)[1];
      expect(firstParagraph).toBe(s.printedHeader);
    });
  }
});
