# The Trip: golf trip app

Live scoring, trip handicaps and team standings for the Myrtle Beach golf trip (April 1–3, 2027). It works like 18Birdies: everyone opens the same link on their phone, enters scores hole by hole, and the leaderboard updates for everybody right away.

## What's in it

- **Score**: one hole at a time, big +/– buttons, two players from each team in every foursome. Scores save hole by hole, so two groups can never overwrite each other. With no signal, scores wait on the phone and send themselves later.
- **Leaderboard**: team standings plus individual net/gross for each round and the whole trip. Tap anyone to see their scorecard.
- **Players**: starting handicaps and how they've moved on the trip.
- **Trip**: trip and team names, team format (best ball, match play or aggregate), and the real scorecards for all four courses (par, hole handicaps, tee ratings and slopes), all editable.

## How trip handicaps work

Each player enters their own starting handicap. It counts as 20 rounds of history. After every finished round the app works out that round's score differential (the USGA formula, using the course rating and slope), swaps it in for the oldest round, and averages the last 20. No single round can move a handicap more than 1 stroke. Each round's course handicap is index × slope / 113 + (rating − par).

## Setup (one time)

1. **Database**: in Supabase, open SQL Editor → New query, paste all of [`supabase/setup.sql`](supabase/setup.sql) and press Run.
2. **Keys**: the Supabase Project URL and publishable key are in `src/config.js` (Vercel `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` override them). Blank them to run in demo mode.
3. **Website**: in Vercel, Add New → Project → import `golf-trip-app` → Deploy. Every update to the `main` branch republishes automatically.
4. **GolfKit (optional)**: for automatic hole maps, water/bunker carries, plays-like yardages and putt reads, make an API key at golfkit.dev and add it in Vercel → Settings → Environment Variables as `GOLFKIT_API_KEY`, then redeploy. The key stays on the server (`api/golfkit.js`); without it, or if the prepaid credit runs out, the app uses its free maps. Protecting the credit: on-course lookups only work on trip days (`GOLFKIT_DAYS`, default 2027-04-01 to 04-03, Eastern); set `GOLFKIT_TEST_CODE` and open the site once with `?gktest=<code>` to test on one phone before then. When the balance gets low, putt reads pause first (`GOLFKIT_PUTT_RESERVE`, default $4), then carries and plays-like (`GOLFKIT_EXTRAS_RESERVE`, default $1.50). Linking a course also saves free backup pins. GolfKit's rules: their answers are kept on the phone for at most 24 hours and never saved to the database (only course ids and hole numbers are).

## For developers

```
npm install
npm run dev                      # local app
npm test                         # golf math tests
node scripts/make-setup-sql.js   # rebuild setup.sql after editing src/lib/courses.js
```
