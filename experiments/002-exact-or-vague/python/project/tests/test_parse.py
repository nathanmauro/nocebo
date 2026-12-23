import unittest

from spanline import parse_span


class ParseSpan(unittest.TestCase):
    def test_adds_the_parts(self):
        self.assertEqual(parse_span("1h30m"), 5400)

    def test_takes_a_single_unit(self):
        self.assertEqual(parse_span("45s"), 45)

    def test_rejects_other_text(self):
        with self.assertRaises(ValueError):
            parse_span("soon")


if __name__ == "__main__":
    unittest.main()
