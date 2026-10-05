This directory holds the optional bundled **ripgrep** binary used by workspace
search (`main/search.js`) and the lexical half of the context pack. It is empty
in the repository on purpose: the binaries are large and are NOT committed.

`rg` is optional — without it the app falls back to an in-memory JS scan
(`scanWithIndex`). Bundling it makes search fast out of the box, with no system
install required.

## Getting the binary

```
npm run fetch:rg
```

This reads `manifest.json`, picks the entry for the current
`${process.platform}-${process.arch}`, downloads it, verifies the SHA-256, and
extracts the `rg` (`rg.exe` on Windows) binary into:

```
resources/rg/<platform>-<arch>/rg
```

Override the source for a custom build with `RG_URL` / `RG_SHA256`:

```
RG_URL=https://.../ripgrep-...tar.gz RG_SHA256=<hex> npm run fetch:rg
```

## How the app finds it

`resolveRipgrepPath()` in `main/search.js`, in order:

1. `LIBREIDE_RG` environment variable (absolute path).
2. Bundled `process.resourcesPath/rg/<platform>-<arch>/rg[.exe]`
   (electron-builder copies this tree via `extraResources`).
3. `rg` on `PATH`.

## Layout expected by the app

```
resources/rg/<platform>-<arch>/rg        (rg.exe on Windows)
resources/rg/manifest.json
```

`<platform>-<arch>` uses Node's `process.platform` / `process.arch` values,
e.g. `linux-x64`, `linux-arm64`, `darwin-arm64`, `win32-x64`.

ripgrep is dual-licensed MIT/Unlicense.
