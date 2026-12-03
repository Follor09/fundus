# Fundus

Fundus is a desktop app for instant file-name search on Windows, macOS, and Linux. A hotkey opens a small window. Type a few letters and matching files and folders appear as you type. The index stays on the computer. There is no account and no telemetry.

The interface is German and English. The language follows the system unless you choose one in settings.

This repository also contains the portfolio site for [it-microevo.de](https://it-microevo.de/). The homepage lists projects. Fundus has its own page at [it-microevo.de/fundus/](https://it-microevo.de/fundus/).

## License

Fundus is free to download and use. The source is published so it can be read. The license does not allow modifications, forks, derivative works, or redistribution. See [LICENSE](LICENSE).

PolyForm Strict 1.0.0 was considered and not used. That license only allows noncommercial and narrowly defined personal use. Fundus is free to run for any purpose, including at work, which is a wider grant than PolyForm Strict. The copyright holder can still ship separate paid features later; this license does not give those away.

## What is implemented

- Search as you type: substring terms (space means AND), `*` and `?` wildcards, `ext:pdf`, `type:file` / `type:folder` (also `typ:ordner`), and `path:docs`.
- Filters for all / files / folders, an extension field, and an option to match the path. Sort by name, path, date, or size.
- Open a file, show it in its folder, copy the path.
- First index of the folders you choose, saved on disk. The next launch loads that file and then reconciles it.
- Live updates while the app is running, using the OS file watcher (`inotify` on Linux, FSEvents on macOS, `ReadDirectoryChangesW` on Windows, through the `notify` crate). If a watch cannot be created, Fundus checks the folders every 5 seconds using directory modification times.
- Changes made while Fundus was closed are picked up on the next launch by comparing directory modification times, so unchanged directories are not listed again. A full rebuild is in the settings.
- Included folders, excluded folders, skipped folder names, hotkey, start at login, and language.
- Default hotkey: Ctrl+Alt+Space.

Directory modification time changes when a name in that directory is created, renamed, or deleted. A content-only edit does not change the parent directory time, so size and date can stay stale until the file is saved while Fundus is watching, or until you rebuild the index. Names stay correct.

On Linux, a recursive watch uses one inotify watch per directory. Large trees can exceed `fs.inotify.max_user_watches`. Fundus then falls back to the 5-second check. Raising the limit is optional:

```bash
sudo sysctl fs.inotify.max_user_watches=524288
```

## Verified here, and what is not

Verified on Linux in this environment:

- `cargo test` for search, filters, sort, persistence, incremental reconcile, and live create/rename/delete through the file watcher.
- A release-mode timing check: a selective query over 300,000 names stays under 50 ms.
- The desktop window builds and opens.
- The static site builds, and its pages render in a browser.

Not verified, because this environment is Linux only:

- The Windows and macOS builds, installers, global hotkey, start at login, and file watcher. The code paths are the cross-platform Tauri and `notify` ones, and CI is set up to compile them, but they have not been run here.
- Code signing. macOS builds from the workflow are ad-hoc signed (`signingIdentity: "-"`). Windows builds are unsigned. Gatekeeper and SmartScreen will warn until you add an Apple Developer ID and an Authenticode certificate.
- The Raspberry Pi, NGINX, and the Cloudflare Tunnel. The config and deploy script are included; they were not executed against the home network.

## Develop

Requirements: Node.js 22+, Rust stable (1.92 or newer), and the [Tauri Linux dependencies](https://v2.tauri.app/start/prerequisites/) (`libwebkit2gtk-4.1-dev`, GTK 3, and the tray and SVG libraries).

```bash
npm install
npm run tauri dev
```

`FUNDUS_ROOT=/some/folder npm run tauri dev` uses that folder the first time settings are created.

```bash
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml --release
node --test website/build.test.mjs
npx tsc --noEmit
```

The release test is the one that checks the 50 ms search budget.

## Website

The site is a static build. Add a project by copying `website/projects/_template/` to `website/projects/<slug>/` and editing `project.json`. Both `en` and `de` are required. Folders whose names start with `_` are ignored. Rebuild:

```bash
node website/build.mjs
```

Output is `website/dist/`. Preview it with any static server, for example:

```bash
python3 -m http.server 43123 --bind 127.0.0.1 --directory website/dist
```

Download buttons do not point at the Pi. They point at GitHub Release assets. Until `downloads.github.owner` is set in `website/projects/fundus/project.json`, the buttons stay inactive and say that the release is pending. After the owner and repository are set, the page links to the latest release and the browser fills in the exact installer URL. You can also paste a direct URL under `downloads.overrides` for one platform. Those files are downloaded from the release host, so a visit does not pull the installer through the home connection.

## Put the site on it-microevo.de

The domain is registered at Strato. The nameservers stay on Cloudflare. NGINX on the Raspberry Pi serves the files. Cloudflare Tunnel is the only way in; do not open port 80 on the home router and do not put the Pi's public IP in DNS.

1. On the Pi, install NGINX and create a dedicated directory:

   ```bash
   sudo mkdir -p /var/www/it-microevo
   sudo chown "$USER" /var/www/it-microevo
   ```

2. Install `website/deploy/nginx-it-microevo.conf` as a site and reload NGINX. It listens on `127.0.0.1:80` only.

3. In the Cloudflare Zero Trust tunnel, set the public hostnames:

   - `it-microevo.de` → `http://127.0.0.1:80`
   - `www.it-microevo.de` → `http://127.0.0.1:80`

   A sample ingress file is `website/deploy/cloudflared.yml`. Cloudflare creates the proxied CNAME records. Nothing changes at Strato while the nameservers already point at Cloudflare.

4. From this repository:

   ```bash
   chmod +x website/deploy.sh
   website/deploy.sh pi@raspberrypi.local:/var/www/it-microevo
   ```

   The script builds `website/dist` and `rsync --delete`s it. Use a directory that contains only this site.

5. Open `https://it-microevo.de/` and `https://it-microevo.de/fundus/`.

## Cut a release

GitHub Actions builds the installers because the workflow needs macOS and Windows runners. Depot CI, which can run for an Origin repository, only provides Linux. The release workflow in `.github/workflows/release.yml` runs when a tag `v*` is pushed to GitHub.

1. Create a public GitHub repository so the source can be read and Actions can publish releases. The license still forbids forks and modifications; GitHub may still show a Fork button on a public repository.
2. Push this repository there. Set `downloads.github.owner` and `downloads.github.repo` in `website/projects/fundus/project.json`, rebuild the site, and deploy it once. Later releases do not need a new site deploy.
3. Set the version in `src-tauri/tauri.conf.json` and `package.json`.
4. Tag that version and push the tag to GitHub:

   ```bash
   git tag v0.1.0
   git push origin v0.1.0
   ```

5. The Release workflow uploads, for tag `v0.1.0`:

   - Windows x64 NSIS installer (`*-setup.exe`)
   - macOS Apple silicon disk image (`*aarch64.dmg`)
   - macOS Intel disk image (`*x64.dmg`)
   - Linux x64 AppImage and `.deb`

   Ubuntu 22.04 is the Linux builder so the `.deb` and AppImage stay compatible with Debian 12 and Ubuntu 22.04.

6. The Fundus page reads `https://api.github.com/repos/<owner>/<repo>/releases/latest` in the visitor's browser and points each button at that asset. The Pi only served the HTML, CSS, and JavaScript.

`.github/workflows/ci.yml` runs the Rust tests, the website build, and the TypeScript check on pushes to `main`.

A local installer build, on the OS you are using:

```bash
npm run tauri build
```

Artifacts land in `src-tauri/target/release/bundle/`.

## Layout

- `src-tauri/src/engine/` — index, search, reconcile, watcher, and the on-disk format (`FUNDUS1`).
- `src/` — the search window (React, TypeScript, Tailwind, shadcn/ui primitives).
- `website/` — the static portfolio.
- `.github/workflows/` — test and release CI.
