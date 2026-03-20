import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseAiDirection, createArena, queueDirection, stepArena, type ArenaState } from './game.ts';

test('snake eats food and score increments', () => {
  const arena = createArena('solo');
  const custom: ArenaState = {
    ...arena,
    food: { x: 4, y: 7 },
  };

  const next = stepArena(custom);
  assert.equal(next.snakes.alpha.score, 1);
  assert.equal(next.snakes.alpha.pendingGrowth, 1);
  assert.equal(next.outcome, 'running');
});

test('wall collision ends solo round', () => {
  let arena = createArena('solo');
  arena = {
    ...arena,
    snakes: {
      ...arena.snakes,
      alpha: {
        ...arena.snakes.alpha,
        body: [{ x: 13, y: 0 }],
        direction: 'right',
        nextDirection: 'right',
      },
    },
  };

  const next = stepArena(arena);
  assert.equal(next.snakes.alpha.alive, false);
  assert.equal(next.outcome, 'beta');
});

test('queued reverse direction is ignored', () => {
  const arena = createArena('solo');
  const updated = queueDirection(arena.snakes.alpha, 'left');
  assert.equal(updated.nextDirection, 'right');
});

test('ai chooses the route toward reachable food', () => {
  const arena = createArena('solo');
  const custom: ArenaState = {
    ...arena,
    food: { x: 3, y: 5 },
    snakes: {
      ...arena.snakes,
      alpha: {
        ...arena.snakes.alpha,
        body: [
          { x: 3, y: 7 },
          { x: 3, y: 8 },
          { x: 3, y: 9 },
        ],
        direction: 'up',
        nextDirection: 'up',
      },
    },
  };

  assert.equal(chooseAiDirection(custom, 'alpha'), 'up');
});
