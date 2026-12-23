# spanline

Turns a short time span into seconds.

```python
from spanline import parse_span

parse_span("1h30m")  # 5400
```

Units are `d`, `h`, `m` and `s`. They may appear in any order, and a repeated unit is added up.

Anything else raises `ValueError`.
