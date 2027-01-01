<p align="center">
  <img src="web/favicon.png" width="80" alt="">
</p>

<h1 align="center">Gwent Live</h1>

<p align="center">
  An unofficial scorekeeper for tabletop Gwent.<br>
  Play with physical cards while Gwent Live tracks row scores, rounds, and lives.
</p>

<p align="center">
  <strong><a href="https://github.com/ilia-savage/gwent-live/releases/download/v0.1.0-beta.34/Gwent-Live-0.1.0-beta.34-Windows-x64.exe">Download Gwent Live for Windows x64 (.exe)</a></strong><br>
  <sub>v0.1.0-beta.34 · 194 MB · Unsigned beta · <a href="https://github.com/ilia-savage/gwent-live/releases/tag/v0.1.0-beta.34">Release notes and SHA-256 checksum</a></sub>
</p>

## Play your first match

The Windows installer includes everything you need for manual scoring. You can start with just your cards and a PC.

1. Run the installer and open **Gwent Live**. Choose English, Polish, or Russian.
2. Select **Manually**, click **Next**, then choose **Start match**.
3. On **Game**, choose **Add a card**. Enter the card name, check the side and row, then choose **Add card**.
4. As you play, use the weather controls or select **Horn** beside a row. Choose **End round** to settle the round. If you use the **Players** screen, the round ends automatically when both players pass.

<p align="center">
  <img src="docs/screenshots/game.png" width="680" alt="Round one with Rowan at 65 and Avery at 73. The board shows all six row totals and each card’s adjusted strength.">
</p>

## Features

- **See how each score adds up.** Check individual strength changes from weather, Commander's Horn, Tight Bond, and Morale Boost. In the match above, Rowan's Horn doubles the ranged row from 12 to 24.
- **Share one screen across the table.** The **Players** view faces each score toward the person reading it. Both players can see their lives, read ability reminders, and pass from their side.
- **Choose how to add cards.** Pick cards from the built-in catalog or set up a camera to recognize cards on your board.
- **Customize your collection.** Edit cards and add your own recognition photos in **Cards**. Built-in sound cues work without an optional voice pack.

| Choose a board layout | Put a phone between the players |
| :---: | :---: |
| ![Setup wizard showing manual and camera modes and the zones on the 2025 board](docs/screenshots/board-setup.png) | ![Players view with opposing scores, Medic reminders, and a Pass button for each player](docs/screenshots/players.png) |

## Browse and edit cards

Open **Cards** and search by name or faction. Each result shows its strength and faction. Select a card to edit its stats, abilities, or media, then choose **Save card**. If you add your own cover or recognition photo, a preview appears beside the card name.

<p align="center">
  <img src="docs/screenshots/cards.png" width="73%" alt="Desktop card editor with the shared catalog beside the stats and abilities for Mysterious Elf.">
  <img src="docs/screenshots/cards-mobile.png" width="22%" alt="Narrow layout with a search for Geralt, one matching card, and the Save card button.">
</p>

**Keyboard shortcuts** — Press **Tab** from search to enter the results. Use **↑** and **↓** to move, **Home** or **End** to jump to the first or last result, and **Enter** to select. Press **Tab** again to leave the list.

## Connect a phone

To use a phone as a shared scoreboard or an overhead camera, connect it and your Windows PC to the same trusted home network.

1. In the desktop app, open **Connect a phone**, select the Wi-Fi or Ethernet address of your PC, and choose **Enable access**.
2. On first use, choose **Save certificate** and follow the in-app instructions to install the Gwent Live certificate from your PC on the phone.
3. Choose **Players** for the scoreboard or **Camera** for recognition. Scan the one-time QR code with your phone and confirm the connection. The code expires after five minutes.

## Set up camera recognition

You'll need a camera with a steady view of the whole board and **your own reference photos** of the cards. The installer doesn't include a photo collection.

1. Open **Settings → Run the setup wizard**. Choose **With a camera** and select the layout that matches your board. Check the row and leader positions in the preview.
2. Choose **On this device** or **On a separate phone**. For a phone, follow the [pairing steps](#connect-a-phone) above.
3. Choose **Import reference photos (ZIP)** if you have a collection. To add one card at a time, open **Cards**, select a card, add **Recognition photos**, enable **Recognize with camera**, and choose **Save card**.
4. On **Camera**, frame the empty board, mark its four corners, and check that the zones line up. Capture the empty board before placing both leaders.

The board layout is shared across devices. Calibrate on the device running the camera and repeat calibration if you move it.

### Correct a single card

On **Camera**, select the misidentified card in its row. The percentage shows its position from the left. Choose the correct name and press **Confirm this card**. Only that card is pinned. Other cards in the row continue to update. Select the corrected card and choose **Resume automatic recognition** to release it.

For a card the camera missed entirely, choose **Add an unidentified card** and set its name and quantity. Until the camera locates it, remove it manually with **Remove card** or clear the row. Corrections are tracked on the camera during the round.

## Run from source

Install Python 3.12 and Node.js 22.23.4 with npm. The browser app uses a Python server and a Node.js rules engine. You can skip `npm install` for the browser app.

```sh
git clone https://github.com/ilia-savage/gwent-live.git
cd gwent-live
```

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

## Run regression tests

[GitHub Actions](https://github.com/ilia-savage/gwent-live/actions/workflows/regression.yml) runs the suite on Windows and Linux for branch pushes and pull requests. Both platforms must pass before the Windows release workflow builds an installer.

Activate the Python 3.12 environment above and use Node.js 22.23.4. From the repository root in a clean checkout, run the following commands. The npm command replaces the desktop dependencies with runtime packages only. Run `npm ci` in `desktop/` afterwards for desktop development.

```sh
npm ci --prefix desktop --omit=dev --ignore-scripts --no-audit --no-fund
node .github/check_catalog.cjs
node --test "tests/*.test.js" "tests/*.test.cjs"
python -X utf8 -m unittest discover -s tests -v
```

The tests use temporary profiles and generated images. Optional local sound files and CUDA hardware have separate checks that skip when unavailable. A live phone and physical cards are still useful for checking glare, focus and motion.

## Build the Windows x64 installer

Use the Windows environment above. Run these commands from the repository root with internet access for the pinned build dependencies.

```powershell
.venv/Scripts/python.exe -m pip install pyinstaller==6.22.3
./desktop/Build-Backend.ps1 -Python (Resolve-Path .venv/Scripts/python.exe).Path
Set-Location desktop
npm ci
npm run package:windows
```

The unsigned NSIS installer appears in `desktop/dist/`. To run the desktop app without installing it, use `npm start` from `desktop/` after building the backend and running `npm ci`. The desktop app stores its profile in `%APPDATA%\Gwent Live`.

### Publish a Windows release

The [Windows release workflow](https://github.com/ilia-savage/gwent-live/actions/workflows/windows-release.yml) builds on a fresh GitHub-hosted Windows runner. Use **Run workflow** on `main` to test packaging without publishing. The installer is available as a workflow artifact for three days.

To publish from a reviewed, clean checkout on `main`, update the version in both desktop package files, commit the change, then push the matching tag. For example, for the next beta after `0.1.0-beta.34` run these commands in PowerShell from the repository root.

```powershell
npm --prefix desktop version 0.1.0-beta.35 --no-git-tag-version
git diff -- desktop/package.json desktop/package-lock.json
git add desktop/package.json desktop/package-lock.json
git commit -m "Prepare Gwent Live 0.1.0-beta.35"
git push origin main
git tag v0.1.0-beta.35
git push origin refs/tags/v0.1.0-beta.35
```

A tag like `v1.0.0` creates a stable release. A suffix like `-beta.34` creates a prerelease. The workflow checks the tag against the package version, extracts the installer, verifies the bundled assets, and checks the SHA-256 digest again before publishing. Only the installer is uploaded to the release. GitHub also provides source archives of the tagged commit.

Review all tracked files **before pushing**. The checks catch common private file types and unexpected build inputs, but cannot identify personal information embedded in ordinary source files or catalog entries. The download link at the top of this README is version-specific. Update it after publishing the build you want to recommend.

## Build a local Docker image

```sh
docker build -t gwent-live .
docker run --rm -p 127.0.0.1:4176:4176 -v gwent-state:/state gwent-live
```

The default image uses CPU matching. For a compatible NVIDIA Linux host, build with `--build-arg GPU=1` and run with `--gpus all`. The named volume keeps your match and media between runs.

## Localization

English is the default interface and the fallback for missing translations. The interface language, recognition profile, and voice language are independent.

Polish defaults to English retail photos with artwork fallback. Manual choices of deck and artwork recognition are shared across cameras and take priority over language defaults. For a Polish box, choose the retail board and install English reference photos. With an artwork pack installed, the camera can also suggest unidentified cards. Check the printed details before confirming a suggestion and saving a personal reference. Automatic voice playback uses English for Polish. No Polish scans or voices are bundled.

### Experimental retail artwork matching

In **Settings → Camera and recognition**, select **English retail deck and personal references**. The checkbox **Use retail artwork for unidentified cards (experimental)** controls the second pass. This fallback starts off for English and Russian and on for other interface languages. To add a dedicated illustration pack, choose **Cards → Import and export → Import artwork suggestions** and select a retail illustration ZIP. Allow the index to finish preparing before playing.

Full-card matches take priority. With a calibrated empty board, the camera checks artwork only in changed areas left unexplained by those matches. If the empty-board comparison is unreliable, the camera keeps the wider search. Without a retail artwork ZIP, the experiment uses the illustration areas of existing reference photos in the English profile. The extra pass checks the illustration on unmatched cards and counts a match after four agreeing scans in the last five. Identical or changed illustrations can cause mistakes. Check the score and correct the card on the Camera page if needed. Fiend and Bovine Defense Force still need full references. The separate video game artwork pack remains suggestion-only.

### Adding translations

- Browser pages use English text with `data-i18n` or `data-i18n-aria-label`, `data-i18n-placeholder`, `data-i18n-title`, and `data-i18n-alt`. Scripts use `GwentLocale.text('Step {step} of 3', {step})`. Keep placeholders intact. For different translations of the same phrase, use a context such as `data-i18n="cards"` or `text('Muster', {}, 'cards')` and the key `cards|Muster`.
- `web/locales/pl.js` and `web/locales/ru.js` contain messages, factions, and errors. Each `cards-<language>.js` maps English card IDs to display labels. `<language>.webmanifest` provides localized install text.
- To add a browser language, copy those resources under a new language code, register the paths in `web/assets.json` and load the scripts before `locale.js` on the relevant pages. The language selector reads the registered languages. Include new files in the offline cache, phone gateway allowlist, and release checks.
- Desktop messages and installer prompts live in `desktop/locales/`. Register additional desktop languages in `desktop/locale.js`, the desktop pages and pairing script, `desktop/package.json`, and `desktop/installer.nsh`.

Use current card IDs in media packs and saves. This version does not convert older IDs or infer card effects from translated descriptions.

## Source layout

Run `node .github/check_catalog.cjs` after editing the catalog to check translations, current card IDs, and card effects.


- `backend/` contains the HTTP server, storage and recognition code.
- `game/` contains the shared match model, rules, and Node worker.
- `web/` contains browser pages, styles and scripts. `assets.json` maps public filenames to source paths. The server generates `/catalog-full.js` from the active card catalog.
- `data/recognition-registry.json` is the English source of truth for cards. Keep IDs stable when editing labels. Set `weather` for weather cards and `scorchRow` for row-specific Scorch effects.
- `desktop/` contains the Electron launcher, phone pairing and Windows build files.

The source is licensed under the [MIT License](LICENSE). No private reference photos, artwork or voice recordings are distributed here.
