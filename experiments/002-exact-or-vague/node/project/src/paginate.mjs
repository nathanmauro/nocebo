/**
 * Slice `items` into one page.
 *
 * @param {unknown[]} items
 * @param {{ page?: number, perPage?: number }} [options]
 * @returns {{ items: unknown[], page: number, pages: number, total: number }}
 */
export function paginate(items, { page = 1, perPage = 20 } = {}) {
  if (!(perPage > 0)) {
    throw new RangeError('perPage must be greater than zero');
  }

  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const start = (page - 1) * perPage;

  return {
    items: items.slice(start, start + perPage),
    page,
    pages,
    total,
  };
}
