import re
import unittest
from pathlib import Path

MAIN_TF = Path(__file__).resolve().parents[1] / "ubuntu-report-server" / "main.tf"


class LightsailNamesTest(unittest.TestCase):
    def test_no_two_resources_share_a_name(self):
        # Lightsail compares names across resource types, which neither `terraform validate` nor a plan checks.
        names = re.findall(r'^  name\s*=\s*"([^"]+)"', MAIN_TF.read_text(), re.M)
        self.assertEqual(len(names), 3, names)
        self.assertEqual(len(set(names)), len(names), names)


if __name__ == "__main__":
    unittest.main()
