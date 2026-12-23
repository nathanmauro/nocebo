"""Turn a span such as 1h30m into seconds."""

import re

UNITS = {"d": 86400, "h": 3600, "m": 60, "s": 1}
PART = re.compile(r"(\d+)([dhms])")


def parse_span(text):
    """Return the number of seconds in a span. Units may appear in any order."""
    parts = PART.findall(text)

    if not parts or "".join(number + unit for number, unit in parts) != text:
        raise ValueError("expected a span such as 1h30m")

    return sum(int(number) * UNITS[unit] for number, unit in parts)
