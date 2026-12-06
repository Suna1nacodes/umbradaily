# Umbra Daily

A daily shadow puzzle for Reddit, built with Devvit Web.

Every day a new gate opens with one relic, a lamp and a wall. Turn the relic until its shadow fills
the outline on the wall. Everyone gets the same gate, so the fastest clear wins the day.

## How to play

1. Open today's post and tap **Play gate N**.
2. Drag to turn the relic. On hard days, twist two fingers or scroll to spin it as well.
3. Watch the map in the corner: white is where your shadow already covers the goal.
4. Hold the fit for a moment. The shadow locks in and the gate clears.

Your clock starts at your first move. Each hint shows which way to turn and adds 15 seconds.

## What's in it

- **A new gate every day at 00:00 UTC**, posted automatically. Gates are generated from the date, so
  every player gets the same puzzle and old posts stay playable as practice.
- **Difficulty through the week**: easy on Monday and Tuesday, medium on Wednesday and Thursday,
  hard from Friday to Sunday, when the relic can also spin.
- **Ranks S to E** from your time, plus XP, levels and three daily quests (clear quickly, earn an S,
  use no hints).
- **Streaks** for clearing gates on consecutive days.
- **Daily and streak leaderboards**, with your own place shown even when you're outside the top 10.
- **Shadow army**: every gate you clear adds its silhouette to your collection.
- **Community features**: comment your result as yourself, share a challenge link that tells friends
  the time to beat, user flair with your level and rank, and opt-in reminders when a new gate opens.
- **A feed card that shows today's goal**, plus how many people cleared it and their average time.
- **Fair scoring**: the server casts the shadow itself from your final position before it accepts a
  clear, and times you with its own clock from your first move.
- **Accessible**: full keyboard play (arrow keys, Shift to go slowly, Q and E to spin), step buttons
  as an alternative to dragging, screen reader announcements and reduced-motion support.

## How it works

The shadow is an orthographic projection: the lamp light runs straight at the wall. Every part of a
relic is convex, so each part's shadow is the convex hull of its projected corners (a circle for a
sphere). The game fills those shapes into a 128 × 128 mask and scores the match as intersection over
union with the goal. The same code in `src/shared/gate.ts` runs in the browser, on the server and in
the tests, so a clear scores identically everywhere.

| Folder | What lives there |
| --- | --- |
| `src/shared` | Gate generation, shadow maths, ranks, XP and streak rules, API types |
| `src/server` | Hono routes: start, hint, clear, leaderboards, comments, reminders, daily post |
| `src/client` | `splash.*` is the feed card, `game.*` is the expanded game (Three.js) |
| `tools/demo` | A local demo that runs the real server routes against an in-memory Redis |

## Commands

```bash
npm install
npm run dev          # playtest on Reddit (devvit playtest)
npm run demo         # build, then open http://localhost:5174 for a local demo
npm run video        # build, then record the demo video to video/umbra-daily-demo.mp4
npm run test:unit    # gate generation and scoring tests
npm run test:types   # type check
npm run lint
npm run deploy       # type check, lint and upload
```

The local demo needs Node 24. Its page lets you open the post as a new player, as a veteran with a
streak and a full shadow army, logged out, or on an older gate, and it lists what the app would have
sent to Reddit (comments, flair, reminders).

`npm run video` records a trailer under one minute (the hackathon's limit): it plays one gate start
to finish in headless Chrome and encodes a 1920×1080 MP4 with kinetic captions, Kokoro narration, a
synthesised score and the game's own sounds. It needs Chrome (or Edge) and ffmpeg; set `CHROME` or
`FFMPEG` if they are not in the usual places. The narration needs Kokoro, which is left out of the
project's dependencies so installs stay light; add it once with `npm install --no-save kokoro-js`.
The first run then downloads the voice model (about 330 MB) from Hugging Face.

The narration script is `SCRIPT` in `tools/demo/record-video.mjs`. `KOKORO_VOICE` picks another
Kokoro voice (default `af_heart`); `VOICE=none` leaves music only. To use a recorded voice instead,
put a clip per line in `tools/demo/voice`, named after the line (`goal.mp3`, `spill.wav` and so on).
Scenes wait for each line to finish, so any length fits.

## Demo

- Subreddit: [r/umbradaily_dev](https://www.reddit.com/r/umbradaily_dev/)
- Demo post: [Play the demo on Reddit](https://www.reddit.com/r/umbradaily_dev/?playtest=umbradaily)

## Hackathon

Built for Reddit's Game of the Day Hackathon 2026.
