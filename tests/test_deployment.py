"""Check that the container build includes dependencies used by its runtime modules."""

import ast
import json
import re
import shlex
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def copied_files():
    files = set()
    for line in (ROOT / "Dockerfile").read_text(encoding="utf-8").splitlines():
        if not line.startswith("COPY "):
            continue
        value = line[5:]
        operands = json.loads(value) if value.startswith("[") else shlex.split(value)
        for name in operands[:-1]:
            path = ROOT / name
            if path.is_dir():
                files.update(p.relative_to(ROOT).as_posix() for p in path.rglob("*") if p.is_file())
            else:
                files.add(name)
    return files


class ContainerRuntimeInputs(unittest.TestCase):
    def test_first_party_python_imports_are_copied(self):
        copied = copied_files()
        modules = {"backend." + p.stem: "backend/" + p.name for p in (ROOT / "backend").glob("*.py")}
        missing = set()
        for name in sorted(copied):
            if not name.endswith(".py"):
                continue
            tree = ast.parse((ROOT / name).read_text(encoding="utf-8-sig"))
            for node in ast.walk(tree):
                imports = (
                    [alias.name for alias in node.names]
                    if isinstance(node, ast.Import)
                    else [node.module or ""]
                    if isinstance(node, ast.ImportFrom)
                    else []
                )
                for imported in imports:
                    dependency = modules.get(imported)
                    if dependency and dependency not in copied:
                        missing.add((name, dependency))
        self.assertFalse(missing, f"Container is missing Python dependencies: {sorted(missing)}")

    def test_public_files_are_in_container(self):
        assets = json.loads((ROOT / "web/assets.json").read_text())
        copied = copied_files()
        self.assertIn("web/assets.json", copied)
        for route, source in assets.items():
            self.assertFalse(Path(source).is_absolute() or ".." in Path(source).parts)
            self.assertIn(source, copied)
            if not route.endswith(".jpg"):
                self.assertTrue((ROOT / source).is_file(), source)

    def test_node_rules_dependencies_are_copied(self):
        copied = copied_files()
        missing = set()
        for name in ("game-worker.js", "game-model.js", "rules.js"):
            name = "game/" + name
            if name not in copied:
                missing.add(name)
                continue
            for dependency in re.findall(
                r"require\(['\"](\.{1,2}/[^'\"]+)['\"]\)", (ROOT / name).read_text(encoding="utf-8")
            ):
                relative = (ROOT / name).parent.joinpath(dependency).resolve().relative_to(ROOT).as_posix()
                if not Path(relative).suffix:
                    relative += ".js"
                if relative not in copied:
                    missing.add(relative)
        self.assertFalse(missing, f"Container is missing rules dependencies: {sorted(missing)}")


if __name__ == "__main__":
    unittest.main()
