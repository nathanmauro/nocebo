// The order trials run in. A block holds every cell (model x moment x arm) once, shuffled by a
// seed. Blocks run one after another, so the arms are spread evenly over the time the run takes
// and a run that has to stop early still has the same number of trials in every arm.

export const keyOf = (cell) => `${cell.model}|${cell.moment}|${cell.arm}`;

export function cellsOf(experiment) {
  const cells = [];

  for (const model of experiment.models) {
    for (const moment of experiment.moments) {
      for (const arm of Object.keys(experiment.arms)) {
        cells.push({ model, moment, arm });
      }
    }
  }

  return cells;
}

// FNV-1a, to turn "seed:block" into a 32-bit number.
function hash(text) {
  let value = 0x811c9dc5;

  for (const char of text) {
    value ^= char.codePointAt(0);
    value = Math.imul(value, 0x01000193);
  }

  return value >>> 0;
}

// mulberry32: a small seeded generator, enough for shuffling.
function generator(seed) {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;

    let mixed = Math.imul(state ^ (state >>> 15), state | 1);

    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** The cells of one block in the order they are launched. Same seed, same order. */
export function blockOrder(experiment, block) {
  const cells = cellsOf(experiment);
  const random = generator(hash(`${experiment.seed}:${block}`));

  for (let index = cells.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));

    [cells[index], cells[other]] = [cells[other], cells[index]];
  }

  return cells;
}
