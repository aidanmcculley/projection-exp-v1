# Bioluminescence

An interactive projection installation: bioluminescent algae in dark water
that light up, swirl, and trail when people move through the projected space.

- **Jetson Orin Nano Super** runs a CSI camera + **YOLO26n-pose** (TensorRT)
  for multi-person skeletal tracking.
- Keypoints (with smoothed velocities) stream over WebSocket to a browser.
- The browser runs a **GPU stable-fluids sim** entirely in WebGL2 fragment
  shaders — semi-Lagrangian advection (MacCormack/BFECC for the glow field,
  so trails stay crisp), vorticity confinement, Jacobi pressure projection —
  plus a **sculpted-water render pass**: the glow field is shaded as a
  heightfield with specular white crests and fresnel rims, lit from within by
  the bioluminescent palette, with a **GPU droplet spray** (16k+ particles
  flung by the fluid), plankton sparkles, and bloom.
- A 4-corner homography calibration aligns the camera to the projection, so
  the glow appears exactly where you move.

```
CSI camera ──► pose service (Python, YOLO26n-pose @ TensorRT)
                  │  keypoints + velocities, homography-mapped, JSON @ ~30 Hz
                  ▼
              WebSocket ──► Chromium kiosk (WebGL2 fluid sim + render) ──► projector
```

## Quickstart (any laptop — no Jetson needed)

Frontend only (mouse = your hand stirring the water):

```bash
cd frontend
python3 -m http.server 8080
# open http://localhost:8080/?fake=1   (fake=1 adds two synthetic dancers)
```

Full pipeline with a webcam:

```bash
pip install -r requirements.txt
scripts/run_dev.sh
# open http://localhost:8000 and wave at your webcam
```

## Quickstart (Jetson)

```bash
scripts/setup_jetson.sh          # one-time: packages, sanity checks
python -m calibration.calibrate --config config/config.json   # align camera↔projector
scripts/run.sh                   # pose service + Chromium kiosk
```

The first run exports the TensorRT engine (10+ minutes — `run.sh` waits for
it). Set max performance for shows: `sudo nvpmodel -m 0 && sudo jetson_clocks`.

**Go/no-go check:** open `chrome://gpu` in the Jetson's Chromium — WebGL2
must say *Hardware accelerated*. If it shows SwiftShader/software, the kiosk
flags in `scripts/kiosk.sh` (`--use-gl=egl --ignore-gpu-blocklist`) usually
fix it; software rendering is not viable for the show.

## Calibration

`python -m calibration.calibrate` projects 4 crosshair targets, captures a
camera still (SPACE), lets you click the 4 targets in order on that still
(U undo, R retake), then shows a verification overlay — the warped camera
view should align with the projected grid. S saves `config/homography.json`,
which maps camera pixels → projector-normalized coordinates. Re-run whenever
the camera or projector moves.

Final check: run the app with `?debug=1` and stand in the space — the debug
dots should sit on your joints.

## Tuning

Everything is a URL parameter on the kiosk URL (`frontend/js/params.js` has
the full list). The defaults are tuned for glowing algae trails.

| Param | Default | Feel |
|---|---|---|
| `?curl=` | 32 | swirl strength (vorticity confinement) |
| `?dye=` | 1024 (720 on Jetson) | glow field resolution |
| `?sim=` | 256 | velocity grid resolution |
| `?force=` | 5500 | how hard movement pushes the water |
| `?radius=` | 0.18 | splat size |
| `?hard=` | 1.35 | splat rim hardness (1.0 = soft gaussian) |
| `?mac=0` | on | MacCormack sharp advection |
| `?shading=0` | on | sculpted-water surface lighting |
| `?height=` | 3.5 | surface relief steepness |
| `?spec=` | 0.85 | white crest intensity |
| `?droplets=0` | on | droplet spray |
| `?dropres=` | 128 | droplet texture side (128→16k, 256→64k) |
| `DENSITY_DISSIPATION` | 1.1 | lower = longer trails |
| `VELOCITY_DISSIPATION` | 0.25 | lower = swirls coast longer |
| `?bloom=0` | on | glow halo |
| `?degrade=0` | on | FPS auto-degrade ladder (off for benchmarking) |
| `?fake=1` | off | synthetic dancers |
| `?debug=1` | off | keypoint overlay |
| `?ws=` | same host | pose service WebSocket URL |

Keys: **F** fake skeletons · **D** debug overlay · **G** stats readout ·
**B** bloom · **M** MacCormack · **S** shading · **P** droplets.

If FPS stays below 45 for 2 s the frontend steps down a quality ladder, one
step per dip: droplets 16k→8k→4k, MacCormack off, dye 720, droplets off,
dye 512, bloom off, and finally shading off.

## Configuration

`config/config.json` — camera pipeline, model, tracking, server. Pass
multiple files to deep-merge overrides, e.g. laptop dev:

```bash
python -m pose_service --config config/config.json config/config.laptop.json
```

IMX477 note: the default nvargus caps are for IMX219-class 1280×720@30. For
IMX477 use a supported sensor mode, e.g.
`width=1920,height=1080,framerate=30/1`, and keep `camera.width/height` in
sync (they drive the identity mapping and calibration sanity checks).

Health check: `curl localhost:8000/health` → inference fps, backend
(tensorrt/pytorch), client count.

## Autostart (optional)

See `systemd/bioluminescence.service` — a user unit that runs `run.sh` in
the graphical session on boot.

## Troubleshooting

- **Camera wedged / `nvargus` errors** — `sudo systemctl restart nvargus-daemon`;
  the service also reopens the camera with backoff automatically.
- **`OpenCV lacks GStreamer` on startup** — a pip `opencv-python` is shadowing
  JetPack's system cv2; `pip3 uninstall opencv-python`.
- **TensorRT export fails** — the service falls back to PyTorch (slower but
  runs). Check `python3 -c "import tensorrt"` and free RAM during export.
- **No glow where people stand** — recalibrate; check `?debug=1` dots.
- **People not detected in the dark** — lock camera exposure/gain in the
  pipeline (`aelock=true`, `exposuretimerange`, `gainrange`) and add dim warm
  side-lighting (it barely pollutes the blue palette). Robust upgrade: NoIR
  camera + 850 nm IR floodlight makes tracking independent of the visuals.
- **Choppy visuals** — `sudo nvpmodel -m 0 && sudo jetson_clocks`; lower
  `?dye=512`; `?bloom=0`.
