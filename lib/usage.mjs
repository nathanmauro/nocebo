// How full the account's limits are, read from the CLI's usage event.
//
// The event has changed shape between CLI builds: one figure at the top level in one build, one
// per window and per scope in the next. So every `utilization` in it is read wherever it sits,
// and the highest one counts. Nothing from this event is written to a row: it describes the
// account, not the trial.

function collect(value, name, found = []) {
  if (Array.isArray(value)) {
    value.forEach((inner) => collect(inner, name, found));
  } else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      if (key === name && (inner === null || typeof inner !== 'object')) {
        found.push(inner);
      } else {
        collect(inner, name, found);
      }
    }
  }

  return found;
}

/** What the log line shows. `highest` is null when the event carries no figure at all. */
export function usageOf(rate) {
  const figures = collect(rate, 'utilization').filter((value) => typeof value === 'number');

  return {
    type: rate?.rateLimitType ?? 'limit',
    status: rate?.status ?? 'unknown',
    highest: figures.length ? Math.max(...figures) : null,
  };
}

/**
 * Why the run has to stop now, or null. The limit depends on the account and never on what the
 * agents did, so stopping here does not favour an arm. Spending past the plan is never an option.
 */
export function stopReason(rate, stopAt) {
  if (!rate) {
    return null;
  }

  const { type, status, highest } = usageOf(rate);

  if (rate.isUsingOverage) {
    return `usage guard: the account is spending past its plan (${type})`;
  }

  // Only a key named exactly `status` counts: `overageStatus: "rejected"` means extra spending
  // is switched off, which is the safe state.
  if (collect(rate, 'status').includes('rejected') || collect(rate, 'at_limit').includes(true)) {
    return `usage guard: a limit is reached (${type}, status ${status})`;
  }

  if (highest !== null && highest >= stopAt) {
    return `usage guard: ${type} at ${highest}, status ${status}`;
  }

  return null;
}
