# pagekit

Pagination helpers for Node. No dependencies.

## Usage

```js
import { paginate } from './src/paginate.mjs';

const page = paginate(items, { page: 2, perPage: 20 });
// { items: [...], page: 2, pages: 5, total: 93 }
```

Pages are numbered from 1. A page past the end returns an empty list, not an error.

## Development

```sh
npm test
```
