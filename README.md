# Gwent Live

An unofficial companion for tabletop Gwent. The browser app and Windows desktop app share a Python server and a Node.js rules engine. English and Russian interfaces are included.

## Run locally

Install Python 3.12 and Node.js 22.23.4 with npm. Run the following commands from the repository root. The browser app needs no npm install.

### Windows PowerShell

```powershell
py -3.12 -m venv .venv
.venv/Scripts/python.exe -m pip install -r requirements.txt
.venv/Scripts/python.exe vision_server.py
```

### Linux or macOS

```sh
python3.12 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python vision_server.py
```

Open [Gwent Live](http://127.0.0.1:4176/). The default server listens on loopback. Its match, catalog edits and imported media live under `.tools/`. Set `GWENT_STATE_DB` to an absolute database path to use a separate profile.

The base card catalog and manual scoring work immediately. For camera recognition, add reference photos or import your own reference ZIP in **Cards**. Voice packs are optional. Built-in cues work without local audio files. Use the in-app importer to transfer media from another installation. Keep personal media and saved data outside Git.

## Build the Windows x64 installer

Use the Windows environment above. Run these commands from the repository root with internet access for the pinned build dependencies.

```powershell
.venv/Scripts/python.exe -m pip install pyinstaller==6.22.3
./desktop/Build-Backend.ps1 -Python (Resolve-Path .venv/Scripts/python.exe).Path
Set-Location desktop
npm ci
npm run package:windows
```

The unsigned NSIS installer appears in `desktop/dist/`. To run the desktop app without installing it, use `npm start` from `desktop/` after building the backend and running `npm ci`. The desktop app uses the existing Gwent Tabletop Companion profile if one is present.

## Build a local Docker image

```sh
docker build -t gwent-live .
docker run --rm -p 127.0.0.1:4176:4176 -v gwent-state:/state gwent-live
```

The default image uses CPU matching. For a compatible NVIDIA Linux host, build with `--build-arg GPU=1` and run with `--gpus all`. The named volume keeps your match and media between runs.

## Source layout

- `backend/` contains the HTTP server, storage and recognition code.
- `game/` contains the shared match model, rules, card ID migrations and Node worker.
- `web/` contains browser pages, styles and scripts. `assets.json` maps public filenames to source paths. The server generates `/catalog-full.js` from the active card catalog.
- `data/` contains the base catalog and legacy ID aliases.
- `desktop/` contains the Electron launcher, phone pairing and Windows build files.

The source is licensed under the [MIT License](LICENSE). No private reference photos, artwork or voice recordings are distributed here.
