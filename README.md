# Spectra: a Spotify UI redesign

A phone app prototype that reimagines Spotify with a physical, space-flavoured feel:

- **Home: the shelf.** Records stand on a floating wall shelf. Swipe sideways to slide along it; the one you're on slides forward. Section cards (Recent, Playlists, Albums) stand between groups. Pull a record to play it.
- **Search: the record.** Type on the label of a spinning record. Matching songs get pulled in, then show up as a readable result list (Songs, Artists, Albums, Playlists), with the top match in a little crate. Recent searches and genre tiles show before you type.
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
| `standalone/` | A version of the phone app that runs in any browser with no build step. `index.html` is generated from `design-canvas/PhoneApp.dc.html`; `mini-dc.js` is a small runtime that renders the design file's template and logic; `spotify.js` handles Spotify login, data, search and playback. |

## Updating the standalone app

`design-canvas/PhoneApp.dc.html` is the source of truth. After changing it, rebuild:

```bash
python3 standalone/build.py
```

## Spotify connection

Tap **Connect Spotify** at the top of the app to log in. Once connected, the app shows your own music:

- **Home shelf:** albums you played recently, Liked Songs and your playlists, and your saved albums.
- **Search:** live Spotify search on the record (songs, artists, albums, playlists). Tap a genre to find playlists for it.
- **Top Stats:** your top artists as planets and top tracks as the comet belt, for 4 weeks, 6 months and all time.
- **Library:** your playlists and albums on the wheel, with their tracks.
- **Your library:** the heart on Now Playing saves to your real Liked Songs. The ••• button next to any song (Now Playing, Search, playlist pages) can like it, add it to the queue, add it to one of your playlists, or make a new playlist.
- **Pages:** tap an artist (Search, Now Playing, Top Stats or a song's ••• menu) for their page with albums and singles and a Follow button. Albums from Search open their own page with a save button. The clock on Home shows Recently played.
- **Edit your playlists:** the pencil on your own playlist renames it or changes its cover. Remove songs from the ••• menu. Swipe a song right to add it to the queue.
- **Sleep timer and volume:** the sleep timer is in the ••• menu on Now Playing. The volume slider is in the device list.
- **Spectra extras:** the dice on Home digs a random record you haven't played lately (or shake your phone, turned on in Settings). Top Stats has a Timeline of how your top artists moved. Feed up to 3 songs to Crate radio from the ••• menu, then make the radio in Search. Tap your initial on Home for Settings: app color, night mode, shake to dig and log out.
- **Podcasts and audiobooks:** a Podcasts chip in Library lists the shows and audiobooks you follow. Their pages show each episode or chapter with its date and how much is left.
- **Queue, devices and repeat:** *Up next* shows Spotify's real queue. The device button on Now Playing switches where music plays (phone, computer, speaker). Next, back and repeat control Spotify directly.
- **Playback:** tapping anything plays it. On a computer it plays right in the page. On a phone, mobile browsers can't stream Spotify directly, so it plays on your Spotify app: open Spotify and start any song once, then control it from here.

## Install it on your phone

Open the site on your phone, then add it to your home screen: in Safari tap Share, then **Add to Home Screen**; in Chrome tap ⋮, then **Install app**. It opens full screen with its own icon, like a regular app.

- Your library and the last few playlists you opened are saved on the phone, so the app still opens with no signal. Playing music needs a connection.
- While Spectra itself plays audio (on a computer), the song shows on the lock screen and media keys work. On a phone, audio comes from the Spotify app, which already has lock screen controls.

Notes:
- Spotify requires a **Premium** account for developer apps, and an app in development mode allows up to 5 accounts. Add friends under *User Management* in the [Spotify developer dashboard](https://developer.spotify.com/dashboard).
- The app's Client ID is in `standalone/spotify-config.js`. Its Redirect URIs must include the page's address, e.g. `https://chasefelder.github.io/Spotify_UI/standalone/`.
- If you logged in before likes and playlists were added, tap **Reconnect Spotify** once to grant the extra permissions.
- Log out by opening the page with `#logout` at the end of the address.
- Without logging in, the app shows sample music.
