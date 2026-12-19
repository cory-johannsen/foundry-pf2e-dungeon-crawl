import { describe, it, expect } from "vitest";
import { systemPreCreate } from "./helpers/effect-precreate.mjs";

// #2671: the helper reproduces pf2e 8.7.2's EffectPF2e._preCreate overwrite (origin combatant, then the viewed combat's, then null).
const src = () => ({ system: { start: { value: 5, initiative: 99 } } });
const o = (over) => ({ owned: true, worldTime: 1000, ...over });
describe("systemPreCreate", () => {
  it("origin initiative wins, then the viewed combat's, then null", () => {
    let s = src(); systemPreCreate(s, o({ originInitiative: 7, viewedInitiative: 3 })); expect(s.system.start).toEqual({ value: 1000, initiative: 7 });
    s = src(); systemPreCreate(s, o({ viewedInitiative: 3 })); expect(s.system.start).toEqual({ value: 1000, initiative: 3 });
    s = src(); systemPreCreate(s, o({})); expect(s.system.start).toEqual({ value: 1000, initiative: null });
    s = src(); systemPreCreate(s, o({ originInitiative: 0, viewedInitiative: 3 })); expect(s.system.start.initiative).toBe(0);
  });
  it("an unowned effect is untouched", () => {
    const s = src(); systemPreCreate(s, o({ owned: false })); expect(s.system.start).toEqual({ value: 5, initiative: 99 });
  });
});
