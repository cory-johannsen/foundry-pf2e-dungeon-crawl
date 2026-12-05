// tests/save-outcome-chosen-skill.test.mjs
import { describe, it, expect, vi } from 'vitest';
import { applyOutcomeEffects, pickTargetSkill } from '../scripts/save-outcome-effects.mjs';
import { describeOutcomeEffect } from '../scripts/npc-save-outcome-parse.mjs';

// #1609: Steal Knowledge -- the chosenSkillPair outcome kind.
const CORE = ['acrobatics', 'arcana', 'athletics', 'crafting', 'deception', 'diplomacy', 'intimidation', 'medicine', 'nature', 'occultism', 'performance', 'religion', 'society', 'stealth', 'survival', 'thievery'];

describe('pickTargetSkill (#1609)', () => {
  it('picks the highest modifier', () => {
    expect(pickTargetSkill({ arcana: { mod: 5 }, stealth: { mod: 9 }, nature: { mod: 2 } })).toBe('stealth');
  });
  it('breaks a tie alphabetically by slug', () => {
    expect(pickTargetSkill({ stealth: { mod: 7 }, arcana: { mod: 7 }, nature: { mod: 7 } })).toBe('arcana');
  });
  it('ignores Lore skills and any other key, even with the highest mod', () => {
    expect(pickTargetSkill({ 'warfare-lore': { mod: 20 }, perception: { mod: 18 }, nature: { mod: 3 } })).toBe('nature');
    expect(pickTargetSkill({ 'warfare-lore': { mod: 20 } })).toBeNull();
  });
  it('skips non-finite mods', () => {
    expect(pickTargetSkill({ arcana: { mod: NaN }, nature: { mod: undefined }, society: { mod: Infinity }, stealth: { mod: 1 } })).toBe('stealth');
  });
  it('null for empty or missing input', () => {
    expect(pickTargetSkill({})).toBeNull();
    expect(pickTargetSkill(null)).toBeNull();
  });
  it('knows all 16 core skills', () => {
    for (const slug of CORE) expect(pickTargetSkill({ [slug]: { mod: 1 } })).toBe(slug);
  });
});

const PAIR = (magnitude = 1) => ({ kind: 'chosenSkillPair', pick: 'targetHighest', magnitude, durationSeconds: 60 });

function setup({ skills = { arcana: { mod: 4, label: 'Arcana' }, stealth: { mod: 9, label: 'Stealth' } }, targetExisting = [], dragonExisting = [], failDragon = false } = {}) {
  const make = (uuid, existing, fail) => {
    const created = [];
    const actor = {
      uuid,
      level: 10,
      itemTypes: { effect: existing },
      deleted: [],
      createEmbeddedDocuments: vi.fn(async (_t, [source]) => {
        if (fail) throw new Error('create failed');
        const item = { ...source, id: `${uuid}-${created.length + 1}` };
        created.push(item);
        existing.push(item);
        return [item];
      }),
      deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
        actor.deleted.push(...ids);
        for (const id of ids) {
          const i = existing.findIndex((e) => e.id === id);
          if (i >= 0) existing.splice(i, 1);
        }
        return [];
      }),
    };
    return { actor, created };
  };
  const target = make('Actor.pc', targetExisting, false);
  const dragon = make('Actor.dragon', dragonExisting, failDragon);
  target.actor.skills = skills;
  return {
    target,
    dragon,
    ctx: {
      combatant: { actor: dragon.actor, token: { id: 'tDragon', uuid: 'Token.dragon' } },
      item: { uuid: 'Item.sk', name: 'Steal Knowledge' },
      target: { name: 'Hero', actor: target.actor, token: { id: 'tHero', uuid: 'Token.hero' } },
      dc: 28,
    },
  };
}

const rule = (e) => e.system.rules[0];

describe('applyChosenSkillPair (#1609)', () => {
  it('failure: -1 on the target and +1 on the dragon for the picked skill, 60 s, shared useId, agent-tagged', async () => {
    const { ctx, target, dragon } = setup();
    const lines = await applyOutcomeEffects(ctx, [PAIR(1)]);
    expect(target.created).toHaveLength(1);
    expect(dragon.created).toHaveLength(1);
    const [t] = target.created;
    const [d] = dragon.created;
    expect(rule(t)).toMatchObject({ key: 'FlatModifier', selector: 'stealth', type: 'status', value: -1 });
    expect(rule(d)).toMatchObject({ key: 'FlatModifier', selector: 'stealth', type: 'status', value: 1 });
    expect(t.name).toBe('Steal Knowledge (Stealth)');
    expect(d.name).toBe('Steal Knowledge (Stealth)');
    expect(t.system.duration).toMatchObject({ value: 1, unit: 'minutes' });
    expect(d.system.duration).toMatchObject({ value: 1, unit: 'minutes' });
    const tf = t.flags['pf2e-dungeon-crawl'];
    const df = d.flags['pf2e-dungeon-crawl'];
    expect(tf.agentSelfEffect).toBe(true);
    expect(df.agentSelfEffect).toBe(true);
    expect(tf.saveOutcome).toEqual({ kind: 'chosenSkillPair' });
    expect(tf.stealKnowledge).toMatchObject({ role: 'target', sourceTokenId: 'tDragon', targetTokenId: 'tHero', sourceActorUuid: 'Actor.dragon', targetActorUuid: 'Actor.pc', skill: 'stealth' });
    expect(df.stealKnowledge).toMatchObject({ role: 'source', sourceTokenId: 'tDragon', targetTokenId: 'tHero', skill: 'stealth' });
    expect(tf.stealKnowledge.useId).toBeTruthy();
    expect(tf.stealKnowledge.useId).toBe(df.stealKnowledge.useId);
    expect(t.system.context.origin.actor).toBe('Actor.dragon');
    expect(d.system.context.origin.actor).toBe('Actor.dragon');
    expect(d.system.context.target.actor).toBe('Actor.dragon');
    expect(lines).toEqual(['Steal Knowledge: -1/+1 to Stealth']);
  });

  it('critical failure magnitude 2 gives -2/+2', async () => {
    const { ctx, target, dragon } = setup();
    await applyOutcomeEffects(ctx, [PAIR(2)]);
    expect(rule(target.created[0]).value).toBe(-2);
    expect(rule(dragon.created[0]).value).toBe(2);
  });

  it('a prior pair for the same dragon + target + skill is deleted first; another skill is kept', async () => {
    const flag = (skill, useId) => ({ 'pf2e-dungeon-crawl': { stealKnowledge: { useId, sourceTokenId: 'tDragon', targetTokenId: 'tHero', skill } } });
    const { ctx, target, dragon } = setup({
      targetExisting: [{ id: 'oldT', flags: flag('stealth', 'u1') }, { id: 'keepT', flags: flag('arcana', 'u2') }],
      dragonExisting: [{ id: 'oldD', flags: flag('stealth', 'u1') }, { id: 'keepD', flags: flag('arcana', 'u2') }],
    });
    await applyOutcomeEffects(ctx, [PAIR(1)]);
    expect(target.actor.deleted).toEqual(['oldT']);
    expect(dragon.actor.deleted).toEqual(['oldD']);
    expect(target.actor.itemTypes.effect.map((e) => e.id)).toContain('keepT');
    expect(target.actor.itemTypes.effect).toHaveLength(2);
    expect(dragon.actor.itemTypes.effect).toHaveLength(2);
  });

  it('a pair from another dragon or target is not replaced', async () => {
    const other = { 'pf2e-dungeon-crawl': { stealKnowledge: { useId: 'u9', sourceTokenId: 'tOther', targetTokenId: 'tHero', skill: 'stealth' } } };
    const { ctx, target } = setup({ targetExisting: [{ id: 'x', flags: other }] });
    await applyOutcomeEffects(ctx, [PAIR(1)]);
    expect(target.actor.deleted).toEqual([]);
  });

  it('no pickable skill creates nothing and says so', async () => {
    const { ctx, target, dragon } = setup({ skills: { 'x-lore': { mod: 9 } } });
    const lines = await applyOutcomeEffects(ctx, [PAIR(1)]);
    expect(target.created).toHaveLength(0);
    expect(dragon.created).toHaveLength(0);
    expect(lines).toEqual(['Steal Knowledge: no skill to affect']);
  });

  it('a failing dragon effect rolls back the target effect and is reported by hand without stopping others', async () => {
    const { ctx, target } = setup({ failDragon: true });
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const lines = await applyOutcomeEffects(ctx, [PAIR(1), { kind: 'dropHeldItems' }]);
    err.mockRestore();
    expect(lines[0]).toContain('apply by hand');
    expect(lines).toHaveLength(2);
    expect(target.actor.itemTypes.effect).toHaveLength(0);
  });

  it('describeOutcomeEffect', () => {
    expect(describeOutcomeEffect(PAIR(1))).toBe("Steal Knowledge: -1/+1 to the target's highest skill");
    expect(describeOutcomeEffect({ ...PAIR(2), skill: 'arcana' })).toBe('Steal Knowledge: -2/+2 to Arcana');
  });
});
