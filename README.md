# The Trip: golf trip app

Live scoring, trip handicaps and team standings for the Myrtle Beach golf trip (April 1–3, 2027). It works like 18Birdies: everyone opens the same link on their phone, enters scores hole by hole, and the leaderboard updates for everybody right away.

## What's in it

- **Score**: one hole at a time, big +/– buttons, two players from each team in every foursome. Scores save hole by hole, so two groups can never overwrite each other. With no signal, scores wait on the phone and send themselves later.
- **Leaderboard**: team standings plus individual net/gross for each round and the whole trip. Tap anyone to see their scorecard.
- **Players**: starting handicaps and how they've moved on the trip.
- **Trip**: trip and team names, team format (best ball, match play or aggregate), and the real scorecards for all four courses (par, hole handicaps, tee ratings and slopes), all editable.

## Smart yardages (all free, no accounts)

- **Hole maps, water and bunkers** come from OpenStreetMap (tap *Find holes* on the Score tab's map). Carries show as reach–carry yards from where you stand.
- **Uphill/downhill, green slope maps and putt reads** come from the free 2023 USGS lidar survey of Horry County (public domain, 1 m grid, about 7 cm accurate). Each phone reads only the small pieces it needs and keeps them, so it works with no signal later. Putt reads are a rough physics estimate on that survey, not a laser-exact green book.
- **Wind** comes from Open-Meteo (free, no key), refreshed every 10 minutes.

## How trip handicaps work

Each player enters their own starting handicap. It counts as 20 rounds of history. After every finished round the app works out that round's score differential (the USGA formula, using the course rating and slope), swaps it in for the oldest round, and averages the last 20. No single round can move a handicap more than 1 stroke. Each round's course handicap is index × slope / 113 + (rating − par).

## Setup (one time)

1. **Database**: in Supabase, open SQL Editor → New query, paste all of [`supabase/setup.sql`](supabase/setup.sql) and press Run.
2. **Keys**: the Supabase Project URL and publishable key are in `src/config.js` (Vercel `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` override them). Blank them to run in demo mode.
3. **Website**: in Vercel, Add New → Project → import `golf-trip-app` → Deploy. Every update to the `main` branch republishes automatically.

## For developers

```
npm install
npm run dev                      # local app
npm test                         # golf math tests
node scripts/make-setup-sql.js   # rebuild setup.sql after editing src/lib/courses.js
```

## AI Caddie tab (free, works offline)

Tabs are now Leaderboard, Score, Caddie, Chat and Trip (Players lives inside Trip).
The Caddie tab holds the GPS yardages, carries, wind, plays-like numbers and the
green read, plus a caddie you can type or talk to (the phone's own speech
recognition). Its advice comes from a playbook in `src/lib/caddie.js` built from
strokes-gained research, GOLFTEC aiming data and the Rules of Golf, and adjusts
to each player's handicap, today's card and the trip. Players can set their own
club distances (saved on their phone). A live Claude mode can be added later
behind a server function.
