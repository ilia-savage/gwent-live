"""Validate public release inputs and the actual NSIS payload. Run from the repo root."""

import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
import tempfile

DESKTOP = Path("desktop")
PACKAGE = json.loads((DESKTOP / "package.json").read_bytes())
VERSION = PACKAGE["version"]
INSTALLER = f"Gwent-Live-{VERSION}-Windows-x64.exe"
DATA = {"data/recognition-registry.json"}
ASSETS = set(json.loads(Path("web/assets.json").read_bytes()).values())
PRIVATE = re.compile(
    r"(^|/)(sounds|media|bundled-packs|reference-photos|reference-images|certificates|"
    r"lan-certificates|reference-feature-cache|\.git|\.tools|\.env[^/]*|\.npmrc|state)(/|$)"
    r"|\.(pfx|p12|key|pem|crt|cer|kdbx|sqlite3?|db)(-wal|-shm|-journal)?$"
    r"|\.(log|wav|mp3|ogg|flac|jpg|jpeg|webp|mp4|heic|tar|7z|bak|env)$", re.I
)


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def output(key, value):
    print(f"{key}={value}")
    if "GITHUB_OUTPUT" in os.environ:
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as stream:
            print(f"{key}={value}", file=stream)


def check_paths(names):
    for name in names:
        require(not PRIVATE.search(name), f"Restricted release path: {name}")


def check_source():
    lock = json.loads((DESKTOP / "package-lock.json").read_bytes())
    require(re.fullmatch(r"\d+\.\d+\.\d+(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?", VERSION),
            "Expected a release or prerelease version")
    require(VERSION == lock["version"] == lock["packages"][""]["version"],
            "Desktop package versions disagree")
    if os.getenv("GITHUB_EVENT_NAME") == "push" and not os.environ["GITHUB_REF"].startswith("refs/heads/"):
        require(os.environ["GITHUB_REF"] == f"refs/tags/v{VERSION}", "Tag must match desktop version")

    tracked = set(subprocess.check_output(["git", "ls-files", "-z"]).decode().split("\0")[:-1])
    check_paths(tracked)
    for name in tracked:
        require(not Path(name).is_symlink(), f"Unexpected symlink: {name}")
        if name.startswith(("data/", "desktop/", "backend/", "game/", "web/")):
            require(name in DATA or name in {
                "web/assets.json", "web/favicon.png", "web/companion-icon.svg", "web/manifest.webmanifest",
                "desktop/package.json", "desktop/package-lock.json", "desktop/icon.ico",
                "desktop/Build-Backend.ps1", "desktop/installer.nsh",
                "desktop/locales/pl.js", "desktop/locales/pl.nsh", "web/locales/pl.webmanifest",
                "desktop/locales/ru.js", "desktop/locales/ru.nsh", "web/locales/ru.webmanifest",
            } or re.fullmatch(r"backend/\w+\.py|game/[\w-]+\.js|web/[\w/-]+\.(js|css|html)|desktop/[\w-]+\.(cjs|js|html)", name),
                    f"Unexpected build input: {name}")
    require(ASSETS <= tracked and all(n.startswith(("game/", "web/")) for n in ASSETS),
            "Web assets must be tracked game or web files")
    require(not Path("Sounds").exists() and not Path(".tools").exists(), "Use a fresh checkout")
    output("installer", INSTALLER)


def inventory(root):
    return {p.relative_to(root).as_posix(): p for p in root.rglob("*") if p.is_file()}


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def asar_entries(node, prefix=""):
    for key, value in node["files"].items():
        name = prefix + key
        if "files" in value:
            yield from asar_entries(value, name + "/")
        else:
            yield name, value


def check_desktop(path):
    archive = path.read_bytes()
    # Chromium Pickle stores the header block size and JSON length separately.
    offset = 8 + struct.unpack_from("<I", archive, 4)[0]
    header = json.loads(archive[16:16 + struct.unpack_from("<I", archive, 12)[0]])
    entries = dict(asar_entries(header))
    check_paths(entries)
    files = {n for n in entries if not n.startswith("node_modules/")}
    require(files == set(PACKAGE["build"]["files"]), "Unexpected Electron application files")
    for name in files:
        meta = entries[name]
        start = offset + int(meta["offset"])
        body = archive[start:start + meta["size"]]
        if name == "package.json":
            require(json.loads(body)["version"] == VERSION, "Incorrect packaged version")
        else:
            require(body == (DESKTOP / name).read_bytes(), f"Desktop file differs: {name}")


def check_installer():
    dist = DESKTOP / "dist"
    installer = dist / INSTALLER
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        app = root / "app"
        subprocess.run(["7z", "x", installer, f"-o{root}", "$PLUGINSDIR/app-64.7z"], check=True)
        subprocess.run(["7z", "x", root / "$PLUGINSDIR/app-64.7z", f"-o{app}"], check=True)
        actual = inventory(app)
        expected = inventory(dist / "win-unpacked")
        require(actual.keys() == expected.keys(), "Installer differs from unpacked build")
        check_paths(actual)
        for name, path in actual.items():
            require(digest(path) == digest(expected[name]), f"Installer file differs: {name}")
            if name.lower().endswith(".zip"):
                require(name == "resources/backend/_internal/base_library.zip", "Unexpected ZIP")
        resources = app / "resources"
        internal = resources / "backend/_internal"
        public = ASSETS | DATA | {"web/assets.json", "game/game-worker.js"}
        bundled = {n for n in inventory(internal) if n.startswith(("game/", "web/", "data/"))}
        require(bundled == public, "Unexpected backend assets")
        for name in public:
            require(digest(internal / name) == digest(Path(name)), f"Asset differs: {name}")
        layout = Path("web/playmats/field-layouts.js")
        require(digest(resources / layout) == digest(layout), "Layout differs")
        check_desktop(resources / "app.asar")
    output("sha256", digest(installer))


if __name__ == "__main__":
    {"source": check_source, "installer": check_installer}[sys.argv[1]]()
