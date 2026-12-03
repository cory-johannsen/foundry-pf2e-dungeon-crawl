// tests/npc-brain-collect.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi } from 'vitest';
import {
  BRAIN_BLISTER_MAX, readBrainState, emptyBlisters, writeBrainState, syncBrainStupefied,
  recognizeCollectBrain, brainLossProfile,
} from '../scripts/npc-brain-collect.mjs';
import { parseSelfAbility, describeNpcSelfAbility } from '../scripts/npc-self-parse.mjs';

// #1062: real compiled text, read from the pf2e packs.
const passives = JSON.parse(readFileSync(new URL('./fixtures/npc-brain-passives.json', import.meta.url), 'utf8'));
const jah = passives['jah-tohl'];
const collector = passives['brain-collector'];

const withText = (item, html) => ({ ...item, system: { ...item.system, description: { value: html } } });

describe('recognizeCollectBrain / parseSelfAbility (#1062)', () => {
  it('parses the jah-tohl Collect Brain as corpseCollect with a 20 heal', () => {
    expect(parseSelfAbility(jah['Collect Brain'])).toMatchObject({
      family: 'corpseCollect', cost: 1, requirements: [],
      params: { maxAgeSeconds: 60, reach: 'melee', heal: 20, resource: 'brain-blister' },
    });
  });

  it('parses the brain collector Collect Brain with no heal (its passives share the jah-tohl shape)', () => {
    expect(parseSelfAbility(collector['Collect Brain'])).toMatchObject({ family: 'corpseCollect', params: { heal: null } });
  });

  it('is null for modified text (extra sentence, a dice heal, another window, a different heal verb)', () => {
    const base = jah['Collect Brain'].system.description.value;
    expect(parseSelfAbility(withText(jah['Collect Brain'], base.replace('</p>', ' It then Strides.</p>')))).toBeNull();
    expect(parseSelfAbility(withText(jah['Collect Brain'], base.replace('@Damage[20[healing]]', '@Damage[2d6[healing]]')))).toBeNull();
    expect(parseSelfAbility(withText(jah['Collect Brain'], base.replace('1 minute', '1 hour')))).toBeNull();
    expect(parseSelfAbility(withText(jah['Collect Brain'], base.replace('heal @', 'harm @')))).toBeNull();
  });

  it('recognizeCollectBrain is null without the injected helpers being satisfied by a labelled block', () => {
    const labelled = withText(jah['Collect Brain'], '<p><strong>Requirements</strong> x</p><hr /><p><strong>Effect</strong> The jah-tohl extracts the brain of a creature within its reach that has been dead for no more than 1 minute. It can then use an Interact action to secure the brain in one of its empty brain blisters and heal @Damage[20[healing]] Hit Points.</p>');
    expect(parseSelfAbility(labelled)).toBeNull();
    expect(recognizeCollectBrain(null, {})).toBeNull();
  });

  it('describes a corpseCollect entry per corpse', () => {
    const d = parseSelfAbility(jah['Collect Brain']);
    expect(describeNpcSelfAbility(d, { corpse: { name: 'Goblin', ageLabel: 'just now' } })).toBe('collect a brain from Goblin (died just now)');
  });

  it('describes the Secure Brain follow-up', () => {
    expect(describeNpcSelfAbility({ family: 'brainSecure', params: { heal: 20 } }, {})).toBe('secure the brain: +20 HP, Stupefied N -> N-1');
  });
});

describe('brainLossProfile (#1062)', () => {
  it('reads the DC from the actor own Brain Loss item (26 jah-tohl, 29 collector)', () => {
    const actorOf = (set) => ({ items: Object.values(set) });
    expect(brainLossProfile(actorOf(jah))).toEqual({ dc: 26 });
    expect(brainLossProfile(actorOf(collector))).toEqual({ dc: 29 });
  });
  it('is null without a Brain Blisters passive or with unrecognized Brain Loss text', () => {
    expect(brainLossProfile({ items: [jah['Brain Loss']] })).toBeNull();
    expect(brainLossProfile({ items: [jah['Brain Blisters'], withText(jah['Brain Loss'], '<p>other</p>')] })).toBeNull();
  });
});

describe('brain state (#1062)', () => {
  const actorWith = (flag) => ({ getFlag: (m, k) => (m === 'pf2e-dungeon-crawl' && k === 'brainState' ? flag : undefined) });
  it('defaults to a full set of blisters when the flag is absent or malformed', () => {
    const full = { filled: 7, destroyed: 0, heldBrain: null };
    expect(readBrainState(actorWith(undefined))).toEqual(full);
    expect(readBrainState(actorWith('x'))).toEqual(full);
    expect(readBrainState(actorWith({ filled: -1, destroyed: 0 }))).toEqual(full);
    expect(readBrainState(actorWith({ filled: 5, destroyed: 4 }))).toEqual(full);
    expect(readBrainState(actorWith({ filled: 'a', destroyed: 0 }))).toEqual(full);
  });
  it('reads a valid flag', () => {
    const held = { fromCorpse: 'u', name: 'Goblin', collectedAt: 5 };
    expect(readBrainState(actorWith({ filled: 3, destroyed: 1, heldBrain: held }))).toEqual({ filled: 3, destroyed: 1, heldBrain: held });
    expect(readBrainState(actorWith({ filled: 3, destroyed: 1, heldBrain: { bad: 1 } })).heldBrain).toBeNull();
  });
  it('empty = 7 - filled - destroyed', () => {
    expect(BRAIN_BLISTER_MAX).toBe(7);
    expect(emptyBlisters({ filled: 7, destroyed: 0 })).toBe(0);
    expect(emptyBlisters({ filled: 3, destroyed: 1 })).toBe(3);
    expect(emptyBlisters({ filled: 0, destroyed: 7 })).toBe(0);
  });
  it('writeBrainState merges a patch onto the current state', async () => {
    const setFlag = vi.fn().mockResolvedValue();
    const actor = { getFlag: () => ({ filled: 4, destroyed: 1, heldBrain: null }), setFlag };
    await writeBrainState(actor, { filled: 5 });
    expect(setFlag).toHaveBeenCalledWith('pf2e-dungeon-crawl', 'brainState', { filled: 5, destroyed: 1, heldBrain: null });
  });
});

describe('syncBrainStupefied (#1062)', () => {
  const makeActor = ({ filled = 4, destroyed = 0, conditions = [] } = {}) => {
    const state = { filled, destroyed, heldBrain: null };
    const list = [...conditions];
    const actor = {
      getFlag: () => state,
      get items() { return list; },
      increaseCondition: vi.fn(async (slug) => {
        let c = list.find((i) => i.slug === slug && i.flags?.['pf2e-dungeon-crawl']?.brainBlisters);
        if (!c) { c = { slug, system: { value: { value: 0 } }, flags: { 'pf2e-dungeon-crawl': { brainBlisters: true } } }; list.push(c); }
        c.system.value.value += 1;
      }),
      decreaseCondition: vi.fn(async (slug, opts) => {
        const c = list.find((i) => i.slug === slug && i.flags?.['pf2e-dungeon-crawl']?.brainBlisters);
        if (!c) return;
        if (opts?.forceRemove) list.splice(list.indexOf(c), 1);
        else c.system.value.value -= 1;
      }),
    };
    return { actor, list, state };
  };
  const tagged = (list) => list.find((i) => i.slug === 'stupefied' && i.flags?.['pf2e-dungeon-crawl']?.brainBlisters);

  it('sets Stupefied to the empty count (3 empty -> 3)', async () => {
    const { actor, list } = makeActor({ filled: 4 });
    await syncBrainStupefied(actor);
    expect(tagged(list).system.value.value).toBe(3);
  });
  it('updates to 2, and removes at 0', async () => {
    const { actor, list, state } = makeActor({ filled: 4 });
    await syncBrainStupefied(actor);
    state.filled = 5;
    await syncBrainStupefied(actor);
    expect(tagged(list).system.value.value).toBe(2);
    state.filled = 7;
    await syncBrainStupefied(actor);
    expect(tagged(list)).toBeUndefined();
  });
  it('leaves an untagged Stupefied alone', async () => {
    const other = { slug: 'stupefied', system: { value: { value: 2 } }, flags: {} };
    const { actor, list } = makeActor({ filled: 7, conditions: [other] });
    await syncBrainStupefied(actor);
    expect(list).toContain(other);
    expect(other.system.value.value).toBe(2);
    expect(actor.decreaseCondition).not.toHaveBeenCalled();
  });
  it('swallows a rejection from increaseCondition', async () => {
    const { actor } = makeActor({ filled: 4 });
    actor.increaseCondition.mockRejectedValue(new Error('boom'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(syncBrainStupefied(actor)).resolves.toBeUndefined();
    warn.mockRestore();
  });
});

describe('syncBrainStupefied with a foreign Stupefied (#1062)', () => {
  it('does not create or change a tagged condition while an untagged one exists', async () => {
    const other = { slug: 'stupefied', system: { value: { value: 1 } }, flags: {} };
    const actor = {
      getFlag: () => ({ filled: 4, destroyed: 0, heldBrain: null }),
      items: [other],
      increaseCondition: vi.fn(), decreaseCondition: vi.fn(),
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await syncBrainStupefied(actor);
    warn.mockRestore();
    expect(actor.increaseCondition).not.toHaveBeenCalled();
    expect(actor.decreaseCondition).not.toHaveBeenCalled();
  });
});
