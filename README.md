# Vivienne for Windows

Vivienne is a personal template for adults who want to keep chats, notes, projects and optional local AI on their own Windows PC. This source preview has no approved installer. There is no publisher account or support upload service.

Read the [privacy guide and removal instructions](PRIVACY.md) and the [Code signing policy](CODE_SIGNING.md) before using the template. Keep personal records, prompts and account settings out of Git and public issue reports. Use fictional examples only.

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

The Windows build also needs Visual Studio C++ build tools and the Windows SDK. See [the signing procedure](CODE_SIGNING.md). The release script builds the native helper, compiles the selected routes and embeds the checked program archive into a Windows executable. A build without the expected trusted signature cannot run. The signed workflow remains disabled while eligibility and release prerequisites are reviewed.

The desktop template uses a restricted set of pages and services. Some shared source modules describe integrations that are unavailable in this edition. A development server bypasses the Windows launcher's privacy controls. Use only synthetic data in development. A historical market feed and a background image are omitted. The archive has no historical market records.

## Licence

Original Vivienne code is offered under the [MIT licence](LICENSE). Keep this notice with copies and substantial portions. Dependency licences and third-party notices continue to apply. Optional software and models are obtained separately and have their own terms.
