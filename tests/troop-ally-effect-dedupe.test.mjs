import { describe, it, expect, vi } from 'vitest';
import { dedupeTroopCombatants, createCopiesOnEachSegment, sameOriginEffect } from '../scripts/troop-segments.mjs';

// #3479 follow-up (ops-verifier, live v0.134.460): the module's combatantTokens() turns every troop segment token that carries the
// encounter flag into a combatant (pf2e copies the first token's data, flags included, into the other segments), so ONE troop can be
// FOUR combatants. Each one reaches all four segment actors (own + actor.otherSegments), so "each ally" created four copies per segment.

function segmentActor(id, { troop = true } = {}) {
  const effects = [];
  const actor = {
    id, uuid: `Scene.s.Token.${id}.Actor.${id}`, name: `Seg ${id}`, type: 'npc', flags: {},
    system: { attributes: { hp: { value: 50, max: 50 } }, traits: { value: troop ? ['troop', 'humanoid'] : ['humanoid'] } },
    itemTypes: { effect: effects }, otherSegments: [],
    createEmbeddedDocuments: vi.fn(async (_t, sources) => {
      const made = sources.map((s, i) => ({ ...structuredClone(s), id: `${id}-fx${effects.length + i}`, parent: actor }));
      effects.push(...made);
      return made;
    }),
  };
  return actor;
}

/** `combatants` combatants over `n` segment actors; each combatant's own actor is one segment, the rest in `otherSegments` (own excluded: the LIVE shape). */
function troop(n, combatants) {
  const actors = Array.from({ length: n }, (_, i) => segmentActor(`s${i}`, { troop: n > 1 }));
  for (const a of actors) a.otherSegments = n > 1 ? actors.filter((x) => x !== a) : [];
  const cs = Array.from({ length: combatants }, (_, i) => {
    const actor = actors[i];
    const token = { id: `t${i}`, actor };
    return { id: `c${i}`, name: 'Battalion', isDefeated: false, actor, token, tokens: [token] };
  });
  return { actors, cs };
}

const ballad = (originActor = 'Actor.singer') => ({
  type: 'effect', name: 'Effect: Inspire Courage', flags: {},
  system: { rules: [], context: { origin: { actor: originActor, token: null, item: 'Item.song' } } },
});

describe('dedupeTroopCombatants', () => {
  it('keeps one combatant of a troop that is four combatants over four segment actors', () => {
    const { cs } = troop(4, 4);
    expect(dedupeTroopCombatants(cs)).toEqual([cs[0]]);
  });
  it('keeps the single combatant of a one-combatant troop', () => {
    const { cs } = troop(4, 1);
    expect(dedupeTroopCombatants(cs)).toEqual(cs);
  });
  it('leaves non-troop combatants and different troops alone, in order', () => {
    const a = troop(4, 4);
    const b = troop(4, 2);
    for (const x of b.actors) { x.id = `b-${x.id}`; x.uuid = `B.${x.uuid}`; }
    const lone = { id: 'p1', actor: segmentActor('pc', { troop: false }), token: { id: 'tp' } };
    const out = dedupeTroopCombatants([a.cs[0], lone, a.cs[1], b.cs[0], a.cs[2], b.cs[1]]);
    expect(out).toEqual([a.cs[0], lone, b.cs[0]]);
  });
  it('never throws on missing input', () => {
    expect(dedupeTroopCombatants(null)).toEqual([]);
    expect(dedupeTroopCombatants([null, {}])).toHaveLength(2);
  });
});

describe('createCopiesOnEachSegment with skipPresent (the ally-effect creators)', () => {
  it('four combatants sharing the segment actors: every segment actor ends with exactly ONE copy', async () => {
    const { actors, cs } = troop(4, 4);
    for (const c of cs) expect((await createCopiesOnEachSegment(c, ballad(), { skipPresent: true })).ok).toBe(true);
    for (const a of actors) expect(a.itemTypes.effect).toHaveLength(1);
  });
  it('without skipPresent the same four creates stack four copies (the live failure)', async () => {
    const { actors, cs } = troop(4, 4);
    for (const c of cs) await createCopiesOnEachSegment(c, ballad());
    for (const a of actors) expect(a.itemTypes.effect).toHaveLength(4);
  });
  it('one combatant: exactly one copy per segment', async () => {
    const { actors, cs } = troop(4, 1);
    expect((await createCopiesOnEachSegment(cs[0], ballad(), { skipPresent: true })).ok).toBe(true);
    for (const a of actors) expect(a.itemTypes.effect).toHaveLength(1);
  });
  it('a skipped own actor still reports ok with the existing effect as created', async () => {
    const { actors, cs } = troop(4, 2);
    await createCopiesOnEachSegment(cs[0], ballad(), { skipPresent: true });
    const r = await createCopiesOnEachSegment(cs[1], ballad(), { skipPresent: true });
    expect(r.ok).toBe(true);
    expect(r.created).toEqual([actors[1].itemTypes.effect[0]]);
  });
  it('a different caster of the same effect is not skipped', async () => {
    const { actors, cs } = troop(4, 1);
    await createCopiesOnEachSegment(cs[0], ballad('Actor.one'), { skipPresent: true });
    await createCopiesOnEachSegment(cs[0], ballad('Actor.two'), { skipPresent: true });
    for (const a of actors) expect(a.itemTypes.effect).toHaveLength(2);
  });
  it('a non-troop target gets one create per call as before', async () => {
    const { actors, cs } = troop(1, 1);
    await createCopiesOnEachSegment(cs[0], ballad(), { skipPresent: true });
    expect(actors[0].createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
});

describe('sameOriginEffect', () => {
  it('finds nothing when the source has no origin actor', () => {
    const a = segmentActor('x');
    a.itemTypes.effect.push({ name: 'Effect: Inspire Courage', system: { context: { origin: { actor: 'Actor.singer' } } } });
    expect(sameOriginEffect(a, { name: 'Effect: Inspire Courage', system: {} })).toBeNull();
    expect(sameOriginEffect(a, ballad())).toBeNull();
  });
});
