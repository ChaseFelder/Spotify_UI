# Spectra: a Spotify UI redesign

A phone app prototype that reimagines Spotify with a physical, space-flavoured feel:

- **Home: the crate.** Dig through records in a 3D crate. Drag up, down or sideways with your finger to flip through albums and playlists, then pull one to play it.
- **Search: the black hole.** Type inside the black hole. Matching songs spiral in, then shoot back out into a readable result list (Songs, Artists, Albums). Recent searches and genre tiles show before you type.
- **Top Stats: your orbit.** Top artists orbit as planets; tap one to fly in. Top tracks fly past as a comet belt.
- **Library: the wheel.** Spin a drum of albums and playlists.
- **Now Playing:** a full-screen turntable you can spin to scrub.

## Run it

Open `standalone/index.html` in a browser, or serve the folder:

```bash
cd standalone && python3 -m http.server 8000
# then open http://localhost:8000
```

To try it on your phone, turn on GitHub Pages for this repo (Settings > Pages, deploy from the `main` branch) and open `/standalone/` on the Pages URL. The app scales to fit the screen.

## What's in here

| Folder | What it is |
| --- | --- |
| `design-canvas/` | The original design files from the Claude design canvas. `PhoneApp.dc.html` is the full phone prototype; the others are earlier rounds (desktop home, orbit, crate and turntable explorations). `canvas.json` is the canvas layout. These files run inside the design canvas. |
| `standalone/` | A version of the phone app that runs in any browser with no build step. `index.html` is generated from `design-canvas/PhoneApp.dc.html`; `mini-dc.js` is a small runtime that renders the design file's template and logic. |

## Updating the standalone app

`design-canvas/PhoneApp.dc.html` is the source of truth. After changing it, rebuild:

```bash
python3 standalone/build.py
```

Music data in the prototype is sample data; nothing connects to Spotify.
