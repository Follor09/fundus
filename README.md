# Fundus

Fundus is a desktop app for instant file-name search on Windows, macOS, and Linux. A hotkey opens a small window. Type a few letters and matching files and folders appear as you type. The index stays on your computer. There is no account and no telemetry.

The interface is available in English and German. The language follows your system unless you pick one in the settings.

**Download:** [it-microevo.de/fundus](https://it-microevo.de/fundus/) or the [latest release](https://github.com/Follor09/fundus/releases/latest).

## Features

- Search as you type: terms separated by spaces must all match, plus `*` and `?` wildcards, `ext:pdf`, `type:file` / `type:folder` (also `typ:ordner`), and `path:docs`.
- Filter by all, files, or folders, by extension, or match the full path. Sort by name, path, date, or size.
- Open a file, show it in its folder, or copy its path.
- The index of your chosen folders is saved on disk, so the next start is ready right away.
- New, renamed, and deleted files show up live while Fundus is running. Changes made while it was closed are picked up on the next start. A full rebuild is available in the settings.
- Settings for included folders, excluded folders, skipped folder names, the hotkey, start at login, and language.
- Optional update check against GitHub. You can turn it off. A `.deb` install opens the download page instead of replacing itself.
- Default hotkey: `Ctrl+Alt+Space`.

## Downloads

| System | File |
|---|---|
| Windows 10 or newer (64-bit) | `Fundus_<version>_x64-setup.exe` |
| macOS, Apple silicon | `Fundus_<version>_aarch64.dmg` |
| macOS, Intel | `Fundus_<version>_x64.dmg` |
| Linux x64 | `Fundus_<version>_amd64.AppImage` or `.deb` (Debian 12, Ubuntu 22.04 or newer) |

The installers are not code-signed or notarized yet.

**First launch on macOS.** macOS shows “Fundus nicht geöffnet” / “Apple could not verify…” Click Done, open System Settings > Privacy & Security, scroll down, and click Open Anyway next to Fundus. Or run:

```bash
xattr -dr com.apple.quarantine /Applications/Fundus.app
```

**First launch on Windows.** SmartScreen may warn. Choose More info > Run anyway.

Fundus can check GitHub for a new version. That sends your IP address and the usual request data to github.com and objects.githubusercontent.com, and only when the check is on or you click the button. There is no other telemetry. A `.deb` install cannot update itself; it opens the download page instead. The AppImage, Windows, and macOS builds can install the update and restart.

## Good to know

File size and date update when a file is created, renamed, or saved while Fundus is running. A content-only change made while Fundus was closed can leave size and date out of date until the next rebuild. File names are always correct.

On Linux, large folder trees can exceed the inotify watch limit. Fundus then checks for changes every 5 seconds instead. You can raise the limit if you like:

```bash
sudo sysctl fs.inotify.max_user_watches=524288
```

## Build from source

Requirements: Node.js 22+, Rust stable (1.92 or newer), and on Linux the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```bash
npm install
npm run tauri dev      # run in development
npm run tauri build    # build an installer for your system
cargo test --manifest-path src-tauri/Cargo.toml
```

## License

Fundus is free to download and use, including at work. The source code is published so it can be read. The license does not allow modifications, forks, derivative works, or redistribution. See [LICENSE](LICENSE).

## Contact

Questions or feedback: [nhe@it-microevo.de](mailto:nhe@it-microevo.de)
