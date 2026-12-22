// The few statistics the report needs, written out so a reader can check them.

const Z95 = 1.959963984540054;

/** Wilson score interval for a proportion. */
export function wilson(successes, n, z = Z95) {
  if (n === 0) {
    return { rate: null, low: 0, high: 1 };
  }

  const rate = successes / n;
  const denominator = 1 + (z * z) / n;
  const centre = (rate + (z * z) / (2 * n)) / denominator;
  const half = (z * Math.sqrt((rate * (1 - rate)) / n + (z * z) / (4 * n * n))) / denominator;

  return { rate, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/**
 * Difference of two independent proportions, a minus b, with Newcombe's hybrid score interval
 * (Newcombe 1998, method 10). It stays inside -1..1 and behaves at 0% and 100%.
 */
export function difference(a, b, z = Z95) {
  const first = wilson(a.successes, a.n, z);
  const second = wilson(b.successes, b.n, z);

  if (first.rate === null || second.rate === null) {
    return { diff: null, low: -1, high: 1 };
  }

  const diff = first.rate - second.rate;
  const lower = Math.hypot(first.rate - first.low, second.high - second.rate);
  const upper = Math.hypot(first.high - first.rate, second.rate - second.low);

  return { diff, low: Math.max(-1, diff - lower), high: Math.min(1, diff + upper) };
}

function logFactorials(limit) {
  const table = [0];

  for (let value = 1; value <= limit; value += 1) {
    table.push(table[value - 1] + Math.log(value));
  }

  return table;
}

/** Two-sided Fisher exact test for a 2x2 table: sums every table no likelier than the one seen. */
export function fisher(a, b) {
  const successes = a.successes + b.successes;
  const total = a.n + b.n;

  if (a.n === 0 || b.n === 0) {
    return 1;
  }

  const logs = logFactorials(total);
  const choose = (n, k) => logs[n] - logs[k] - logs[n - k];
  const logProbability = (k) =>
    choose(a.n, k) + choose(b.n, successes - k) - choose(total, successes);
  const observed = logProbability(a.successes);
  const from = Math.max(0, successes - b.n);
  const to = Math.min(a.n, successes);
  let p = 0;

  for (let k = from; k <= to; k += 1) {
    const candidate = logProbability(k);

    // The tolerance keeps equal-probability tables in despite rounding.
    if (candidate <= observed + 1e-9) {
      p += Math.exp(candidate);
    }
  }

  return Math.min(1, p);
}

/** Holm's step-down adjustment. Returns adjusted p-values in the order given. */
export function holm(pValues) {
  const order = pValues.map((p, index) => ({ p, index })).sort((x, y) => x.p - y.p);
  const adjusted = new Array(pValues.length);
  let running = 0;

  order.forEach(({ p, index }, rank) => {
    running = Math.max(running, Math.min(1, (pValues.length - rank) * p));
    adjusted[index] = running;
  });

  return adjusted;
}

function binomial(k, n, rate) {
  let coefficient = 1;

  for (let index = 0; index < k; index += 1) {
    coefficient = (coefficient * (n - index)) / (index + 1);
  }

  return coefficient * rate ** k * (1 - rate) ** (n - k);
}

/**
 * The chance that the exact test at level `alpha` tells two true rates apart with n trials in
 * each arm. Exact: it adds up every outcome the test would reject.
 */
export function power(n, rateA, rateB, alpha = 0.05) {
  let total = 0;

  for (let a = 0; a <= n; a += 1) {
    for (let b = 0; b <= n; b += 1) {
      if (fisher({ successes: a, n }, { successes: b, n }) <= alpha) {
        total += binomial(a, n, rateA) * binomial(b, n, rateB);
      }
    }
  }

  return total;
}

/** Smallest per-arm n that tells two rates apart at 5% two-sided with the given power. */
export function trialsFor(rateA, rateB, power = 0.8) {
  const zBeta = { 0.8: 0.8416212335729143, 0.9: 1.2815515655446004 }[power];
  const mean = (rateA + rateB) / 2;
  const pooled = Z95 * Math.sqrt(2 * mean * (1 - mean));
  const separate = zBeta * Math.sqrt(rateA * (1 - rateA) + rateB * (1 - rateB));

  return Math.ceil(((pooled + separate) / (rateA - rateB)) ** 2);
}
