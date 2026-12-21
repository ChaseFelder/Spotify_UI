/*
 * spotify.js: connects the Spectra prototype to a real Spotify account.
 * - Log in with Authorization Code + PKCE (no client secret).
 * - Load the user's recent albums, playlists, saved albums, top artists and top tracks
 *   into the shapes the prototype already uses (window.SPECTRA_DATA).
 * - Live search on the record (window.SPECTRA_SEARCH).
 * - Playback through the Web Playback SDK in this tab, or the user's active Spotify device.
 */
(function () {
  'use strict';
  const CLIENT_ID = window.SPOTIFY_CLIENT_ID;
  const REDIRECT = location.origin + location.pathname.replace(/index\.html$/, '');
  const SCOPES = ['user-top-read', 'user-read-recently-played', 'user-library-read', 'playlist-read-private',
    'playlist-read-collaborative', 'streaming', 'user-read-email', 'user-read-private',
    'user-read-playback-state', 'user-modify-playback-state', 'user-library-modify', 'playlist-modify-public',
    'playlist-modify-private', 'user-follow-read', 'user-follow-modify', 'ugc-image-upload', 'user-read-playback-position'].join(' ');
  // Older logins lack the scopes that change your library; they need one more login.
  const NEEDED = ['user-library-modify', 'playlist-modify-private', 'ugc-image-upload', 'user-read-playback-position'];
  const KEY = 'spectra.spotify.token', VERIFIER = 'spectra.spotify.verifier';
  // Phones and tablets (iPad says it is a Mac, so check for touch too).
  const IS_PHONE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  // The device you picked to play on, kept between visits.
  const DEV_KEY = 'spectra.device';
  let target = (() => { try { return JSON.parse(localStorage.getItem(DEV_KEY) || 'null') || {}; } catch (e) { return {}; } })();
  const devQ = (sep) => (target.id ? sep + 'device_id=' + encodeURIComponent(target.id) : '');

  // ---------- auth ----------
  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  function randomString(n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return Array.from(a, (x) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[x % 62]).join(''); }
  async function login() {
    const verifier = randomString(64);
    localStorage.setItem(VERIFIER, verifier);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const p = new URLSearchParams({ response_type: 'code', client_id: CLIENT_ID, scope: SCOPES, redirect_uri: REDIRECT, code_challenge_method: 'S256', code_challenge: challenge });
    location.assign('https://accounts.spotify.com/authorize?' + p);
  }
  function logout() { localStorage.removeItem(KEY); location.replace(REDIRECT); }
  const saveToken = (j, old) => { const tok = { access: j.access_token, refresh: j.refresh_token || (old && old.refresh), expires: Date.now() + (j.expires_in - 60) * 1000, scope: j.scope || (old && old.scope) || '' }; localStorage.setItem(KEY, JSON.stringify(tok)); return tok; };
  async function tokenRequest(body) {
    const r = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
    if (!r.ok) throw new Error('token ' + r.status);
    return r.json();
  }
  async function handleRedirect() {
    const q = new URLSearchParams(location.search);
    if (q.has('error')) { history.replaceState(null, '', REDIRECT); throw new Error('Spotify login was cancelled'); }
    if (!q.has('code')) return;
    const j = await tokenRequest({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT, client_id: CLIENT_ID, code_verifier: localStorage.getItem(VERIFIER) || '' });
    localStorage.removeItem(VERIFIER);
    saveToken(j);
    history.replaceState(null, '', REDIRECT);
  }
  let refreshing = null;
  async function token() {
    let t = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!t) return null;
    if (Date.now() < t.expires) return t.access;
    refreshing = refreshing || tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: CLIENT_ID }).then((j) => saveToken(j, t)).finally(() => { refreshing = null; });
    // Only forget the login when Spotify rejects it, not when the phone is offline.
    try { t = await refreshing; return t.access; } catch (e) { if (/^token 4/.test(e.message)) localStorage.removeItem(KEY); return null; }
  }

  // ---------- api ----------
  async function api(path, opts = {}, retry = true) {
    const tk = await token();
    if (!tk) throw new Error('not logged in');
    const r = await fetch(path.startsWith('http') ? path : 'https://api.spotify.com/v1' + path, { ...opts, headers: { Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    if (r.status === 401 && retry) { const t = JSON.parse(localStorage.getItem(KEY) || 'null'); if (t) { t.expires = 0; localStorage.setItem(KEY, JSON.stringify(t)); } return api(path, opts, false); }
    if (r.status === 429 && retry) { await new Promise((res) => setTimeout(res, (+r.headers.get('Retry-After') || 1) * 1000)); return api(path, opts, false); }
    if (r.status === 204) return null;
    const text = await r.text();
    const body = text ? (() => { try { return JSON.parse(text); } catch (e) { return text; } })() : null;
    if (!r.ok) { const err = new Error((body && body.error && body.error.message) || ('HTTP ' + r.status)); err.status = r.status; err.reason = body && body.error && body.error.reason; throw err; }
    return body;
  }

  // ---------- colors from cover art ----------
  const PALETTE = ['#4FD1C5', '#A78BFA', '#FF4FD8', '#F2C94C', '#34D399', '#FF7A59', '#F87171', '#60A5FA'];
  const hash = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
  function hsl(h, s, l) { s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l), f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); return '#' + [f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join(''); }
  function hueOf(hex) { const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; }
  const fallback = (seed) => { const a = PALETTE[hash(seed) % PALETTE.length]; return { accent: a, bg: hsl(hueOf(a), 55, 9) }; };
  const colorCache = new Map();
  function colorsOf(url, seed) {
    if (!url) return Promise.resolve(fallback(seed));
    if (colorCache.has(url)) return colorCache.get(url);
    const p = new Promise((resolve) => {
      const img = new Image(); img.crossOrigin = 'anonymous';
      const done = (v) => { clearTimeout(timer); resolve(v); };
      const timer = setTimeout(() => done(fallback(seed)), 2500);
      img.onerror = () => done(fallback(seed));
      img.onload = () => {
        try {
          const c = document.createElement('canvas'); c.width = c.height = 24; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 24, 24);
          const d = x.getImageData(0, 0, 24, 24).data; let best = null, bestScore = -1;
          for (let i = 0; i < d.length; i += 4) { const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0, score = sat * mx; if (score > bestScore) { bestScore = score; best = [d[i], d[i + 1], d[i + 2]]; } }
          if (!best || bestScore < .12) return done({ accent: '#E8E6F0', bg: '#111116' });
          const h = hueOf('#' + best.map((v) => v.toString(16).padStart(2, '0')).join(''));
          done({ accent: hsl(h, 80, 64), bg: hsl(h, 55, 9) });
        } catch (e) { done(fallback(seed)); }
      };
      img.src = url;
    });
    colorCache.set(url, p);
    return p;
  }

  // ---------- shaping Spotify objects into the prototype's data ----------
  const imgOf = (images) => (images && images.length ? (images[Math.min(1, images.length - 1)] || images[0]).url : '');
  const artCss = (url, accent) => (url ? 'url("' + url.replace(/"/g, '%22') + '") center / cover no-repeat, ' + accent : 'radial-gradient(circle at 30% 30%, ' + accent + ', #111 70%)');
  const names = (artists) => (artists || []).map((a) => a.name).join(', ');
  async function trackObj(t, from, ctx) {
    if (!t) return null;
    const url = imgOf(t.album && t.album.images), c = await colorsOf(url, t.id);
    return { track: t.name, artist: names(t.artists), art: artCss(url, c.accent), accent: c.accent, bg: c.bg, dur: Math.round((t.duration_ms || 210000) / 1000), from: from || (t.album && t.album.name) || '', uri: t.uri, ctx: ctx, artistUri: t.artists && t.artists[0] && t.artists[0].uri, albumUri: t.album && t.album.uri };
  }
  const albumPage = (a, art, c) => ({ name: a.name, sub: names(a.artists), kind: a.album_type === 'single' ? 'Single' : a.album_type === 'compilation' ? 'Compilation' : 'Album', type: 'Albums', art, accent: c.accent, bg: c.bg, ctx: a.uri, year: (a.release_date || '').slice(0, 4), track: a.name, artist: names(a.artists), dur: 210, artistUri: a.artists && a.artists[0] && a.artists[0].uri });
  const settled = (p) => p.then((v) => v, () => null);

  async function loadData() {
    const RANGE = [['short_term', '4 weeks'], ['medium_term', '6 months'], ['long_term', 'All time']];
    const [shows, books] = await Promise.all([settled(api('/me/shows?limit=20')), settled(api('/me/audiobooks?limit=20'))]);
    const [me, recent, playlists, saved, liked, ...tops] = await Promise.all([
      settled(api('/me')), settled(api('/me/player/recently-played?limit=30')), settled(api('/me/playlists?limit=50')),
      settled(api('/me/albums?limit=50')), settled(api('/me/tracks?limit=6')),
      ...RANGE.map(([r]) => settled(api('/me/top/artists?limit=8&time_range=' + r))),
      ...RANGE.map(([r]) => settled(api('/me/top/tracks?limit=10&time_range=' + r)))]);
    const topArtists = tops.slice(0, 3), topTracks = tops.slice(3);
    const items = [], sections = [];
    const addItem = async (it) => { items.push(it); return items.length - 1; };

    // Playlists: Liked Songs first, then every playlist you made or follow
    const plIdx = [];
    if (liked && liked.items && liked.items.length && me) {
      const ctx = 'spotify:user:' + me.id + ':collection';
      const objs = (await Promise.all(liked.items.map((x) => trackObj(x.track, 'Liked Songs', ctx)))).filter(Boolean);
      plIdx.push(await addItem({ name: 'Liked Songs', sub: (liked.total || objs.length) + ' songs', kind: 'Playlist', type: 'Playlists', track: objs[0].track, artist: objs[0].artist, dur: objs[0].dur, accent: '#A78BFA', bg: '#120E2E', art: 'radial-gradient(circle at 50% 55%, #F5F3FF 0 9%, transparent 9.5%), linear-gradient(135deg, #3B82F6, #A78BFA)', uri: objs[0].uri, ctx: ctx, tracks: objs.map((o) => ({ ...o, accent: '#A78BFA', bg: '#120E2E', from: 'Liked Songs' })) }));
    }
    const plItems = await Promise.all(((playlists && playlists.items) || []).filter(Boolean).map(async (p, k) => {
      const url = imgOf(p.images), c = await colorsOf(k < 24 ? url : '', p.id), total = ((p.items || p.tracks) || {}).total;
      let objs = [];
      const page = k < 6 ? await settled(api('/playlists/' + p.id + '/items?limit=5')) : null;
      if (page && page.items) objs = (await Promise.all(page.items.map((x) => trackObj(x.item || x.track, p.name, p.uri)))).filter((o) => o && o.uri && !/^spotify:episode/.test(o.uri));
      const first = objs[0];
      return { name: p.name, sub: total != null ? total + ' songs' : 'Playlist', kind: 'Playlist', type: 'Playlists', track: first ? first.track : p.name, artist: first ? first.artist : ((p.owner && p.owner.display_name) || ''), dur: first ? first.dur : 210, accent: c.accent, bg: c.bg, art: artCss(url, c.accent), uri: first ? first.uri : undefined, ctx: p.uri, plId: p.id, owned: !!(me && p.owner && p.owner.id === me.id) || !!p.collaborative, tracks: objs.length ? objs.map((o) => ({ ...o, art: artCss(url, c.accent), accent: c.accent, bg: c.bg })) : undefined };
    }));
    for (const it of plItems) plIdx.push(await addItem(it));
    // Saved albums: all of them (up to 200)
    let savedList = ((saved && saved.items) || []).slice(), nextUrl = saved && saved.next;
    while (nextUrl && savedList.length < 200) { const pg = await settled(api(nextUrl)); if (!pg) break; savedList = savedList.concat(pg.items || []); nextUrl = pg.next; }
    const alItems = await Promise.all(savedList.filter((x) => x && x.album).map(async (x, k) => {
      const a = x.album, url = imgOf(a.images), c = await colorsOf(k < 24 ? url : '', a.id);
      const tr = ((a.tracks && a.tracks.items) || []).slice(0, 5).map((t) => ({ track: t.name, artist: names(t.artists), art: artCss(url, c.accent), accent: c.accent, bg: c.bg, dur: Math.round(t.duration_ms / 1000), from: a.name, uri: t.uri, ctx: a.uri, albumUri: a.uri, artistUri: t.artists && t.artists[0] && t.artists[0].uri }));
      return { name: a.name, sub: names(a.artists), kind: 'Album', type: 'Albums', track: tr[0] ? tr[0].track : a.name, artist: names(a.artists), dur: tr[0] ? tr[0].dur : 210, accent: c.accent, bg: c.bg, art: artCss(url, c.accent), uri: tr[0] && tr[0].uri, ctx: a.uri, year: (a.release_date || '').slice(0, 4), artistUri: a.artists && a.artists[0] && a.artists[0].uri, tracks: tr.length ? tr : undefined };
    }));
    const alIdx = [];
    for (const it of alItems) alIdx.push(await addItem(it));
    // Recent: the albums and playlists you actually played from, newest first
    const recentIdx = [], recentTimes = [], seenCtx = new Set();
    for (const r of (recent && recent.items) || []) {
      const t = r.track; if (!t) continue;
      const cu = r.context && r.context.uri, ctx = cu && /^spotify:(album|playlist|show|user:[^:]+:collection)/.test(cu) ? cu : t.album && t.album.uri;
      if (!ctx || seenCtx.has(ctx)) continue; seenCtx.add(ctx);
      let idx = items.findIndex((it) => it.ctx === ctx);
      if (idx < 0 && /^spotify:playlist:/.test(ctx)) {
        const pl = await settled(api('/playlists/' + ctx.split(':')[2] + '?fields=name,uri,images,owner(display_name)'));
        if (pl) { const url = imgOf(pl.images), c = await colorsOf(url, ctx), o = await trackObj(t, pl.name, ctx); idx = await addItem({ name: pl.name, sub: (pl.owner && pl.owner.display_name) || 'Playlist', kind: 'Playlist', type: 'Playlists', track: o.track, artist: o.artist, dur: o.dur, accent: c.accent, bg: c.bg, art: artCss(url, c.accent), uri: o.uri, ctx }); }
      }
      if (idx < 0 && t.album) {
        const o = await trackObj(t, t.album.name, t.album.uri);
        idx = items.findIndex((it) => it.ctx === t.album.uri);
        if (idx < 0) idx = await addItem({ name: t.album.name, sub: names(t.album.artists), kind: 'Album', type: 'Albums', track: o.track, artist: o.artist, dur: o.dur, accent: o.accent, bg: o.bg, art: o.art, uri: o.uri, ctx: t.album.uri, albumId: t.album.id, artistUri: o.artistUri });
      }
      if (idx < 0 || recentIdx.includes(idx)) continue;
      recentIdx.push(idx); recentTimes.push(Date.parse(r.played_at) || 0);
      if (recentIdx.length >= 6) break;
    }
    // first few songs for recent albums that aren't saved (for their page preview)
    await Promise.all(recentIdx.filter((i) => items[i].albumId && !items[i].tracks).map(async (i) => {
      const it = items[i], page = await settled(api('/albums/' + it.albumId + '/tracks?limit=5'));
      if (page && page.items) it.tracks = page.items.map((t) => ({ track: t.name, artist: names(t.artists), art: it.art, accent: it.accent, bg: it.bg, dur: Math.round(t.duration_ms / 1000), from: it.name, uri: t.uri, ctx: it.ctx, albumUri: it.ctx }));
    }));
    const recentList = [], seenT = new Set();
    for (const r of (recent && recent.items) || []) { if (!r.track || seenT.has(r.track.uri)) continue; seenT.add(r.track.uri); const cu = r.context && r.context.uri; const o = await trackObj(r.track, 'Recently played', cu && /^spotify:(album|playlist|show|user:[^:]+:collection)/.test(cu) ? cu : r.track.album && r.track.album.uri); if (o) { o.playedAt = Date.parse(r.played_at) || 0; const ci = items.findIndex((it) => it.ctx === o.ctx); if (ci >= 0) o.from = items[ci].name; recentList.push(o); } }
    if (recentIdx.length) sections.push({ id: 'Recent', items: recentIdx });
    if (plIdx.length) sections.push({ id: 'Playlists', items: plIdx.slice(0, 3) });
    if (alIdx.length) sections.push({ id: 'Albums', items: alIdx.slice(0, 3) });
    if (!items.length) return null;

    // Top artists (planets) and top tracks (comet belt)
    const artists = [], aIndex = new Map(), trackObjs = [];
    const allTops = [];
    for (let r = 0; r < 3; r++) allTops[r] = (await Promise.all(((topTracks[r] && topTracks[r].items) || []).map((t) => trackObj(t)))).filter(Boolean);
    allTops.forEach((list) => list.forEach((o) => trackObjs.push(o)));
    const ranges = [];
    for (let r = 0; r < 3; r++) {
      const order = [];
      for (const a of ((topArtists[r] && topArtists[r].items) || []).slice(0, 8)) {
        if (!aIndex.has(a.id)) {
          const url = imgOf(a.images), c = await colorsOf(url, a.id);
          const mine = trackObjs.filter((o) => o.artist.split(', ').includes(a.name)).filter((o, k, arr) => arr.findIndex((x) => x.uri === o.uri) === k).slice(0, 3);
          aIndex.set(a.id, artists.length);
          artists.push({ uri: a.uri, name: a.name, genre: (a.genres && a.genres[0]) ? a.genres[0].replace(/\b\w/g, (m) => m.toUpperCase()) : '', art: artCss(url, c.accent), accent: c.accent, bg: c.bg, tops: mine.map((o) => o.track), topObjs: mine.map((o) => ({ ...o, from: a.name + ' · top tracks' })) });
        }
        order.push(aIndex.get(a.id));
      }
      ranges.push({ label: RANGE[r][1], order, tops: allTops[r].map((o) => o.track) });
    }
    // Podcasts and audiobooks you follow
    const podIdx = [];
    for (const x of [...((shows && shows.items) || []).map((v) => ({ v: v.show, book: false })), ...((books && books.items) || []).map((v) => ({ v: v.audiobook || v, book: true }))]) {
      const v = x.v; if (!v || !v.uri) continue;
      const url = imgOf(v.images), c = await colorsOf(url, v.id), by = x.book ? 'Audiobook · ' + names(v.authors) : (v.publisher || 'Podcast');
      podIdx.push(await addItem({ name: v.name, sub: by, kind: x.book ? 'Audiobook' : 'Podcast', type: 'Podcasts', track: v.name, artist: by, dur: 1800, accent: c.accent, bg: c.bg, art: artCss(url, c.accent), ctx: v.uri }));
    }
    const libOrder = [...plIdx, ...alIdx, ...podIdx]; // only things you saved or follow
    return { items, sections, libOrder, artists, ranges, extraTracks: trackObjs, user: me, recent: recentList, recentTimes };
  }

  // ---------- live search ----------
  const searchCache = new Map(); let searchTimer = null;
  function search(q, rerender) {
    const key = q.toLowerCase();
    if (searchCache.has(key)) return searchCache.get(key);
    const pending = { pending: true };
    searchCache.set(key, pending);
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      try {
        const res = await api('/search?type=track,artist,album,playlist&limit=10&q=' + encodeURIComponent(q));
        const tracks = await Promise.all(((res.tracks && res.tracks.items) || []).filter(Boolean).map(async (t) => { const o = await trackObj(t, t.album && t.album.name, t.album && t.album.uri); return { kind: 'Song', title: t.name, sub: o.artist, meta: Math.floor(o.dur / 60) + ':' + String(o.dur % 60).padStart(2, '0'), art: o.art, accent: o.accent, obj: o }; }));
        const artists = await Promise.all(((res.artists && res.artists.items) || []).filter(Boolean).map(async (a) => { const url = imgOf(a.images), c = await colorsOf(url, a.id); const art = artCss(url, c.accent); return { kind: 'Artist', title: a.name, sub: (a.genres && a.genres[0]) || 'Artist', meta: 'Artist', art, accent: c.accent, obj: { track: a.name, artist: 'Artist radio', art, accent: c.accent, bg: c.bg, dur: 210, from: a.name, ctx: a.uri }, page: { name: a.name, sub: (a.genres && a.genres[0]) || 'Artist', kind: 'Artist', art, accent: c.accent, bg: c.bg, ctx: a.uri } }; }));
        const albums = await Promise.all(((res.albums && res.albums.items) || []).filter(Boolean).map(async (a) => { const url = imgOf(a.images), c = await colorsOf(url, a.id); const art = artCss(url, c.accent); return { kind: a.album_type === 'single' ? 'Single' : 'Album', title: a.name, sub: names(a.artists), meta: a.album_type === 'single' ? 'Single' : 'Album', art, accent: c.accent, obj: { track: a.name, artist: names(a.artists), art, accent: c.accent, bg: c.bg, dur: 210, from: a.name, ctx: a.uri }, page: albumPage(a, art, c) }; }));
        const playlists = await Promise.all(((res.playlists && res.playlists.items) || []).filter(Boolean).map(async (p) => { const url = imgOf(p.images), c = await colorsOf(url, p.id), art = artCss(url, c.accent), owner = (p.owner && p.owner.display_name) || 'Spotify', total = (p.items || p.tracks || {}).total;
          const sub = total != null ? total + ' songs' : 'Playlist';
          return { kind: 'Playlist', title: p.name, sub: 'By ' + owner, meta: sub, art, accent: c.accent, obj: { track: p.name, artist: owner, art, accent: c.accent, bg: c.bg, dur: 210, from: p.name, ctx: p.uri }, page: { name: p.name, sub, kind: 'Playlist', type: 'Playlists', track: p.name, artist: owner, dur: 210, art, accent: c.accent, bg: c.bg, ctx: p.uri, plId: p.id, owned: false } }; }));
        searchCache.set(key, { tracks, artists, albums, playlists });
      } catch (e) { searchCache.delete(key); toast('Search failed: ' + e.message); searchCache.set(key, { tracks: [], artists: [], albums: [], playlists: [] }); }
      rerender();
    }, 280);
    return pending;
  }

  // ---------- full track lists for the playlist / album page ----------
  const trackCache = new Map();
  // The last few song lists you opened are kept on this device for when there's no signal.
  const OFF = 'spectra.cache.list:', OFF_INDEX = 'spectra.cache.lists';
  function offlineList(key) { try { return JSON.parse(localStorage.getItem(OFF + key) || 'null'); } catch (e) { return null; } }
  function saveOffline(key, list, total) {
    try {
      const idx = JSON.parse(localStorage.getItem(OFF_INDEX) || '[]').filter((k) => k !== key); idx.unshift(key);
      for (const old of idx.splice(8)) localStorage.removeItem(OFF + old);
      localStorage.setItem(OFF + key, JSON.stringify({ at: Date.now(), total, tracks: list.slice(0, 1500) }));
      localStorage.setItem(OFF_INDEX, JSON.stringify(idx));
    } catch (e) { /* storage full: skip */ }
  }
  // Podcast episodes and audiobook chapters, with how much is left to hear.
  function spoken(e, item, dated) {
    if (!e || !e.uri) return null;
    const dur = Math.round((e.duration_ms || 0) / 1000), rp = e.resume_point || {}, left = rp.fully_played ? 0 : Math.max(0, dur - Math.round((rp.resume_position_ms || 0) / 1000));
    const mins = (x) => Math.max(1, Math.round(x / 60)) + ' min';
    const when = dated && e.release_date ? new Date(e.release_date + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' · ' : '';
    const status = rp.fully_played ? 'Played' : rp.resume_position_ms ? mins(left) + ' left' : mins(dur);
    return { track: e.name, artist: when + status, art: imgOf(e.images) ? artCss(imgOf(e.images), item.accent) : item.art, accent: item.accent, bg: item.bg, dur, from: item.name, uri: e.uri, ctx: item.ctx };
  }
  function tracks(item, rerender) {
    const key = item.ctx || item.name;
    if (trackCache.has(key)) return trackCache.get(key);
    if (!item.ctx) return null;
    trackCache.set(key, { pending: true });
    (async () => {
      const lite = (t, art) => (t && t.uri && !/^spotify:episode/.test(t.uri) ? { track: t.name, artist: names(t.artists), art: art || artCss(imgOf(t.album && t.album.images), item.accent), accent: item.accent, bg: item.bg, dur: Math.round((t.duration_ms || 0) / 1000), from: item.name, uri: t.uri, ctx: item.ctx, artistUri: t.artists && t.artists[0] && t.artists[0].uri, albumUri: (t.album && t.album.uri) || (/^spotify:album:/.test(item.ctx) ? item.ctx : undefined) } : null);
      // Load every page (50 tracks each), showing each page as it arrives.
      let first, pick;
      if (/:collection$/.test(item.ctx)) { first = '/me/tracks?limit=50'; pick = (x) => lite(x.track); }
      else if (/^spotify:album:/.test(item.ctx)) { first = '/albums/' + item.ctx.split(':')[2] + '/tracks?limit=50'; pick = (t) => lite(t, item.art); }
      else if (/^spotify:show:/.test(item.ctx)) { first = '/shows/' + item.ctx.split(':')[2] + '/episodes?limit=50'; pick = (e) => spoken(e, item, true); }
      else if (/^spotify:audiobook:/.test(item.ctx)) { first = '/audiobooks/' + item.ctx.split(':')[2] + '/chapters?limit=50'; pick = (e) => spoken(e, item, false); }
      else if (/^spotify:playlist:/.test(item.ctx)) { first = '/playlists/' + item.ctx.split(':')[2] + '/items?limit=50'; pick = (x) => lite(x.item || x.track); }
      let url = first, out = [], total = null, note = '';
      try {
        while (url) {
          const page = await api(url);
          total = page.total;
          out = out.concat((page.items || []).map(pick).filter(Boolean));
          url = page.next;
          if (url) { trackCache.set(key, { tracks: out, total, loading: true, note: 'Loading songs… ' + out.length + ' of ' + total }); rerender(); }
        }
      } catch (e) {
        const kept = offlineList(key);
        if (!out.length && kept) { trackCache.set(key, { tracks: kept.tracks, total: kept.total, note: 'Offline: this is the copy saved on ' + new Date(kept.at).toLocaleDateString() + '.' }); rerender(); return; }
        if (!out.length) out = item.tracks || [];
        note = e.status === 403 && !total ? 'Spotify only lets this app list every track of playlists you own or collaborate on. Play still works for the whole playlist.' : 'Could not load every song (' + e.message + '). Showing ' + out.length + (total ? ' of ' + total : '') + '.';
      }
      trackCache.set(key, { tracks: out, total: total || out.length, note });
      if (!note) saveOffline(key, out, total || out.length);
      rerender();
    })();
    return trackCache.get(key);
  }

  // ---------- library, queue, devices, playlists ----------
  const likeCache = new Map(); let likeWait = new Set(), likeTimer = null, likeListeners = [];
  function needsUpgrade() { const t = JSON.parse(localStorage.getItem(KEY) || 'null'); return !!t && NEEDED.some((x) => !(t.scope || '').split(' ').includes(x)); }
  // true / false once known; undefined while Spotify is checked (checks are batched, 40 at a time).
  function isLiked(uri, rerender) {
    if (!uri || !/^spotify:(track|album|artist|playlist|show|episode|audiobook):/.test(uri)) return undefined;
    if (likeCache.has(uri)) return likeCache.get(uri);
    likeWait.add(uri); if (rerender && !likeListeners.includes(rerender)) likeListeners.push(rerender);
    clearTimeout(likeTimer);
    likeTimer = setTimeout(async () => {
      const list = [...likeWait].slice(0, 40); likeWait = new Set([...likeWait].slice(40));
      try { const r = await api('/me/library/contains?uris=' + list.map(encodeURIComponent).join(',')); list.forEach((u, k) => likeCache.set(u, !!r[k])); }
      catch (e) { list.forEach((u) => likeCache.set(u, false)); }
      const ls = likeListeners; likeListeners = []; ls.forEach((f) => f());
    }, 120);
    return undefined;
  }
  const setLiked = (o, on) => setSaved(o && o.uri, on);
  // Save or remove any Spotify item: a song (Liked Songs), an album, an artist (follow), a playlist or a show.
  async function setSaved(uri, on) {
    if (!uri) return false;
    likeCache.set(uri, on);
    const kind = uri.split(':')[1];
    try {
      await api('/me/library?uris=' + encodeURIComponent(uri), { method: on ? 'PUT' : 'DELETE' });
      if (kind === 'track') for (const k of [...trackCache.keys()]) if (/:collection$/.test(k)) trackCache.delete(k);
      toast(kind === 'track' ? (on ? 'Added to Liked Songs' : 'Removed from Liked Songs') : kind === 'artist' ? (on ? 'Following' : 'Unfollowed') : (on ? 'Saved to your library' : 'Removed from your library'));
      return true;
    } catch (e) {
      likeCache.set(uri, !on);
      toast(e.status === 403 || e.status === 401 ? 'Reconnect Spotify (button at the top) to let Spectra change your library.' : 'Could not update Liked Songs: ' + e.message);
      return false;
    }
  }
  async function addToQueue(o) {
    if (!o || !o.uri) return;
    try { await api('/me/player/queue?uri=' + encodeURIComponent(o.uri) + devQ('&'), { method: 'POST' }); toast('Added to queue'); queueState = null; }
    catch (e) { toast(e.status === 404 ? 'Start playing something first, then add to the queue.' : 'Could not add to queue: ' + e.message); }
  }
  let queueState = null;
  function queue(rerender, fresh) {
    if (queueState && !fresh) return queueState;
    queueState = queueState && queueState.items ? { ...queueState, pending: true } : { pending: true };
    (async () => {
      try {
        const r = await api('/me/player/queue');
        const items = await Promise.all(((r && r.queue) || []).slice(0, 20).filter((t) => t && t.uri).map(async (t) => { const url = imgOf(t.album && t.album.images), c = await colorsOf(url, t.uri); return { track: t.name, artist: names(t.artists || (t.show ? [{ name: t.show.name }] : [])), art: artCss(url, c.accent), accent: c.accent, bg: c.bg, dur: Math.round((t.duration_ms || 0) / 1000), from: 'Queue', uri: t.uri }; }));
        queueState = { items };
      } catch (e) { queueState = { items: [], note: e.status === 404 ? 'Nothing is playing right now.' : 'Could not load the queue.' }; }
      rerender();
    })();
    return queueState;
  }
  let devState = null;
  function devices(rerender, fresh) {
    if (devState && !fresh) return devState;
    devState = devState && devState.list ? { ...devState, pending: true } : { pending: true };
    (async () => {
      try { devState = { list: await fetchDevices() }; }
      catch (e) { devState = { list: [], error: true }; }
      rerender();
    })();
    return devState;
  }
  async function fetchDevices() {
    const r = await api('/me/player/devices'), all = (r && r.devices) || [];
    return all.filter((d) => d.id && !d.is_restricted).map((d) => ({ id: d.id, name: d.name, type: d.type, volume: d.volume_percent, canVolume: d.supports_volume !== false, active: d.is_active || (d.id === target.id && !all.some((x) => x.is_active)), here: d.id === deviceId }));
  }
  // Pick the best device when nothing is chosen or the chosen one has gone away: the one you picked last, then a phone, then anything.
  function bestDevice(list) {
    if (IS_PHONE) return (picked && list.find((d) => d.id === target.id)) || list.find((d) => d.here) || list.find((d) => d.id === target.id) || list.find((d) => /smartphone|tablet/i.test(d.type)) || list.find((d) => d.active) || list[0] || null;
    return list.find((d) => d.id === target.id) || list.find((d) => target.name && d.name === target.name) || list.find((d) => d.active)
      || (IS_PHONE ? list.find((d) => /smartphone|tablet/i.test(d.type)) : null) || list.find((d) => d.here) || list[0] || null;
  }
  function setTarget(d) {
    target = d ? { id: d.id, name: d.name } : {};
    try { localStorage.setItem(DEV_KEY, JSON.stringify(target)); } catch (e) {}
  }
  async function transfer(id) {
    const d = (devState && devState.list || []).find((x) => x.id === id) || { id };
    setTarget(d); picked = true;
    if (devState && devState.list) devState = { list: devState.list.map((x) => ({ ...x, active: x.id === id })) };
    if (comp) { syncing = true; try { comp.setState({}); } finally { syncing = false; } }
    const now = comp && comp.state.now, wantPlay = !!(comp && comp.state.playing) && !pendingPlay;
    try {
      await api('/me/player', { method: 'PUT', body: JSON.stringify({ device_ids: [id], play: wantPlay }) });
      if (pendingPlay) { const f = pendingPlay; pendingPlay = null; await f(); }
      toast('Switched to ' + (d.name || 'that device'));
    } catch (e) {
      // Nothing to hand over yet (Spotify returns 404 when no session exists). Start the current song on that device instead.
      const f = pendingPlay || (now && (now.uri || now.ctx) ? () => playObj(now) : null);
      if (f) { pendingPlay = null; await f(); }
      else if (e.status !== 404) toast('Could not switch device: ' + e.message);
      else toast('Ready to play on ' + (d.name || 'that device') + '. Pick a song.');
    }
    devState = null; setTimeout(poll, 1200);
  }
  // No device was reachable: open the device sheet so you can wake up the Spotify app, and play the song once a device shows up.
  function needDevice(f, msg) {
    pendingPlay = f;
    if (comp) { syncing = true; try { comp.setState({ dev: true }); } finally { syncing = false; } }
    devices(() => comp && comp.setState({}), true);
    toast(msg || (IS_PHONE ? 'Tap "Open Spotify app", then come back here. Your song will start on your phone.' : 'Open Spotify on any of your devices, then pick it here.'));
  }
  // Coming back from the Spotify app: look for the phone a few times, then play what you picked.
  async function wakeCheck() {
    if (document.visibilityState !== 'visible' || !comp) return;
    for (let i = 0; i < 6; i++) {
      let list = [];
      try { list = await fetchDevices(); } catch (e) {}
      devState = { list }; comp.setState({});
      const d = list.length ? bestDevice(list) : null;
      if (d) {
        if (pendingPlay) { setTarget(d); const f = pendingPlay; pendingPlay = null; syncing = true; try { comp.setState({ dev: false }); } finally { syncing = false; } await f(); }
        else if (!target.id) setTarget(d);
        return;
      }
      if (!pendingPlay) return;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  // Tapping "Open Spotify app": keep whatever song is showing so it starts once you come back.
  function wake() { const live = devState && devState.list && devState.list.some((d) => d.active); if (!pendingPlay && comp && !(live && comp.state.playing) && comp.state.now && (comp.state.now.uri || comp.state.now.ctx)) { const o = comp.state.now; pendingPlay = () => playObj(o); } }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { wakeCheck(); setTimeout(poll, 800); } });
  let plState = null;
  function myPlaylists(rerender) {
    if (plState) return plState;
    plState = { pending: true };
    (async () => {
      try {
        const me = await api('/me'); let url = '/me/playlists?limit=50', out = [];
        while (url && out.length < 300) { const pg = await api(url); out = out.concat(pg.items.filter((p) => p && (p.owner && p.owner.id === me.id || p.collaborative))); url = pg.next; }
        plState = { list: out.map((p) => ({ id: p.id, name: p.name, art: artCss(imgOf(p.images), '#7C6CF2') })) };
      } catch (e) { plState = { list: [] }; }
      rerender();
    })();
    return plState;
  }
  async function addToPlaylist(pl, o) {
    if (!pl || !o || !o.uri) return;
    try { await api('/playlists/' + pl.id + '/items', { method: 'POST', body: JSON.stringify({ uris: [o.uri] }) }); toast('Added to ' + pl.name); trackCache.delete('spotify:playlist:' + pl.id); }
    catch (e) { toast(e.status === 403 || e.status === 401 ? 'Reconnect Spotify (button at the top) to let Spectra edit playlists.' : 'Could not add to playlist: ' + e.message); }
  }
  async function newPlaylist(name, o) {
    try {
      const pl = await api('/me/playlists', { method: 'POST', body: JSON.stringify({ name, public: false }) });
      plState = null;
      if (o) await addToPlaylist({ id: pl.id, name: pl.name }, o); else toast('Made ' + pl.name);
    } catch (e) { toast('Could not make the playlist: ' + e.message); }
  }
  let volTimer = null;
  function volume(v) { clearTimeout(volTimer); volTimer = setTimeout(() => control('volume?volume_percent=' + Math.round(v), 'PUT'), 250); if (devState && devState.list) devState = { list: devState.list.map((x) => (x.active ? { ...x, volume: v } : x)) }; }
  // Artist page: the artist plus their albums and singles.
  const artistCache = new Map();
  // Artist albums: Spotify caps this endpoint at 10 per request now, so read it in pages of 10 (up to 60).
  async function artistAlbums(id, groups) {
    const base = '/artists/' + id + '/albums?include_groups=' + groups + '&limit=10';
    const first = await api(base + '&offset=0'), total = Math.min(60, (first && first.total) || 0), rest = [];
    for (let off = 10; off < total; off += 10) rest.push(settled(api(base + '&offset=' + off)));
    return { items: [first, ...(await Promise.all(rest))].flatMap((pg) => (pg && pg.items) || []) };
  }
  function artistPage(item, rerender) {
    const id = (item.ctx || '').split(':')[2];
    if (!id) return { albums: [], singles: [] };
    if (artistCache.has(id)) return artistCache.get(id);
    artistCache.set(id, { pending: true });
    (async () => {
      try {
        const [a, al] = await Promise.all([settled(api('/artists/' + id)), artistAlbums(id, 'album,single,compilation')]);
        const seen = new Set(), all = [];
        for (const x of (al && al.items) || []) { const k = x.name.toLowerCase() + x.album_type; if (seen.has(k)) continue; seen.add(k); const url = imgOf(x.images), c = await colorsOf(url, x.id); all.push(albumPage(x, artCss(url, c.accent), c)); }
        all.sort((p, q) => (q.year || '').localeCompare(p.year || ''));
        const url = a ? imgOf(a.images) : '', c = a ? await colorsOf(url, a.id) : null;
        artistCache.set(id, { albums: all.filter((x) => x.kind !== 'Single'), singles: all.filter((x) => x.kind === 'Single'), art: a && url ? artCss(url, c.accent) : null, accent: c && c.accent, bg: c && c.bg, genres: (a && a.genres) || [] });
      } catch (e) { artistCache.set(id, { albums: [], singles: [], note: 'Could not load this artist (' + e.message + ').' }); }
      rerender();
    })();
    return artistCache.get(id);
  }
  // Turn a song's album or artist link into a page item.
  const linkCache = new Map();
  function pageFor(uri, rerender) {
    if (!uri) return null;
    if (linkCache.has(uri)) return linkCache.get(uri);
    linkCache.set(uri, { pending: true });
    (async () => {
      const [, kind, id] = uri.split(':');
      try {
        if (kind === 'album') { const a = await api('/albums/' + id); const url = imgOf(a.images), c = await colorsOf(url, a.id); linkCache.set(uri, { item: albumPage(a, artCss(url, c.accent), c) }); }
        else { const a = await api('/artists/' + id); const url = imgOf(a.images), c = await colorsOf(url, a.id); linkCache.set(uri, { item: { name: a.name, sub: (a.genres && a.genres[0]) || 'Artist', kind: 'Artist', art: artCss(url, c.accent), accent: c.accent, bg: c.bg, ctx: a.uri } }); }
      } catch (e) { linkCache.set(uri, { error: e.message }); toast('Could not open that page: ' + e.message); }
      rerender();
    })();
    return linkCache.get(uri);
  }
  // Editing your own playlists.
  async function renamePlaylist(item, name) {
    const id = item.plId || (item.ctx || '').split(':')[2];
    try { await api('/playlists/' + id, { method: 'PUT', body: JSON.stringify({ name }) }); toast('Renamed to ' + name); return true; }
    catch (e) { toast('Could not rename: ' + e.message); return false; }
  }
  async function setCover(item, jpegBase64) {
    const id = item.plId || (item.ctx || '').split(':')[2];
    try { await api('/playlists/' + id + '/images', { method: 'PUT', body: jpegBase64, headers: { 'Content-Type': 'image/jpeg' } }); toast('Cover updated. Spotify can take a minute to show it everywhere.'); return true; }
    catch (e) { toast(e.status === 401 || e.status === 403 ? 'Reconnect Spotify (button at the top) to change covers.' : 'Could not change the cover: ' + e.message); return false; }
  }
  async function removeFromPlaylist(item, o) {
    const id = item.plId || (item.ctx || '').split(':')[2];
    try {
      await api('/playlists/' + id + '/items', { method: 'DELETE', body: JSON.stringify({ items: [{ uri: o.uri }] }) });
      const c = trackCache.get(item.ctx);
      if (c && c.tracks) trackCache.set(item.ctx, { ...c, tracks: c.tracks.filter((x) => x.uri !== o.uri), total: Math.max(0, (c.total || 1) - 1) });
      toast('Removed from ' + item.name); return true;
    } catch (e) { toast('Could not remove the song: ' + e.message); return false; }
  }
  // Crate radio: songs from the albums of the artists you fed in.
  const shuffleArr = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  async function radio(seeds) {
    const out = [...seeds], seen = new Set(seeds.map((o) => o.uri));
    for (const sd of seeds) {
      const id = (sd.artistUri || '').split(':')[2]; if (!id) continue;
      try {
        const al = await artistAlbums(id, 'album,single');
        for (const a of shuffleArr((al.items || []).slice()).slice(0, 4)) {
          const url = imgOf(a.images), c = await colorsOf(url, a.id), art = artCss(url, c.accent);
          const tr = await api('/albums/' + a.id + '/tracks?limit=50');
          for (const t of shuffleArr((tr.items || []).slice()).slice(0, 3)) {
            if (!t.uri || seen.has(t.uri)) continue; seen.add(t.uri);
            out.push({ track: t.name, artist: names(t.artists), art, accent: c.accent, bg: c.bg, dur: Math.round((t.duration_ms || 0) / 1000), from: 'Crate radio', uri: t.uri, artistUri: t.artists && t.artists[0] && t.artists[0].uri, albumUri: a.uri });
          }
        }
      } catch (e) { /* skip this artist */ }
    }
    return shuffleArr(out).slice(0, 40);
  }
  async function playList(list, again) {
    if (!list.length) return;
    await sdkSettle();
    try {
      await api('/me/player/play' + devQ('?'), { method: 'PUT', body: JSON.stringify({ uris: list.map((o) => o.uri).filter(Boolean) }) });
      confirmStarted(target.id, target.name, () => playList(list, true));
      lastUri = list[0].uri; syncing = true; try { comp.setState({ now: { ...list[0], from: 'Crate radio' }, playing: true, t: 0 }); } finally { syncing = false; }
      toast('Crate radio: ' + list.length + ' songs'); setTimeout(poll, 1200);
    } catch (e) { if (e.status === 404 && !again && await pickDevice()) return playList(list, true); if (e.status === 404) needDevice(() => playList(list, true)); else toast('Could not start the radio: ' + e.message); }
  }
  const next = () => control('next', 'POST').then(() => setTimeout(poll, 700));
  const prev = () => control('previous', 'POST').then(() => setTimeout(poll, 700));
  const repeat = (mode) => control('repeat?state=' + mode, 'PUT');

  // ---------- playback ----------
  let deviceId = null, sdkPlayer = null, comp = null, syncing = false, lastUri = null, pendingPlay = null, picked = false;
  // The in-page player. On a computer it starts right away. On an iPhone, Safari only lets a page make sound from a tap,
  // so the player is created and its audio unlocked inside your first tap, and unlocked again on every tap after that.
  let sdkWait = null, sdkReady = null, sdkFailed = false, needKick = false;
  function makePlayer() {
    if (sdkPlayer || sdkFailed || !window.Spotify || !window.Spotify.Player) return;
    sdkPlayer = new Spotify.Player({ name: IS_PHONE ? 'Spectra (this phone)' : 'Spectra', getOAuthToken: (cb) => token().then((t) => t && cb(t)), volume: 0.8 });
    sdkWait = new Promise((res) => { sdkReady = res; });
    setTimeout(() => sdkReady && sdkReady(false), 8000);
    sdkPlayer.addListener('ready', ({ device_id }) => {
      deviceId = device_id;
      // On a phone the in-page player is the default, unless you picked another device yourself this visit.
      if (!target.id || (IS_PHONE && !picked)) setTarget({ id: device_id, name: IS_PHONE ? 'Spectra (this phone)' : 'Spectra' });
      if (sdkReady) { sdkReady(true); sdkReady = null; }
    });
    sdkPlayer.addListener('not_ready', () => { if (target.id === deviceId) setTarget(null); deviceId = null; });
    const fail = (why) => () => {
      sdkFailed = true; if (deviceId && target.id === deviceId) setTarget(null); deviceId = null; if (sdkReady) { sdkReady(false); sdkReady = null; }
      if (IS_PHONE) toast(why);
    };
    sdkPlayer.addListener('initialization_error', fail('This browser cannot play Spotify audio itself, so music will play through the Spotify app.'));
    sdkPlayer.addListener('authentication_error', fail('Tap Reconnect Spotify so music can play in Spectra.'));
    sdkPlayer.addListener('account_error', fail('Playing music in Spectra needs Spotify Premium.'));
    sdkPlayer.addListener('autoplay_failed', () => { needKick = true; toast('Tap play once more to turn the sound on.'); });
    sdkPlayer.addListener('playback_error', ({ message }) => toast('Could not play this song: ' + message));
    sdkPlayer.addListener('player_state_changed', (st) => { if (target.id && target.id !== deviceId) return; if (st && st.track_window && st.track_window.current_track) syncFrom(st.track_window.current_track, st.position, st.paused, st.context && st.context.metadata && st.context.metadata.name, st.context && st.context.uri); });
    if (IS_PHONE) try { sdkPlayer.activateElement(); } catch (e) {}
    sdkPlayer.connect().then((ok) => { if (!ok) fail('Could not start the player in Spectra, so music will play through the Spotify app.')(); });
  }
  function onTap() {
    if (!sdkPlayer) { makePlayer(); return; }
    try { sdkPlayer.activateElement(); } catch (e) {}
    if (needKick) { needKick = false; try { sdkPlayer.resume(); } catch (e) {} }
  }
  function loadSDK() {
    window.onSpotifyWebPlaybackSDKReady = () => { if (!IS_PHONE) makePlayer(); };
    if (IS_PHONE) { document.addEventListener('touchend', onTap, true); document.addEventListener('click', onTap, true); }
    const s = document.createElement('script'); s.src = 'https://sdk.scdn.co/spotify-player.js'; document.head.appendChild(s);
  }
  // Before the first song on a phone, give the in-page player a moment to finish starting up.
  async function sdkSettle() { if (IS_PHONE && sdkWait && !deviceId && !sdkFailed) await Promise.race([sdkWait, new Promise((r) => setTimeout(r, 5000))]); }
  // A device can say yes and then play nothing (a Mac or phone whose Spotify app is closed or asleep). Check that sound really started.
  async function confirmStarted(devId, devName, retry) {
    if (!devId || devId === deviceId) return;
    for (const wait of [1500, 2500]) {
      await new Promise((r) => setTimeout(r, wait));
      try { const st = await api('/me/player'); if (st && st.is_playing && (!st.device || st.device.id === devId)) return; } catch (e) { return; }
    }
    if (comp) { syncing = true; try { comp.setState({ playing: false }); } finally { syncing = false; } }
    needDevice(retry, (devName || 'That device') + ' did not start playing. ' + (IS_PHONE && deviceId ? 'Pick Spectra (this phone) to play here.' : IS_PHONE ? 'Tap "Open Spotify app", then come back here.' : 'Open Spotify on it, or pick another device.'));
  }
  async function syncFrom(t, posMs, paused, fromName, ctxUri) {
    if (!comp) return;
    const st = comp.state, patch = { t: Math.floor((posMs || 0) / 1000), playing: !paused };
    if (t.uri !== (st.now && st.now.uri)) {
      const url = imgOf(t.album && t.album.images), c = await colorsOf(url, t.uri);
      patch.now = { track: t.name, artist: names(t.artists), art: artCss(url, c.accent), accent: c.accent, bg: c.bg, dur: Math.round((t.duration_ms || 210000) / 1000), from: fromName || (ctxUri && st.now && st.now.ctx === ctxUri && st.now.from) || (t.album && (!ctxUri || ctxUri === t.album.uri) && t.album.name) || (st.now && st.now.from) || '', uri: t.uri, ctx: ctxUri || (st.now && st.now.ctx) || (t.album && t.album.uri), albumUri: t.album && t.album.uri, artistUri: t.artists && t.artists[0] && t.artists[0].uri };
      lastUri = t.uri;
    }
    syncing = true; try { comp.setState(patch); } finally { syncing = false; }
  }
  async function poll() {
    if (!comp || (deviceId && target.id === deviceId)) return;
    try {
      const st = await api('/me/player');
      if (st && st.device) {
        if (st.device.id && st.device.id !== target.id) setTarget(st.device);
        const d = { id: st.device.id, name: st.device.name, type: st.device.type, volume: st.device.volume_percent, canVolume: st.device.supports_volume !== false, active: true };
        const list = devState && devState.list ? devState.list.map((x) => (x.id === d.id ? { ...x, ...d } : { ...x, active: false })) : [];
        if (!list.some((x) => x.id === d.id)) list.unshift(d);
        devState = { list };
      }
      if (st && comp) { const rep = { off: 0, context: 1, track: 2 }[st.repeat_state]; if (rep !== undefined && rep !== comp.state.repeat) { syncing = true; try { comp.setState({ repeat: rep }); } finally { syncing = false; } } }
      if (st && st.item) syncFrom(st.item, st.progress_ms, !st.is_playing, null, st.context && st.context.uri);
    } catch (e) {}
  }
  // The chosen device dropped off (the Spotify app went to sleep, or the id changed): find one that is listed now.
  async function pickDevice() {
    try { const list = await fetchDevices(); devState = { list }; const d = bestDevice(list); if (d) { setTarget(d); return true; } } catch (e) {}
    setTarget(null); return false;
  }
  async function playObj(o, retried) {
    if (!o || (!o.uri && !o.ctx)) return;
    const body = o.ctx && /:(album|playlist|collection|artist|show|audiobook)/.test(o.ctx) ? (o.uri && !/:artist:/.test(o.ctx) ? { context_uri: o.ctx, offset: { uri: o.uri } } : { context_uri: o.ctx }) : { uris: [o.uri] };
    await sdkSettle();
    try { await api('/me/player/play' + devQ('?'), { method: 'PUT', body: JSON.stringify(body) }); lastUri = o.uri; setTimeout(poll, 1200); confirmStarted(target.id, target.name, () => playObj(o)); }
    catch (e) {
      if (e.status === 404 || e.reason === 'NO_ACTIVE_DEVICE') { if (!retried && await pickDevice()) return playObj(o, true); needDevice(() => playObj(o)); }
      else if (e.status === 403) toast('Spotify needs a Premium account to control playback.');
      else if (o.ctx && o.uri && body.context_uri) { try { await api('/me/player/play' + devQ('?'), { method: 'PUT', body: JSON.stringify({ uris: [o.uri] }) }); } catch (e2) { toast('Could not play: ' + e2.message); } }
      else toast('Could not play: ' + e.message);
    }
  }
  const control = (path, method, again) => api('/me/player/' + path + devQ(path.includes('?') ? '&' : '?'), { method }).catch(async (e) => {
    if (e.status !== 404) return;
    if (!again && await pickDevice()) return control(path, method, true);
    if (comp && comp.state.now && path === 'play') { const o = comp.state.now; return needDevice(() => playObj(o)); }
    toast('No Spotify device is active right now.');
  });
  // Lock screen and headset controls (shown while this page is the one playing audio).
  function mediaSession(now) {
    if (!('mediaSession' in navigator) || !now) return;
    const m = /url\("([^"]+)"\)/.exec(now.art || '');
    try { navigator.mediaSession.metadata = new MediaMetadata({ title: now.track || '', artist: now.artist || '', album: now.from || '', artwork: m ? [{ src: m[1], sizes: '300x300', type: 'image/jpeg' }] : [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }] }); } catch (e) {}
  }
  function bindMediaKeys(c) {
    if (!('mediaSession' in navigator)) return;
    const on = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch (e) {} };
    on('play', () => c.setState({ playing: true })); on('pause', () => c.setState({ playing: false }));
    on('nexttrack', () => next()); on('previoustrack', () => prev());
    on('seekto', (d) => { if (d && d.seekTime != null) control('seek?position_ms=' + Math.round(d.seekTime * 1000), 'PUT'); });
  }
  function attach(c) {
    comp = c; bindMediaKeys(c);
    const orig = c.setState.bind(c);
    c.setState = (p) => {
      const prev = { now: c.state.now, playing: c.state.playing, drag: c.state.drag, shuffle: c.state.shuffle };
      orig(p);
      const s = c.state;
      if (s.now !== prev.now) mediaSession(s.now);
      if ('mediaSession' in navigator) try { navigator.mediaSession.playbackState = s.playing ? 'playing' : 'paused'; } catch (e) {}
      if (syncing) return;
      if (s.now !== prev.now && s.now && (s.now.uri || s.now.ctx)) playObj(s.now);
      else if (s.playing !== prev.playing && s.now === prev.now) control(s.playing ? 'play' : 'pause', 'PUT');
      if (prev.drag && !s.drag) control('seek?position_ms=' + Math.round(s.t * 1000), 'PUT');
      if (s.shuffle !== prev.shuffle) control('shuffle?state=' + !!s.shuffle, 'PUT');
    };
    syncing = true; try { orig({ playing: false, t: 0 }); } finally { syncing = false; }
    poll(); setInterval(poll, 5000);
  }

  // ---------- small UI bits ----------
  let toastTimer;
  function toast(msg) {
    let el = document.getElementById('sp-toast');
    if (!el) { el = document.createElement('div'); el.id = 'sp-toast'; document.body.appendChild(el); }
    el.textContent = msg; el.className = 'show'; clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = ''; }, 4200);
  }

  window.SpectraSpotify = {
    configured: () => !!CLIENT_ID,
    async init() {
      try { await handleRedirect(); } catch (e) { toast(e.message); }
      if (new URLSearchParams(location.search).has('logout') || location.hash === '#logout') logout();
      return !!(await token()) || (navigator.onLine === false && !!localStorage.getItem(KEY));
    },
    login, logout, loadData, search, tracks, attach, loadSDK, toast, needsUpgrade,
    api: { isPhone: IS_PHONE, wake, isLiked, inLibrary: isLiked, setLiked, setSaved, addToQueue, queue, devices, transfer, myPlaylists, addToPlaylist, newPlaylist, next, prev, repeat, volume, artistPage, pageFor, renamePlaylist, setCover, removeFromPlaylist, radio, playList, logout },
  };
})();
