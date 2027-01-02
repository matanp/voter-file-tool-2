import unittest
from pathlib import Path

COMPOSE = Path(__file__).resolve().parents[2] / "compose.yaml"


def published_ports(text):
    ports, block_indent = [], None
    for line in text.splitlines():
        stripped = line.strip()
        indent = len(line) - len(line.lstrip())
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("ports:"):
            block_indent = indent
            inline = stripped.removeprefix("ports:").strip()
            if inline:
                ports.append(inline)
        elif block_indent is not None:
            if indent >= block_indent and stripped.startswith("- "):
                ports.append(stripped[2:].strip("\"'"))
            else:
                block_indent = None
    return ports


class ComposePortsTest(unittest.TestCase):
    def test_every_published_port_accepts_this_machine_only(self):
        ports = published_ports(COMPOSE.read_text())
        self.assertTrue(ports, "no published ports found; has the file's shape changed?")
        for port in ports:
            self.assertTrue(port.startswith("127.0.0.1:"), port)


if __name__ == "__main__":
    unittest.main()
