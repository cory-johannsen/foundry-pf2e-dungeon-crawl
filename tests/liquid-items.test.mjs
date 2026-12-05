import { describe, it, expect } from 'vitest';
import { isLiquidItem, atRiskItems, LIQUID_CATEGORIES, LIQUID_TRAITS } from '../scripts/liquid-items.mjs';

// #1610: which items Corrupt Water can destroy. The system shapes below are
// hand-built with the same `system` fields as the pf2e pack JSON (read from
// packs/pf2e/equipment: healing-potion-minor, elixir-of-life-minor,
// burial-oil-greater).
const item = (id, type, system) => ({ id, name: id, type, system });
const potion = (id, level, quantity = 1, extra = {}) =>
  item(id, 'consumable', { category: 'potion', traits: { value: ['consumable', 'magical', 'potion'] }, level: { value: level }, quantity, ...extra });
const elixir = (id, level, quantity = 1) =>
  item(id, 'consumable', { category: 'elixir', traits: { value: ['alchemical', 'consumable', 'elixir'] }, level: { value: level }, quantity });
const oil = (id, level, quantity = 1) =>
  item(id, 'consumable', { category: 'oil', traits: { value: ['consumable', 'magical', 'oil'] }, level: { value: level }, quantity });
const actorOf = (...items) => ({ items });

describe('isLiquidItem (#1610)', () => {
  it('accepts potion and oil category consumables and elixir/potion/oil traits', () => {
    expect(isLiquidItem(potion('p', 1))).toBe(true);
    expect(isLiquidItem(oil('o', 1))).toBe(true);
    expect(isLiquidItem(elixir('e', 1))).toBe(true);
    expect(isLiquidItem(item('x', 'consumable', { category: 'other', traits: { value: ['potion'] } }))).toBe(true);
  });
  it('rejects scrolls, weapons and non-consumables even with a liquid trait', () => {
    expect(isLiquidItem(item('s', 'consumable', { category: 'scroll', traits: { value: ['consumable', 'magical'] } }))).toBe(false);
    expect(isLiquidItem(item('w', 'weapon', { traits: { value: ['oil'] } }))).toBe(false);
    expect(isLiquidItem(item('t', 'equipment', { category: 'potion', traits: { value: ['potion'] } }))).toBe(false);
    expect(isLiquidItem(null)).toBe(false);
    expect(isLiquidItem({})).toBe(false);
  });
  it('exposes frozen tables', () => {
    expect(Object.isFrozen(LIQUID_CATEGORIES)).toBe(true);
    expect(Object.isFrozen(LIQUID_TRAITS)).toBe(true);
    expect([...LIQUID_CATEGORIES].sort()).toEqual(['oil', 'potion']);
    expect([...LIQUID_TRAITS].sort()).toEqual(['elixir', 'oil', 'potion']);
  });
});

describe('atRiskItems (#1610)', () => {
  it('lists liquid items strictly below the dragon level, with name, quantity and level', () => {
    const a = actorOf(potion('low', 3, 4), potion('equal', 11), potion('high', 12), oil('oil', 10), elixir('elx', 1, 2));
    expect(atRiskItems(a, 11)).toEqual([
      { id: 'low', name: 'low', quantity: 4, level: 3 },
      { id: 'oil', name: 'oil', quantity: 1, level: 10 },
      { id: 'elx', name: 'elx', quantity: 2, level: 1 },
    ]);
  });
  it('excludes non-liquids and missing or non-numeric levels', () => {
    const a = actorOf(
      item('sc', 'consumable', { category: 'scroll', traits: { value: [] }, level: { value: 1 } }),
      potion('nolevel', undefined),
      potion('strlevel', '3'),
      item('nosys', 'consumable', undefined),
    );
    expect(atRiskItems(a, 11)).toEqual([]);
  });
  it('counts items in containers (flat actor.items with a containerId)', () => {
    const a = actorOf(potion('inbag', 2, 1, { containerId: 'bag' }));
    expect(atRiskItems(a, 5)).toHaveLength(1);
  });
  it('accepts a Collection-like items value and treats a missing quantity as 1', () => {
    const p = potion('p', 2);
    delete p.system.quantity;
    expect(atRiskItems({ items: new Set([p]) }, 5)).toEqual([{ id: 'p', name: 'p', quantity: 1, level: 2 }]);
  });
  it('yields [] for no items, a malformed actor or a non-numeric dragon level', () => {
    expect(atRiskItems(actorOf(), 11)).toEqual([]);
    expect(atRiskItems(null, 11)).toEqual([]);
    expect(atRiskItems({}, 11)).toEqual([]);
    expect(atRiskItems(actorOf(potion('p', 1)), undefined)).toEqual([]);
  });
});
