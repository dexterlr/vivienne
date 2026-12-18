# Privacy and removal

This guide covers the unsigned Windows test preview and proposed signed edition for adults using a private PC. The desktop launcher limits ordinary app connections to this PC. The template has no publisher sign-in, analytics destination or support upload service. A fork, a development server or a changed dependency can behave differently.

**Unsigned preview.** Use fictional data only. The preview stores work in %LOCALAPPDATA%\ViviennePreview. It does not import personal records from the older or signed editions. Setup downloads npm packages after confirmation and skips model setup. If you choose to use AI, Ollama and its models are managed separately and can be shared by other apps. Vivienne does not encrypt local files.

## Where data goes

- The browser opens a random local address on port 3198. Treat the console code as private. Keep the Windows account and browser profile private and turn off sync. Other local software and anyone with access to the account could access saved work.
- Setup displays a notice before confirmation. Confirming downloads locked packages through [npm](https://docs.npmjs.com/policies/privacy). [GitHub](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) may receive account, connection and request details when you view the project or download it. Package services may see the requested software and your IP address. You can cancel setup.
- Optional local AI sends selected inputs, context or media to local Ollama on port 11434. Keep cloud features disabled. Model downloads can reveal names of requested models and connection details to [Ollama](https://ollama.com/privacy) and delivery services. Skip downloads if you prefer. Check separate model licences.
- Speech features depend on local browser and OS support. A language pack download may disclose your language choice and connection details. Review browser permissions and your provider's policy, such as [Microsoft's](https://privacy.microsoft.com/privacystatement) for Edge and Windows. External links, Windows certificate checks, synced folders, browser extensions and backups have their own data paths.
- Never post logs, chat content, screenshots of private work, credentials or personal files to issues or pull requests. Public repository activity can be associated with the account used.

## Storage and lifetime

The preview uses ViviennePreview. The planned signed edition uses VivienneCommunity. Program files are in app. The app's .codexforge directory can hold conversations, revisions, deletion records, actions, memory, project files and media. A separate profile folder holds application state and the local browser address. Old program folders, incomplete setup folders and the npm cache can persist. The browser may keep site data, drafts and job results. There is no general automatic expiry. Confirming deletion removes the conversation and the prompts and answers in its verified linked local AI runs. A receipt with identifiers, dates and digests remains. Separately saved memories, project records, other chats, exports, browser data, backups and records left by older versions may still contain copies. If deletion is interrupted, retry it or use recovery.

## Uninstall and erase local copies

1. Save anything you want to retain. Close the app and stop the launcher. Close any other instance before updating or removing it.
2. Clear site data for Vivienne's local address in each browser profile used, including local storage, IndexedDB and cookies.
3. For the preview, check the folder carefully before removing %LOCALAPPDATA%\ViviennePreview. For the separate signed edition, the folder would be %LOCALAPPDATA%\VivienneCommunity. Removing a folder deletes the program files and local work in it. Only remove the edition you intend to erase.
4. Review exports, backups, browser sync, clipboard history, the Recycle Bin and downloads separately. Node.js, Ollama and its model store are separate and may be used by other apps. Remove them separately only if no longer needed. The project cannot erase copies held by recipients or third parties.

The project does not offer access to your local records or accept support uploads. A distributor changing the software, adding collection or providing support must review and update these disclosures before release.
