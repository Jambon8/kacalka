# Getting Kaçalka onto your Android phone

The app is static files with no backend, so hosting is free and there is nothing
to maintain. What you need is **HTTPS** — a service worker (offline + install to
home screen) only runs in a secure context, and `localhost` is the only exception.

## Why not just serve it over Wi-Fi from your laptop

You can, and it will load in the phone's browser. But over plain `http://192.168.x.x`
the browser refuses to register a service worker, which means **no home-screen
install and no offline** — so it stops working the moment the gym has no signal.
Fine for a quick look, not for actually training.

## Option A — Netlify or Vercel (simplest)

Both serve at the root of a domain, so no extra configuration is needed.

```sh
npm run build          # produces dist/
```

Then either drag `dist/` onto https://app.netlify.com/drop, or connect the repo and
set:

- **Build command:** `npm run build`
- **Publish directory:** `dist`

You get a `https://something.netlify.app` URL immediately.

## Option B — GitHub Pages

Pages serves a project site from `https://<user>.github.io/<repo>/`, **not** the root,
so the build needs to know its subpath. Everything — asset URLs, the service worker
and its precache list — is derived from it:

```sh
VITE_BASE=/GymApp/ npm run build
```

Publish `dist/` to the `gh-pages` branch (or point Pages at it via an action). If you
use a custom domain or a `<user>.github.io` repo, the app is at the root and you can
drop `VITE_BASE` entirely.

Getting this wrong is loud, not subtle: the page loads blank because `/assets/…`
404s. Check `dist/index.html` — the `src=` paths must start with your subpath.

## Installing it on the phone

1. Open the HTTPS URL in **Chrome on Android**.
2. Menu (⋮) → **Add to Home screen** / **Install app**. Chrome may offer it by itself.
3. Launch it from the home-screen icon. It opens standalone, without browser chrome,
   and works with no connection.

**Install it rather than using a tab.** Installed apps are far more likely to be
granted persistent storage, which is what stops the browser clearing your workouts
to free up space. Check under **More → Storage**: it should say your data is
persistent. If it doesn't, tap "Ask again for persistent storage".

## Moving your existing data to the phone

Your data lives in whichever browser you logged it in, and nothing syncs it.

1. On the old browser: **More → Export JSON**.
2. Move the file to your phone (email, Drive, USB — anything).
3. On the phone: **More → Import JSON**, pick the file, confirm.

Import **replaces everything** in the app on that device, so do it before you log
anything on the phone. Malformed or foreign files are rejected before a single row
is written, so a wrong pick can't destroy what's there.

## Backups, since there's exactly one copy

With no server, an un-exported session exists in one place. The app tracks this:

- **More → Backup** shows how many sessions you've logged since your last export.
- Past 8 unexported sessions, the Log screen shows a banner until you export.

Export lands in your phone's Downloads folder. If you keep those in Drive or
Nextcloud, that's your off-device copy — the app never sends anything anywhere.
