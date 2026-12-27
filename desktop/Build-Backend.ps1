param([string]$Python = 'python', [string[]]$MediaPack = @())
$ErrorActionPreference = 'Stop'
$Project = Split-Path -Parent $PSScriptRoot
$MediaPack = @($MediaPack | ForEach-Object { (Get-Item -LiteralPath $_ -ErrorAction Stop).FullName })
$Build = Join-Path $Project '.tools/desktop-build'
$NodeVersion = '22.23.4'
$NodeArchiveName = "node-v$NodeVersion-win-x64.zip"
$NodeArchive = Join-Path $Build $NodeArchiveName
$NodeSHA = 'cbc74b5e0982c9dbb41525fd8fb5dcd32fbee237863f7829072f4639a1ce5f20'
New-Item -ItemType Directory -Path $Build -Force | Out-Null

if (-not (Test-Path -LiteralPath $NodeArchive)) {
    Invoke-WebRequest "https://nodejs.org/dist/v$NodeVersion/$NodeArchiveName" -OutFile $NodeArchive
}
if ((Get-FileHash -LiteralPath $NodeArchive -Algorithm SHA256).Hash -ne $NodeSHA) {
    throw "Node.js archive checksum mismatch: $NodeArchive"
}
$NodeDir = Join-Path $Build "node-v$NodeVersion-win-x64"
if (-not (Test-Path -LiteralPath (Join-Path $NodeDir 'node.exe'))) {
    Expand-Archive -LiteralPath $NodeArchive -DestinationPath $Build -Force
}
if ((Get-FileHash -LiteralPath (Join-Path $NodeDir 'node.exe') -Algorithm SHA256).Hash -ne 'dccc52de28d8df2ee22d2062424f8c563070d95d8ad70c54c4bf01d590dec14f') {
    throw 'Node.js executable checksum mismatch'
}

$Dist = Join-Path $Build 'backend'
$Bundle = Join-Path $Dist 'gwent-server'
Push-Location -LiteralPath $Project
try {
    & $Python -m PyInstaller --noconfirm --onedir --name gwent-server --distpath $Dist --workpath (Join-Path $Build 'work') --specpath $Build vision_server.py
    if ($LASTEXITCODE -ne 0) { throw 'Backend packaging failed' }

    $Assets = Get-Content -Raw -LiteralPath 'web/assets.json' | ConvertFrom-Json
    $WebFiles = @($Assets.PSObject.Properties.Value)
    $Internal = Join-Path $Bundle '_internal'
    foreach ($Name in ($WebFiles + @('web/assets.json','game/game-worker.js'))) {
        $Destination = Join-Path $Internal $Name
        New-Item -ItemType Directory -Path (Split-Path -Parent $Destination) -Force | Out-Null
        Copy-Item -LiteralPath $Name -Destination $Destination
    }
    if (Test-Path -LiteralPath 'Sounds' -PathType Container) {
        $EffectList = & (Join-Path $NodeDir 'node.exe') -p "JSON.stringify(require('./web/shared/card-audio.js').effectFiles)"
        if ($LASTEXITCODE -ne 0) { throw 'Could not read the game sound list' }
        $Effects = @($EffectList | ConvertFrom-Json | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf })
        if ($Effects.Count) {
            $SoundDirectory = Join-Path $Internal 'Sounds'
            New-Item -ItemType Directory -Path $SoundDirectory -Force | Out-Null
            Copy-Item -LiteralPath $Effects -Destination $SoundDirectory
            Write-Output "Bundled game effects: $($Effects.Count)"
        }
    }
    New-Item -ItemType Directory -Path (Join-Path $Internal 'data') -Force | Out-Null
    Copy-Item -LiteralPath @('data/recognition-registry.json','data/card-id-aliases.json') -Destination (Join-Path $Internal 'data')
    if ($MediaPack.Count) {
        $PackDirectory = Join-Path $Internal 'bundled-packs'
        New-Item -ItemType Directory -Path $PackDirectory -Force | Out-Null
        foreach ($Pack in $MediaPack) {
            if ([IO.Path]::GetExtension($Pack) -ne '.zip') { throw "Expected a ZIP media pack: $Pack" }
            $Hash = (Get-FileHash -LiteralPath $Pack -Algorithm SHA256).Hash.ToLowerInvariant()
            $Name = [IO.Path]::GetFileNameWithoutExtension($Pack)
            Copy-Item -LiteralPath $Pack -Destination (Join-Path $PackDirectory "$Name-$Hash.zip")
        }
    }
    Copy-Item -LiteralPath (Join-Path $NodeDir 'node.exe') -Destination $Bundle
    Copy-Item -LiteralPath (Join-Path $NodeDir 'LICENSE') -Destination (Join-Path $Bundle 'NODE-LICENSE.txt')

    $CopyNotices = @'
from importlib.metadata import distribution
from pathlib import Path
from shutil import copyfile
import sys

directory = Path(sys.argv[1]) / 'licenses'
directory.mkdir(exist_ok=True)
opencv = distribution('opencv-python-headless')
pyinstaller = distribution('pyinstaller')
bootloader_notice = next(path for path in pyinstaller.files if path.name == 'COPYING.txt')
for name, source in {
    'Python.txt': Path(sys.base_prefix) / 'LICENSE.txt',
    'OpenCV.txt': opencv.locate_file('cv2/LICENSE.txt'),
    'OpenCV-third-party.txt': opencv.locate_file('cv2/LICENSE-3RD-PARTY.txt'),
    'PyInstaller.txt': pyinstaller.locate_file(bootloader_notice),
}.items():
    copyfile(source, directory / name)
'@
    & $Python -c $CopyNotices $Bundle
    if ($LASTEXITCODE -ne 0) { throw 'Could not bundle third-party notices' }
} finally {
    Pop-Location
}
Write-Output "Built backend: $Bundle"
