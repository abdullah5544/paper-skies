# Paper Skies 🛩️

**Say the thing you can't tell anyone.** Your note folds into a paper plane and circles a live Earth for 7 days — read by strangers everywhere — then it's gone forever.

Live: https://abdullah5544.github.io/paper-skies/

## What's in v4

**The Earth is live.** The globe is lit by the real sun position right now (computed from the date and time), so wherever it's dark on screen, it's night there this minute. NASA Blue Marble day map, city lights that fade in across the night side, drifting cloud layer with soft shadows, terrain relief, sun glint on the oceans, sunset-tinted atmosphere at the day/night line, the real Milky Way behind it, and cinematic bloom. 4K maps load automatically on desktops.

**Planes with contrails.** Each note is a glowing plane tinted by its mood. Unread notes glow brighter, notes you've read dim, and your own planes are gold so you can find them.

**Reading loop.** Tap a plane (forgiving touch targets) or *Catch one*; *Next note →* keeps going, preferring notes you haven't read. Four supportive, text-free reactions (🤍 hug, 🫂 me too, 🌙 not alone, ✨ proud of you) so there's warmth without any way to exchange contact details. One-tap translation into your own language, share any note as a ready-made image card, deep links (`#n=<id>`).

**Reasons to come back.** First visit drops you straight into a stranger's note. Your planes show live reaction and view counts, and returning visits tell you how many people felt your note and how many new planes landed since you left.

**Safety.** Multilingual contact/selling/meetup filter (client and server), house rules before the first note, report = hidden for you immediately and for everyone after 3 reports, and gentle support with a link to free helplines when someone writes about wanting to die — the note is never blocked or shamed.

**Fast and offline-ready.** Three.js, fonts and textures are self-hosted (no third-party CDNs), cached by a service worker, and the last sky you saw shows when you're offline. Installable as an app on iPhone and Android.

## Structure

```
index.html            markup
css/app.css           styles
js/app.js             app: data, reading, writing, hooks
js/sky.js             3D engine: Earth shaders, planes, contrails, picking
js/guard.js           content guard + crisis detection
vendor/three/         three.js r170 + postprocessing (MIT)
assets/tex/           NASA-derived Earth maps (WebP)
assets/fonts/         Space Grotesk + Caveat (OFL)
apps-script/Code.gs   backend (Google Apps Script + Sheets)
privacy.html          privacy policy
sw.js                 offline cache
```

## Backend

The site works with any version of the backend. Updating to `apps-script/Code.gs` v4 adds separate counts for the four reactions, faster cached reads and safe concurrent writes:

1. Open the Apps Script project → replace the code with `apps-script/Code.gs` → Save.
2. **Deploy → Manage deployments → ✏️ → Version: New version → Deploy.** The `/exec` URL stays the same.

Until then, every reaction is counted as a hug.

## Credits

Earth imagery: NASA Visible Earth / Black Marble, via [three-globe](https://github.com/vasturiano/three-globe) (MIT). 3D: [three.js](https://threejs.org) (MIT). Fonts: Space Grotesk, Caveat (SIL OFL).
