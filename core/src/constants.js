// core/src/constants.js
// All gameplay numbers live here. Distances are in world pixels, times in ticks.

export const TICK_RATE = 20; // ticks per second
export const MAP_W = 1600;
export const MAP_H = 1000;

export const START_GOLD = 200;
export const INCOME_EVERY = 10; // ticks
export const INCOME_AMOUNT = 5; // gold, so 10 gold per second
export const MAX_UNITS = 40; // per player, including queued
export const MAX_QUEUE = 5;
export const MAX_IDS_PER_COMMAND = 60;
export const AGGRO_RANGE = 220;
export const UNIT_RADIUS = 12;

export const CASTLE = { hp: 1500, radius: 56 }; // matches the castle sprite footprint

/** speed is pixels per tick as [num, den] so it stays exact in fixed point. */
export const UNITS = {
  warrior: { hp: 120, damage: 12, range: 28, cooldown: 20, speed: [8, 5], cost: 50, trainTicks: 60 },
  archer: { hp: 70, damage: 9, range: 160, cooldown: 30, speed: [7, 5], cost: 70, trainTicks: 80 },
};

export const CASTLE_POSITIONS = [
  [200, 500],
  [1400, 500],
];

/** Numeric codes for hashing; never reorder, or replays/hashes change. */
export const KIND_CODE = { castle: 0, warrior: 1, archer: 2 };
