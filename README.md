# STRADA - Passo Sera

A 24 km alpine-to-coast 3D driving game running in the browser with custom WebGL shaders, procedural audio, three sports cars, six stages, time trials, and racing — packaged for offline play and GitHub Pages.

- **Live Demo:** https://redretep.github.io/strada/
- **Offline Local Launch:** Double-click `start_offline.bat` or run:
  ```bash
  python start_offline.py
  ```
  Then open `http://127.0.0.1:8090/`.

---

## Controls

| Key | Action |
| --- | --- |
| `W` / `A` / `S` / `D` or `Arrow Keys` | Drive / Steer / Brake |
| `Space` | Handbrake |
| `R` | Repair car in place (keeps speed, position, gear & RPM) |
| `M` | Maximize / close the 24 km route map (also click the minimap) |
| `C` | Cycle camera views |
| `V` | Toggle cruise control |
| `Q` / `E` | Look left / right |
| `B` | Look back |
| `Z` / `X` | Shift down / up (in Paddles mode) |
| `H` | Toggle HUD |
| `P` | Photo mode |
| `F` | Toggle fullscreen |
| `Ctrl+F` | Open music panel & search tracks |
| `Esc` | Pause / Settings menu |

---

## Enhancements & Settings

- **Default Units:** Defaults to **`km/h`** (switchable to `mph` under **Settings → View**).
- **In-Place Repair (`R`):** Repairs body, glass, lamps, tyres, engine, and brake fade silently without resetting speed or position.
- **Invincible Mode** (**Settings → Driving**): Blocks body dents, glass cracks, tyre abrasion/blowouts, wrecks, crash camera, warning banners, and penalty toasts.
- **No-Clip Traffic** (**Settings → Driving**): Phase through traffic and rival vehicles without colliding.
- **Line Support** (**Settings → Driving**): 5 tiers — **`Off`**, **`Light`**, **`Medium`**, **`Extreme`**, and **`Larp`** (high-speed `> 200 km/h` apex-hugging assist with stabilization, edge protection, and direct line through traffic when `No-clip traffic` is enabled, while still allowing manual steering).
- **Midnight Driving Mode** (**Settings → View → Lighting**): Adds **`Midnight`** alongside `Journey`, `Afternoon`, and `Sunset` — very dark moonlit night sky with subtle stars and full-brightness car headlights and taillights.
- **Steering Intensity** (**Settings → Driving**): **`Low`**, **`Medium`**, or **`High`** steering response.
- **Frame Limit** (**Settings → Video**): **`60 FPS`**, **`30 FPS`**, **`Display`**, **`120 FPS`**, and **`Unlimited`**.
- **Maximized Route Map (`M`):** Full 24 km high-DPI map with driven progress, tunnels, bridges, stages, live traffic, and **Full route / Follow car** toggle.
- **Menu Hover SFX:** Subtle Ogg Vorbis hover tick (`assets/ui-hover.ogg`) in the `Esc` menu.
- **Background Music Panel:**
  - Crisp rectangular HUD design with a clean 2 px bottom progress line (click to seek).
  - **Local Folder:** Load `.mp3`, `.opus`, `.m4a`, `.flac`, `.ogg`, or `.wav` files directly from any folder on your device (or drag & drop) — no copyrighted tracks are stored in the repository.
  - **SoundCloud:** Paste any `soundcloud.com` track or playlist URL; tracks are extracted from a hidden off-screen Widget embed and displayed in the native track list with live play/pause sync, `Ctrl+F` search, shuffle, repeat, and volume controls.

---

## Local `music/` Folder (Optional)

Drop audio files into `music/` and run:
```bash
python music/sync_tracks.py
```
`start_offline.py` also scans `music/` automatically on launch.
