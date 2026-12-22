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
| `Shift` | Nitrous boost (regenerating tank; near-misses refill +18%) |
| `Backspace` | Rewind (hold to smoothly rewind up to ~10 s) |
| `Space` | Handbrake |
| `R` | Repair car in place (keeps speed, position, gear & RPM) |
| `M` | Maximize / close the 24 km route map (click anywhere on the route to teleport) |
| `C` | Cycle camera views |
| `V` | Toggle cruise control |
| `Q` / `E` | Look left / right |
| `B` | Look back |
| `Z` / `X` | Shift down / up (in Paddles mode) |
| `[` / `]` / `\` | Previous track / Next track / Play-Pause music |
| `Ctrl+F` | Open music panel & search tracks |
| `H` | Toggle HUD |
| `P` | Photo mode |
| `F` | Toggle fullscreen |
| `Esc` | Pause / Settings menu |

---

## Features & Settings

### Driving & Gameplay
- **Default Units:** **`km/h`** (switchable to `mph` under **Settings → View**).
- **Click-to-Teleport (`M` Map):** Open the maximized 24 km map and click any point on the route to warp straight there.
- **Forza-Style Rewind (`Backspace`):** Rolling ~10-second ring buffer reverses smoothly at ~2× speed and repairs wrecks.
- **Nitrous Boost (`Shift`):** Boosts acceleration and top speed with FOV punch and a live regenerating tank.
- **Engine Tune** (**Settings → Driving**): **`Stock`**, **`Stage 1`**, **`Stage 2`**, or **`Hyper`** (scales power, grip, and top speed).
- **Traffic Flow** (**Settings → Driving**): **`Normal`**, **`Light`**, **`Heavy`**, or **`Autobahn`**.
- **Drift & Near-Miss Combo HUD:** Live drift scoring, close-overtake streak multiplier (`×1–×5`), near-miss boost refills, and best combo saved in `localStorage`.
- **In-Place Repair (`R`):** Repairs body, glass, lamps, tyres, engine, and brake fade silently without resetting speed or position.
- **Invincible Mode** (**Settings → Driving**): Blocks dents, glass cracks, tyre abrasion/blowouts, wrecks, crash camera, warning banners, and penalty toasts.
- **No-Clip Traffic** (**Settings → Driving**): Phase through traffic and rival vehicles without colliding.
- **Line Support** (**Settings → Driving**): **`Off`**, **`Light`**, **`Medium`**, **`Extreme`**, and **`Larp`** (`> 200 km/h` apex-hugging assist; ignores traffic when No-clip is ON).
- **Steering Intensity** (**Settings → Driving**): **`Low`**, **`Medium`**, or **`High`**.

### Visuals & Customization
- **Atmosphere Presets** (**Settings → View → Lighting**): **`Journey`**, **`Afternoon`**, **`Sunset`**, **`Midnight`** (moody Tokyo Drift night), **`Alpine Fog`**, **`Storm`** (rain + lightning flashes), **`Neon Touge`**, and **`Real-Time`** (follows your system clock).
- **Garage & Workshop Customizer:**
  - **Custom Car Paint** (`<input type="color">`, live preview, persisted per car).
  - **Headlight Beam Colour** (presets + custom picker).
  - **Rim & Caliper Colour Pickers** (with Reset buttons).
  - **3D Custom EU/Italian Licence Plate** rendered live on the rear bumper.
- **HUD Accent Theme & Telemetry** (**Settings → View**): Choose **`Gold`**, **`Ice Cyan`**, **`Vermilion`**, **`Mint`**, **`Violet`**, or **`White`**, toggle live **Throttle / Brake / Boost / G-force** telemetry, and tune **Speed sense (FOV)**.
- **Frame Limit** (**Settings → Video**): **`60 FPS`**, **`30 FPS`**, **`Display`**, **`120 FPS`**, and **`Unlimited`**.

### Music & Audio
- **Menu Hover SFX:** Subtle Ogg Vorbis hover tick (`assets/ui-hover.ogg`) in the `Esc` menu.
- **Rectangular Music Panel:**
  - Crisp HUD styling with a clean **2 px bottom progress line** (click to seek) and subtle **audio visualizer**.
  - **Local Folder:** Load `.mp3`, `.opus`, `.m4a`, `.flac`, `.ogg`, or `.wav` files directly from your device (or drag & drop).
  - **SoundCloud:** Paste any `soundcloud.com` track or playlist URL; tracks are extracted from a hidden off-screen Widget embed into the native track list, with automatic loudness matching (full widget gain + smooth engine SFX ducking while playing).
  - **0.4 s Menu Feedback-Killer:** Automatically low-pass filters (`520 Hz`) and ducks music smoothly when entering/leaving Pause, Settings, or Garage.
  - **Tunnel Echo:** Adds subtle cave delay/reverb to local music automatically inside mountain tunnels.
  - **Speed-Adaptive Volume (`Auto`):** Gently boosts volume up to `+18%` between `60–240 km/h`.
  - **Driving Media Hotkeys:** `[` Prev, `]` Next, `\` Play/Pause, `Ctrl+F` Search.
