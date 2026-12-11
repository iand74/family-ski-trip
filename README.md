# Family ski trip

A phone app for our family ski holiday: trip countdown, packing list, travel games (ski quiz, would you rather, word scramble, slope bingo), a live family points battle, and on-mountain safety essentials.

Open it on each phone and use **Share → Add to Home Screen** so it works like an app.

## Turning on the live scoreboard (one-off, about 5 minutes)

1. Go to https://console.firebase.google.com, sign in with a Google account and **Create a project** (Analytics not needed).
2. **Build → Realtime Database → Create database.** Pick a Europe location and start in **locked mode**.
3. In the database's **Rules** tab, paste the contents of `database.rules.json` from this repo and **Publish**.
4. **Project settings (cog) → Your apps → Web (`</>`)**, register an app (no hosting needed) and copy the `firebaseConfig` object.
5. Paste that object into `config.js` in place of `null` (make sure it includes `databaseURL`), and commit.

Until that's done the app still works, but scores save only on each phone.

## Strava ski stats (optional)

`strava-worker.js` is a small Cloudflare Worker that keeps everyone's Strava sign-in off the public site and gives the app daily totals only (downhill distance, top speed, vertical, runs). Set `window.SKI_STRAVA_URL` in `config.js` to the Worker's address to show the Ski stats card on the Battle tab.
