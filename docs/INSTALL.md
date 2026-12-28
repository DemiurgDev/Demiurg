# Installing Demiurg

A release holds these files. `SHA256SUMS.txt` lists the checksum of each.

| File | What it is |
|---|---|
| `Demiurg-Setup-x.y.z.exe` | desktop app for Windows x64, installer |
| `Demiurg-x.y.z-win-x64-portable.zip` | the same app without installation |
| `demiurg-x.y.z.html` | the whole app in one file, for any browser |
| `main.js`, `manifest.json`, `styles.css` | the Obsidian plugin |
| `example-earth.world` | the Earth as a world file (heights from ETOPO 2022, NOAA) |

To check a download, compare the output of this command with the line in `SHA256SUMS.txt`:

```powershell
Get-FileHash .\Demiurg-Setup-0.1.0.exe -Algorithm SHA256
```

## Windows warns: the program is not signed

The installer and the app carry no code signature, so Windows cannot say who made them. On the first start
SmartScreen shows "Windows protected your PC". Choose **More info**, then **Run anyway**. Do that only for a
file whose checksum matches and that you got from the project's release page. A company computer may not offer
the button; use the HTML file there.

## Desktop app, installer

Run `Demiurg-Setup-x.y.z.exe`. It asks whether to install for you only (no administrator rights needed; the
choice to take) or for everyone on the computer (needs them), lets you change the folder, and opens `.world` files
on double-click. Remove it under Windows Settings, Apps. Your world
files stay, and so does the folder `%APPDATA%\Demiurg` with the draft and the list of recent files.

## Desktop app, portable zip

Before unpacking, open the properties of the zip and tick **Unblock**, if Windows offers it. Unpack into a new
folder and start `Demiurg.exe`. The zip registers no file type. It too keeps the draft and the list of recent
files in `%APPDATA%\Demiurg`; to keep them beside the program instead, start it with
`Demiurg.exe --user-data-dir=D:\demiurg\data`.

## In the browser

Open `demiurg-x.y.z.html`. It needs no network and no server. "Save" downloads the world file; the draft stays
in the browser's storage. There is no list of recent files, because a browser cannot open a file again by
itself.

macOS and Linux have no desktop package yet; the HTML file works there.

## Obsidian plugin

Desktop only, Obsidian 1.8.7 or newer.

**By hand:**

1. Create the folder `<your vault>/.obsidian/plugins/demiurg/`.
2. Copy `main.js`, `manifest.json` and `styles.css` into it.
3. In Obsidian, open Settings, Community plugins, allow community plugins, reload the list and enable
   **Demiurg**.
4. In the plugin's settings choose your `.world` file.

**With BRAT**, which also updates the plugin: install and enable the community plugin **BRAT**, run its command
"Add a beta plugin for testing", and enter the address of the project's GitHub repository. Then continue with
step 4.

The plugin never changes the world file and asks before it creates a note.
