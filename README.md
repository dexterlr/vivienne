# Vivienne for Windows

Vivienne is a personal template for adults who want to keep chats, notes, projects and optional local AI on their own Windows PC. There is no publisher account or support upload service.

Read the [privacy guide and removal instructions](PRIVACY.md) and the [Code signing policy](CODE_SIGNING.md) before using the template. Keep personal records, prompts and account settings out of Git and public issue reports. Use fictional examples only.

## Windows x64 unsigned preview

[Download the preview and checksum](https://github.com/dexterlr/vivienne/releases/tag/v2026.12.18-preview.1). This experimental installer is unsigned. Windows cannot verify its publisher and may block it. Keep Windows protections enabled. Use fictional data only. This project has no SignPath approval.

1. Use a private Windows x64 account with Node.js x64 24 or later and npm installed in the standard Program Files location. Close other copies of Vivienne.
2. Download both assets into the same folder. In PowerShell there, run `Get-FileHash .\VivienneSetup-Preview.exe -Algorithm SHA256` and compare the entire hash with the release page and checksum file. Stop on any difference. A matching checksum alone cannot identify the publisher.
3. Keep the original filename. If Windows allows the program to run, open VivienneSetup-Preview.exe. Read the notice before typing INSTALL. Enter cancels. Setup downloads locked dependencies from npm. There is no model download during preview setup.
4. Open %LOCALAPPDATA%\ViviennePreview\app\Start Vivienne.exe. Open the local address it prints in Edge, then enter the one-time code. Keep the window and code private. Press Ctrl+C in that window to stop.
5. For removal, read the [privacy and removal guide](PRIVACY.md). The preview uses its own folder and does not migrate other editions. A repeat installation can update the same preview. Save a backup first.

## Review the source

Use a short, fresh checkout path on Windows x64 with Node.js 24, npm, Python 3.14 and the .NET Framework compiler. Run the first check without internet access.

~~~powershell
python -B tools/test_offline.py
~~~

It compiles a small inert test executable and checks that both entry points reject it. For the application checks, install the locked packages from npm in a disposable build environment and run the following commands.

~~~powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
node --test tools/LocalModels.test.cjs tools/Privacy.test.cjs tools/Setup.test.cjs
node node_modules/typescript/bin/tsc --noEmit --incremental false
~~~

The Windows build also needs Visual Studio C++ build tools and the Windows SDK. From a second fresh checkout, run `./tools/build.ps1 -UnsignedPreview` in PowerShell to produce the standalone preview and SHA-256 file under out. Review the complete source before building. The preview verifies its bundled resources and checks shipped files at startup. User records, generated keys and npm packages are outside that startup check.

The separate [signing procedure](CODE_SIGNING.md) builds VivienneSetup.exe. That entry point always requires a trusted signature. The signing workflow remains disabled while eligibility and release prerequisites are reviewed.

The desktop template uses a restricted set of pages and services. Some shared source modules describe integrations that are unavailable in this edition. A development server bypasses the Windows launcher's privacy controls. Use only synthetic data in development. A historical market feed and a background image are omitted. The archive has no historical market records.

## Licence

Original Vivienne code is offered under the [MIT licence](LICENSE). Keep this notice with copies and substantial portions. Dependency licences and third-party notices continue to apply. Optional software and models are obtained separately and have their own terms.
