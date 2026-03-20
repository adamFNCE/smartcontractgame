export type Point = {
  x: number;
  y: number;
};

export type Direction = 'up' | 'down' | 'left' | 'right';
export type Mode = 'solo' | 'duel';
export type SnakeId = 'alpha' | 'beta';
export type Outcome = 'running' | 'alpha' | 'beta' | 'draw';

export type SnakeState = {
  id: SnakeId;
  body: Point[];
  direction: Direction;
  nextDirection: Direction;
  pendingGrowth: number;
  alive: boolean;
  score: number;
};

export type ArenaState = {
  width: number;
  height: number;
  mode: Mode;
  food: Point;
  tick: number;
  outcome: Outcome;
  winnerReason: string;
  snakes: Record<SnakeId, SnakeState>;
};

export const GRID_WIDTH = 14;
export const GRID_HEIGHT = 14;

export const OFFSETS: Record<Direction, Point> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const OPPOSITES: Record<Direction, Direction> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

function clonePoint(point: Point): Point {
  return { x: point.x, y: point.y };
}

function samePoint(left: Point, right: Point): boolean {
  return left.x === right.x && left.y === right.y;
}

function insideBounds(point: Point, width: number, height: number): boolean {
  return point.x >= 0 && point.y >= 0 && point.x < width && point.y < height;
}

function moveHead(head: Point, direction: Direction): Point {
  const offset = OFFSETS[direction];
  return { x: head.x + offset.x, y: head.y + offset.y };
}

function snakeOccupies(snake: SnakeState, point: Point): boolean {
  return snake.body.some((segment) => samePoint(segment, point));
}

export function createSnake(id: SnakeId, direction: Direction, body: Point[]): SnakeState {
  return {
    id,
    direction,
    nextDirection: direction,
    body: body.map(clonePoint),
    pendingGrowth: 0,
    alive: true,
    score: 0,
  };
}

function createInitialFood(width: number, height: number, snakes: Record<SnakeId, SnakeState>): Point {
  const target = { x: Math.floor(width / 2), y: Math.floor(height / 2) };
  if (!Object.values(snakes).some((snake) => snakeOccupies(snake, target))) {
    return target;
  }
  return spawnFood(width, height, snakes);
}

export function createArena(mode: Mode): ArenaState {
  const snakes: Record<SnakeId, SnakeState> = {
    alpha: createSnake('alpha', 'right', [
      { x: 3, y: 7 },
      { x: 2, y: 7 },
      { x: 1, y: 7 },
    ]),
    beta:
      mode === 'duel'
        ? createSnake('beta', 'left', [
            { x: 10, y: 7 },
            { x: 11, y: 7 },
            { x: 12, y: 7 },
          ])
        : createSnake('beta', 'left', []),
  };

  return {
    width: GRID_WIDTH,
    height: GRID_HEIGHT,
    mode,
    food: createInitialFood(GRID_WIDTH, GRID_HEIGHT, snakes),
    tick: 0,
    outcome: 'running',
    winnerReason: 'Stay alive, claim the glow fruit, and own the arena.',
    snakes,
  };
}

export function queueDirection(snake: SnakeState, nextDirection: Direction): SnakeState {
  if (!snake.body.length) {
    return snake;
  }
  if (OPPOSITES[snake.direction] === nextDirection) {
    return snake;
  }
  return { ...snake, nextDirection };
}

function advanceSnake(snake: SnakeState): SnakeState {
  if (!snake.alive || !snake.body.length) {
    return snake;
  }

  const direction = snake.nextDirection;
  const nextHead = moveHead(snake.body[0], direction);
  const nextBody = [nextHead, ...snake.body];

  if (snake.pendingGrowth > 0) {
    return {
      ...snake,
      direction,
      body: nextBody,
      pendingGrowth: snake.pendingGrowth - 1,
    };
  }

  nextBody.pop();
  return {
    ...snake,
    direction,
    body: nextBody,
  };
}

function resolveCrash(snake: SnakeState, width: number, height: number, opponent: SnakeState | null): boolean {
  if (!snake.alive || !snake.body.length) {
    return true;
  }

  const [head, ...tail] = snake.body;
  if (!insideBounds(head, width, height)) {
    return false;
  }
  if (tail.some((segment) => samePoint(segment, head))) {
    return false;
  }
  if (opponent && opponent.body.some((segment) => samePoint(segment, head))) {
    return false;
  }
  return true;
}

function determineOutcome(alphaAlive: boolean, betaAlive: boolean, mode: Mode): Outcome {
  if (mode === 'solo') {
    return alphaAlive ? 'running' : 'beta';
  }
  if (alphaAlive && betaAlive) {
    return 'running';
  }
  if (alphaAlive) {
    return 'alpha';
  }
  if (betaAlive) {
    return 'beta';
  }
  return 'draw';
}

export function spawnFood(width: number, height: number, snakes: Record<SnakeId, SnakeState>): Point {
  const occupied = new Set<string>();
  Object.values(snakes).forEach((snake) => {
    snake.body.forEach((segment) => occupied.add(`${segment.x}:${segment.y}`));
  });

  const candidates: Point[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!occupied.has(`${x}:${y}`)) {
        candidates.push({ x, y });
      }
    }
  }

  if (!candidates.length) {
    return { x: 0, y: 0 };
  }

  return candidates[Math.floor(Math.random() * candidates.length)];
}

export function stepArena(state: ArenaState): ArenaState {
  if (state.outcome !== 'running') {
    return state;
  }

  const movedAlpha = advanceSnake(state.snakes.alpha);
  const movedBeta = state.mode === 'duel' ? advanceSnake(state.snakes.beta) : state.snakes.beta;

  let alpha = movedAlpha;
  let beta = movedBeta;
  let food = state.food;
  let winnerReason = 'Stay alive, claim the glow fruit, and own the arena.';

  const alphaAte = alpha.body.length > 0 && samePoint(alpha.body[0], food);
  const betaAte = state.mode === 'duel' && beta.body.length > 0 && samePoint(beta.body[0], food);

  if (alphaAte) {
    alpha = {
      ...alpha,
      pendingGrowth: alpha.pendingGrowth + 1,
      score: alpha.score + 1,
    };
  }

  if (betaAte) {
    beta = {
      ...beta,
      pendingGrowth: beta.pendingGrowth + 1,
      score: beta.score + 1,
    };
  }

  if (alphaAte || betaAte) {
    food = spawnFood(state.width, state.height, { alpha, beta });
    winnerReason = alphaAte && betaAte ? 'Double bite. Both snakes accelerated.' : 'Fruit secured. Pressure is rising.';
  }

  const alphaAlive = resolveCrash(alpha, state.width, state.height, state.mode === 'duel' ? beta : null);
  const betaAlive =
    state.mode === 'duel' ? resolveCrash(beta, state.width, state.height, alpha) : true;

  alpha = { ...alpha, alive: alphaAlive };
  beta = { ...beta, alive: betaAlive };

  if (state.mode === 'duel' && alpha.body.length && beta.body.length && samePoint(alpha.body[0], beta.body[0])) {
    alpha = { ...alpha, alive: false };
    beta = { ...beta, alive: false };
    winnerReason = 'Head-on collision. No one escapes.';
  } else if (!alphaAlive || !betaAlive) {
    winnerReason = 'One snake clipped the grid and folded.';
  }

  return {
    ...state,
    food,
    tick: state.tick + 1,
    outcome: determineOutcome(alpha.alive, beta.alive, state.mode),
    winnerReason,
    snakes: {
      alpha,
      beta,
    },
  };
}

type Node = {
  point: Point;
  firstDirection: Direction;
};

function pointKey(point: Point): string {
  return `${point.x}:${point.y}`;
}

export function chooseAiDirection(state: ArenaState, snakeId: SnakeId): Direction {
  const snake = state.snakes[snakeId];
  if (!snake.alive || !snake.body.length) {
    return snake.direction;
  }

  const blocked = new Set<string>();
  Object.values(state.snakes).forEach((candidate) => {
    candidate.body.forEach((segment, index) => {
      if (candidate.id === snakeId && index === candidate.body.length - 1 && candidate.pendingGrowth === 0) {
        return;
      }
      blocked.add(pointKey(segment));
    });
  });

  const queue: Node[] = [];
  const visited = new Set<string>([pointKey(snake.body[0])]);
  const directions: Direction[] = ['up', 'right', 'down', 'left'];

  directions.forEach((direction) => {
    if (OPPOSITES[snake.direction] === direction) {
      return;
    }
    const next = moveHead(snake.body[0], direction);
    if (!insideBounds(next, state.width, state.height) || blocked.has(pointKey(next))) {
      return;
    }
    queue.push({ point: next, firstDirection: direction });
    visited.add(pointKey(next));
  });

  while (queue.length) {
    const current = queue.shift()!;
    if (samePoint(current.point, state.food)) {
      return current.firstDirection;
    }

    directions.forEach((direction) => {
      const next = moveHead(current.point, direction);
      const key = pointKey(next);
      if (!insideBounds(next, state.width, state.height) || blocked.has(key) || visited.has(key)) {
        return;
      }
      visited.add(key);
      queue.push({ point: next, firstDirection: current.firstDirection });
    });
  }

  for (const direction of directions) {
    if (OPPOSITES[snake.direction] === direction) {
      continue;
    }
    const next = moveHead(snake.body[0], direction);
    if (insideBounds(next, state.width, state.height) && !blocked.has(pointKey(next))) {
      return direction;
    }
  }

  return snake.direction;
}
