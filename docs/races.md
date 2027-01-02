# Races: regattas and head races (#1143, RV-24)

The **Race** screen creates a race on the route you have picked, shares its
link, and takes everyone to the water when the host starts it.

The maintainer's decisions (12-12):

- **Course:** any route the host picks (2,000 m by default).
- **Entrants:** signed-in rowers only. Entries and results are stored on the
  server against the account.
- **Handicaps:** World Rowing masters handicaps (see below), switched on per race.
- **Masters category:** picked by each rower when joining, stored with the entry.

## Formats

- **Regatta** (FR1): up to six lanes, drawn reproducibly from the race id. Lanes
  are 8 m apart on open water and squeezed to fit a narrow river (never
  closer than 3.5 m), so the outer boats stay off the banks.
- **Head race** (FR3): crews start 10 s apart in the drawn order. Results go by
  elapsed time from each crew's own start.

## The lobby (#1402, RR-05)

A join pokes the race's room (`POST /entries` on the Durable Object), which
re-reads the entries and broadcasts a snapshot, so the host's list updates at
once. The lobby lists crews from the live room when connected, with
"connected" / "not connected" per crew and the count against the cap ("4 of 6
lanes"), and follows the live state (open, racing, finished, abandoned).

## Open races and scheduled starts (#1430, RR-15a)

- A race is **link-only** unless the host ticks "List it in the open races". The Race screen lists open public races (route, distance, format, crews of the cap, start time) with a **Join** button; `GET /api/races?state=open` serves the list, soonest scheduled start first, then the newest. It never carries "Go". An unscheduled race drops off the list after a day, a scheduled one an hour after its time, and any race once it is no longer open.
- The host may give a **start time** (in the future, at most 30 days ahead). The lobby counts down to it on the room's clock. At that time the room itself calls "Go to the start" for the crews that are ready, under the RR-14 rules: the crews that are not ready are DNS and take no lane. With fewer than **two** ready crews the race stays open, the schedule is dropped (`schedule-missed` event, `races.scheduled_at_ms` cleared) and the host is told to start it by hand. The host can still start earlier by hand, which drops the schedule.
- The room's alarm is set when the race is made (the Worker pokes the room), so the start needs nobody connected beforehand; the room re-reads the entries from D1 before it starts. Migration `0016_race_public_schedule.sql` adds `races.public` and `races.scheduled_at_ms`.

## The start (FR1, #1411 RR-14)

**Ready first.** An entrant presses **Go to the start** in the lobby and goes
to the water. Once the race connection is open, the monitor is connected and
the engine has loaded the start area (or given up after 20 s and streams the
rest), the app tells the room `ready`. The lobby and the row screen show a
ready mark per crew. The host's **Start the race** (in the lobby or on the
water) needs two ready crews, or one when only one is entered, and names
the crews that are not ready. Crews not ready when the host starts are **DNS**
and take no lane. (A room that has heard no `ready` from anyone, an app from
before RR-14, starts every crew as before.)

**The sequence**, on the server's clock: 10 s **"Go to the start"** (a
countdown), then **"Attention"** with a red light, then **"Go"** with a green
light after an interval the server draws from 2.0 to 4.0 s. The calls are
spoken as well. Clients are told "Attention" at the start but "Go" only as it
is set: the snapshot (and the races API) carry `goAtMs: null` until then, and
the room's alarm wakes at "Go" to tell everyone in one message. Each app probes
the server clock over the race connection (the NTP rule: the probe with the
shortest round trip wins), so the calls land within half that round trip of
server time.

**False starts.** Moving more than 1 m between "Attention" and "Go" is a false
start. So is a first reading after "Go" that shows more metres than a standing
start allows: ½ × 4 m/s² × t² + 1 m (3 m at 1 s), which catches a crew that
went between two readings. Either way the start is called again for everyone
("Attention" 2 s later, "Go" the same interval after it, every crew's metres
counted afresh) and the crew gets a warning. A second false start **excludes**
the crew. Head races have no recall.

**Recall and host hand-over.** Until "Go" the host can **call the crews back**:
the start is cancelled with no penalty and the race is open again. If the
host's connection has been closed for 30 s before the start, the earliest
entrant still connected becomes host (stored in D1).

**Stake-boats.** In a regatta every lane has a stake-boat
(`a05-stakeboat-platform`) behind its start, at the stern of the boat held
there.

## During the race (FR2, FR5)

Every monitor reading goes to the race's `RaceRoom` Durable Object, which
time-stamps it on server time. Race metres count from each crew's own "Go".

Pace checks (#1401, RR-04):

- **Peak:** a reading faster than 9.0 m/s (a 0:55.6 split), by its pace or by
  the metres it covers, is dropped, as is one that goes backwards. The PM5
  pace is per stroke, so starts and finishing bursts run well under a race
  average; 9.0 m/s is above any recorded erg sprint.
- **Sustained:** the crew's average over the last 30 s (with at least 10 s of
  history) is held to the world best pace for the nearest standard distance
  (100, 500, 1,000, 2,000, 5,000, 6,000, 10,000 m) plus 5 %. A crew that
  fails it keeps racing, its readings still count, but it is flagged
  `underReview` and its result is shown "unverified" (`race_entries.under_review`,
  migration 0011). The record figures and their sources are in `race.ts`. The live order
shows positions with gaps in seconds and metres. A finish time is interpolated
between the two readings either side of the line and shown to 0.1 s.

## When a crew stops, drops out or never shows (#1398, RR-01)

- A crew with no accepted reading 30 s after its own "Go" is **DNS**.
- A started crew whose boat has not moved for 60 s is **DNF** (a monitor that
  keeps talking while the rower sits still does not reset the clock).
- The race closes at `max(10 min, 3 × distance / 2.5 m/s)` after the last
  crew's "Go"; anyone still out is DNF.
- The `RaceRoom` keeps a Durable Object alarm set for the next of these
  deadlines, so a race closes with no socket open. D1 stores each entry's
  `status` (`finished`, `dns`, `dnf`, `excluded`; migration 0010).
- The race is finished when every crew is finished, excluded, DNS or DNF. The
  live order lists DNF then DNS crews after the racing crews, before excluded
  ones, without positions.
- The host can call an open or running race off (**Call the race off** in the
  lobby, message `{kind:'abandon'}`), which writes `abandoned`.

## Dropped connections (#1399, RR-02)

The race connection reconnects after any unexpected close, backing off 0.5 s,
1 s, 2 s, 4 s and then every 5 s until the rower leaves. On each new socket it
probes the clock again and sends the latest monitor reading at once; the
server's distance check scales with the time since the last accepted reading,
so the gap is accepted. The HUD shows "Reconnecting…" meanwhile. The room
refuses a socket by accepting it and closing with a 44xx code (4401 signed
out, 4403 not entered, 4404 unknown race); the client stops retrying and
says why.

## Opponents on the water (#1400, RR-03)

A race opponent stays fully drawn while the room lists it: its freshness is the
time of the last room state, not of its last change in metres. Its speed decays
to 0 once its metres have not changed for 1.5 s, and dead reckoning adds at
most 1.5 s past its last sample, so a crew that stops is not drawn gliding on.
A crew held at the start sits at 0 m until its own "Go". The room reports
`connected` per crew (its open sockets) and re-broadcasts on every open and
close; a disconnected crew is drawn at half alpha, in place.

## Head-race order (#1405, RR-08)

In a head race each crew's metres count from its own start, 10 s apart, so metres do not say who is ahead. The room records each crew's own-time seconds at every 250 m mark (`markCrossings`, interpolated between readings). Crews that are off are ordered by their time at the furthest mark they have all passed; before the first common mark, by average speed since their own start; crews still waiting for their start come last. The HUD shows head-race gaps as "+12.0 s on time at 750 m". Regattas still order by metres. Gaps never count metres rowed past the line.

## Lanes on the real water (#1404, RR-07)

- Every boat rows in its own drawn lane, yours included: the lane plan is centred on the course line and is the same on every client (`laneOffsets`, `RaceStore.laneOffsetM`, `RideFrame.laneOffsetM`; the chase camera follows the boat into its lane). Head races and solo rides stay on the line.
- The lanes are fitted to the water over the race's own stretch of the route (`courseWaterWidthM` over `routeWaterEdgesMetres`, in `src/lib/ui/raceWater.ts`): the 10th percentile of each bank's distance from the course line, the nearer bank counted on both sides. A long narrow reach counts; a single bridge arch does not empty the course (the same rule as the solo fleet, #728).
- No boat is placed closer than 3 m to the bank (`LANE_BANK_MARGIN_M`). `lanesThatFit(width)` is how many lanes fit at 3.5 m spacing; the lobby tells the host ("This river takes 3 lanes over 2,000 m") and the race is created with `maxCrews` (`races.max_crews`, migration 0012), which the join refuses past.

## How opponents row (#1407, RR-10)

Each monitor reading also carries the rower's stroke: rate, where they are in
the stroke, and drive ratio. The room checks the numbers (0 to 60 spm, a phase
in [0, 1), a drive ratio between 0 and 1) and drops a bad stroke but keeps the
reading. Every crew's last stroke goes out in each snapshot, so a crew rating
34 is drawn at 34. Until a crew has sent a stroke, its rate comes from its speed
(`cadenceForPace`). Joining a race stores the rower's kit, crew and boat with
the entry (D1 migration `0013_race_entry_appearance.sql`); a socket receives
them in its first snapshot and again when the entries change. A race opponent
keeps a rower at every distance (no empty hulls past 60 m). The scull has no
far-LOD rig, so it is the full rig throughout. A crew that has finished sits
easy: oars rest midway and the stroke cycle stops.

## Smooth boats between updates (#1408, RR-11)

The room keeps each crew's speed as an average over about 3 s of accepted
samples (`averageSpeed` in `race.ts`) and sends it, with the server time of
the crew's last sample, in every snapshot. The client puts that time on its
own clock with the offset the race connection measured, so two clients draw
the same gap. The engine (`remoteTrack.ts`, for race crews and live rowers
alike) draws each boat 300 ms in the past, between the two samples either side
of that moment, and extrapolates past the newest one for at most 1.5 s. It
corrects drift gently (a large error over 500 ms, a small one at no more than
0.15 m/s). A boat never moves backwards and never jumps more than 0.3 m in a frame.

## Race colours (#1409, RR-12)

Each crew's hull is painted in its race colour: by lane in a regatta (six
colour-blind-safe colours), by start order in a head race (twenty). My own hull
takes my colour too, and a crew that sent its own blades keeps them. The
standings, the lobby (once lanes are drawn), the results table and the name chip
over each boat show the same colour. See [art-direction.md](art-direction.md#race-colours-1409).

## The course on the water (#1410, RR-13)

A race must fit its route: the lobby shows the route's length, refuses a longer
distance and offers the route's length instead, and the Worker refuses
`distance-exceeds-route` (it stores the route length, migration
`0014_race_route_length.sql`). While racing, the engine marks the race's own
course in place of the route's start and finish (`raceCourseFurniture`): the
start at 0 m, the finish line, gantry, towers and flagpoles at the race
distance (the water's finish band too), a distance board every 500 m (every
250 m for 1,000 m or less) and, in a regatta, kit buoys between neighbouring
lanes every 12.5 m: red over the first and last 250 m, white between (at most
200 a line, so a long course spaces them out). A head race has no lane buoys.
The course is read when the scene is built.

Over the line the banner shows the room's place, time and gap ("2nd, 7:41.3,
+4.2 s") and the finish horn sounds once. The boat eases to a stop 50 m past the line.
The saved row is named "Race: <route> <distance> m, <place> of <n>" and the race
is a lap of its own in the FIT file (the paddle before it, the race, the row after it).

## After the finish (#1403, RR-06)

- The lobby sends a crew to the water only while the race is on and that crew has not finished, been excluded or been judged DNS / DNF. Opening the link of a finished race shows its result instead.
- `/race?id=` for a finished or abandoned race shows the results table (`RaceResults.svelte`, rows from `raceResultRows` in `src/lib/ui/raceResults.ts`): place, crew, lane or start position, boat class and masters category, raw time, adjusted time when handicaps are on, gap to the winner, and status (finished, DNF, DNS, excluded). While the race is on, a host who did not enter, or a crew that is done, sees the same table as the live order.
- The HUD shows a **Results** button once your crew is done.
- The store leaves the room when you end the workout, when you open another race, or 60 s after `race-finished` (`RACE_LINGER_MS`). On the row page readings go to the room only from the start to your own finish (`RaceStore.inRace`), so the next solo row gets its 3-2-1 start and sends nothing to the old room.
- **Row it again** creates a race with the same format, course, distance and handicap setting, enters you as you were, and announces its id in the old room (`{ kind: 'announce', raceId }` → `next-race` event and `nextRaceId` in the snapshot). The other crews see **Join the next race**. Only the host or an entrant can announce, only once the race is over, and only a race id shaped like the API's UUIDs.

## Handicaps (FR4)

Source: *World Rowing Masters Handicaps Calculator* (Handicaps_final.pdf, 11 May
2026), the methodology behind World Rowing's online calculator. Allowances are
the paper's printed 1x tables (men and women, categories A–M, against
category A of the same class) over 1000 m. The paper gives 1000 m only, so for
other distances we scale the allowance by distance (×2 at 2,000 m). This is our
own convention, and the result says so. Adjusted time = raw time − allowance
(not clamped at zero). A crew with no class or category races off scratch, so
the finished order never mixes adjusted and raw times.

#1413 (RR-16):

- **Open (under 27)** is a category with allowance 0 in each class. It is
  stored as no category on the entry and shown as "Open".
- **Live order on adjusted time.** With handicaps on, the crews still racing
  are ordered by their deficit in seconds (metres behind the furthest boat at
  that boat's average speed) less the allowance earned so far, pro rata by
  distance rowed. The HUD says "adjusted" and shows the raw gap on the water in
  small type. Head races take the earned allowance off each mark time.
- **Pursuit start** (optional, handicapped regattas): the largest allowance
  starts first and the others follow by the difference, so the first boat
  across the line wins. The live order is then raw metres.
- **Men against women.** Each allowance is against category A of the rower's
  own class. A handicapped race that mixes M1x and W1x says plainly in the
  lobby that no allowance is applied between the classes (maintainer 12-14).
- **Category suggested** from the birth year on the rower's rankings profile,
  where they have one: masters age is the age reached this calendar year.
- **Results** show each crew's allowance in seconds.

## Playing a race offline (#1414, RR-17)

The 🐛 Debug panel's **Multiplayer Simulator** has a **Simulate a race** form:
format, distance, crews (1 to 20, you included; a regatta takes six), the bots'
pace, rate and variability, and scripted events (bot 1 false-starts, bot 2
stops at N m, bot 3 disconnects for N s a third of the way down, a sprint over
the last 250 m). It needs no Worker, D1, Durable Object or sign-in.

`src/lib/adapters/localRaceRoom.ts` implements the races API and the race room
in the browser. Both it and the `RaceRoom` Durable Object run the same pure
state machine, `src/lib/domain/raceSession.ts`, through `roomStep`, so the
rules under test are the server's. Bots send readings at 1 Hz with up to
150 ms of jitter through the same `applyReading` path. The contract test
`src/__tests__/contracts/raceRoom.contract.test.ts` checks that both produce the same
snapshots for the same scripted readings. The simulator is behind
`DEBUG_TOOLS`; `scripts/check-prod-bundle.mjs` fails a production build that
still carries it. `playwright/tests/race-simulator.spec.ts` plays a six-crew
500 m regatta through it.

## Code

- `src/lib/domain/race.ts`: lanes, clock offset, start phases, false starts,
  interpolated finish, standings, pace check.
- `src/lib/domain/mastersHandicap.ts`: categories, allowances, adjusted time.
- `src/lib/domain/raceSession.ts`: the live state machine and the room's rules
  (`roomStep`), shared by the Worker and the local simulator.
- virtualrow-api `src/race/`: races API (`races.ts`) and the `RaceRoom` Durable
  Object. D1 migration
  `db/migrations/0008_races.sql` (both in
  [maximum-trainer/virtualrow-api](https://github.com/maximum-trainer/virtualrow-api)). The Worker needs the `RACE_ROOM` binding and
  DO migration `v2` (in `wrangler.toml`).
- `src/lib/adapters/raceApiClient.ts`, `raceRoomClient.ts`;
  `src/lib/ui/raceStore.svelte.ts`, `RaceLobby.svelte`, `RaceHud.svelte`;
  opponents reach the engine as remote rowers with a `laneOffsetM`.

## Limits

- A joiner needs the route in their own list (every bundled course is). If they
  don't have it, the lobby asks them to add it on the Routes screen.
- Results stay in D1. My races (`/race/mine`, `GET /api/races/mine`, #1432) lists the rower's races that are over, newest first, 50 a page: place (on the adjusted time when handicaps are on), raw and adjusted time, status, and a link to each results table.

## Regatta events: heats and finals (#1431, RR-15b)

An event takes up to 24 single sculls on one route (`/race/event`). Rowers
enter with an optional 2,000 m time; the host closes entries and draws.

- Six crews or fewer race a straight final.
- 7–18 crews: heats of at most six (`ceil(n / 6)`), first three of each
  heat to the final (first two with three heats).
- 19–24 crews: four heats, first three of each to two semi-finals, first
  three of each semi to the final.
- Seeding: crews with a 2k time are dealt across the heats fastest first,
  snake order; the rest are shuffled by the event id. Lanes go 3, 4, 2, 5,
  1, 6 by seed.
- Each heat is an ordinary race (`races.event_id`, `round`, `round_index`)
  with its lanes preset; only its drawn crews may join (403 `event-race`).
- The host advances once every race of the round has finished or been
  called off: places come first, times break ties across races.

Rules: `src/lib/domain/regatta.ts`. API: virtualrow-api `src/race/events.ts`
(`POST /api/events`, `GET /api/events/:id`, `POST …/entries`, `…/draw`,
`…/advance`). Migration `0017_regatta_events.sql`.

## Time trials (#1433, RR-15d)

A third format, against the clock alone: no other boat is drawn on anyone's
water, no lanes, no start order, and the fastest time from each crew's own
start wins (handicaps applied when on). One ready crew is enough to start.

- **All at once** (no closing time): every ready crew starts on the same
  "Go"; not-ready crews are DNS, as in a regatta. No false-start check.
- **One at a time** (`closesAtMs`): the host's start sends the ready crews
  off; every other crew starts when it reports ready, with its own "Go to
  the start", "Attention" and "Go" (`ownGoAtMs`, told to clients as
  `startOffsetMs` after the trial's "Go"). Crews may still enter after the
  start; the room adds them (`addLateCrews`). A crew that has not started
  by the closing time is DNS; the race closes once every started crew is
  done, at the latest the closing time plus the time limit.
- Stored as a `head` row with `trial = 1` (migration 0018; the `kind`
  column's CHECK predates trials); the API and the room read it as `trial`.

## Verify a regatta on the laptop

`npm run race:local` runs the real Worker on the laptop: `wrangler dev --local`
for a virtualrow-api checkout, with local D1 and Durable Objects, after applying
the D1 migrations to the local SQLite file (it runs `npm ci` there first when
its dependencies are missing, #1461). Since #1764 Phase 2 the Worker lives in
its own repository: clone
[maximum-trainer/virtualrow-api](https://github.com/maximum-trainer/virtualrow-api)
next to this one (`../virtualrow-api`), or set `VIRTUALROW_API_DIR` to a clone. It then builds the app against that Worker
and serves it at `http://localhost:5173/virtualrow/app/`. It never touches the
dev or production Worker or database.

```bash
npm run race:local -- --spec      # Worker + app, then the regatta spec, then stop
npm run race:local                # Worker + app only; Ctrl+C stops both
npm run race:local -- --bots 5 --race <id>   # five opponents into a race on a running Worker
npm run race:local -- --spec --no-build      # reuse the last dist/
```

`--spec` runs `playwright/tests/visual/rr-regatta-routes.spec.ts` on two
rownative courses: Lake Quinsigamond (1) and Hamburg Alster (124). For each, it
signs in, imports the course in Routes and creates a 500 m regatta in the Race
lobby. Five opponents from `scripts/race-bots.mjs` join, connect and report
ready. The host then goes to the start, rows the demo, starts the race from the
on-water panel and rows to the finish. Screenshots, with a JSON of the call, the
start light and the race board for each, go to `tmp/rr-shots/<time>/`. That
folder is ignored by git; `RR_OUT` overrides it. They don't go under
`test-results/`, which Playwright empties at the start of every run.

On a hardware GPU, set `PW_LOCAL_CHROME` to Chrome's path. The spec is skipped
unless `RACE_LOCAL_WORKER=1`, which only the runner sets, so CI never runs it.

**Offline six-boat race (#1414, RR-17).** With no Worker at all,
`playwright/tests/visual/rr17-six-boat-race.spec.ts` starts a six-crew 500 m
regatta from the 🐛 panel's "Simulate a race" and rows it to the results. It
checks the start call, that the five opponents in `__ROWER3D_REMOTE_FLEET` sit
inside the water in five distinct lanes and colours (none in ours), that the
standings move, the finish banner and the six-row results table. It needs a
hardware GPU and skips without one:

```bash
PW_LOCAL_CHROME=<path to chrome.exe> VISUAL_HEADFUL=1 npx playwright test --config=playwright/playwright.config.visual.ts rr17-six-boat-race
```

**Test sign-ins.** The opponents and the spec's host sign in with
`local-test.<id>.<name>` bearers in place of an intervals.icu token
(`localTestAthlete` in virtualrow-api `src/auth.ts`). The Worker accepts them only
when both of these hold:
- `LOCAL_TEST_AUTH=1`, which only the runner passes, through `wrangler dev --var`.
  No `wrangler.toml` environment sets it.
- The request is addressed to `localhost` or `127.0.0.1`.

Otherwise the token goes to the real lookup and is refused
(virtualrow-api `test/localTestAuth.test.ts`).

## Free rows with others, offline (#1424, RR-26)

Free-row presence (rowers on the same route, not a race) has the same split as races: the room's rules are a pure step, `src/lib/domain/presenceRoom.ts`, which the Worker's `RouteRoom` Durable Object and the browser's local room (`src/lib/adapters/localRouteRoom.ts`) both run. `src/__tests__/contracts/routeRoom.contract.test.ts` plays one script through both and compares every frame and close.

The local room is a WebSocket stand-in for the real `WsPresenceService`, so the publisher, port, socket and roster all run as they do against the Worker. Tabs of one browser share it over a `BroadcastChannel`.

- **Switch it on:** 🐛 Debug panel → **Multiplayer Simulator** → **Local room** (the page reloads; it wins over the Worker URL while on). A spec sets `window.__TEST_LOCAL_PRESENCE = true` instead. Neither exists in a production bundle (`scripts/check-prod-bundle.mjs`).
- **Row with yourself:** open the same route in two tabs with "Show me to other rowers on my route" on, and row in both.
- **Bots:** start a row, then **Add bots**. Each bot is a socket of the room that publishes its script every 500 ms: start round your position, speed, rate, direction, and scripted events (Bot 1 stops at a mark, Bot 2 goes silent at 10 s, Bot 3 leaves, turn at the end).
- **Laptop check:** `playwright/tests/presence-two-rowers.spec.ts` rows two tabs and checks each draws the other within 3 m, and that a closed tab's boat goes within 2 s. It skips without a hardware WebGPU adapter.

The engine's canned roster (`__TEST_REMOTE_ROWERS`) is for the marketing shots only.

### Free-row connection states (#1422, RR-24)

The row HUD shows a small mark while "Show me to other rowers on my route" is on: **Live** (with how many are on the route), **Connecting...**, **Reconnecting...**, **Route full (20 rowing)** (tried again every 60 s), **Rowing on another device** (a newer tab or device took over, #1417), or **Sign in to row with others**. Nothing shows with the setting off.

The room's close codes: 4002 idle 30 s, 4003 replaced by the rower's newer socket, 4004 five bad frames in 10 s (a single bad frame is ignored), 4005 route full, 1008 auth. The client reconnects after 4002 and 4004, waits 60 s after 4005, and stops after 4003 and 1008. It clamps what it publishes to the wire bounds, so its own data cannot get it closed, and each publish carries the rower's state (`waiting`, `rowing`, `paused`, `finished`); a rower held at the start is not drawn.

### Where a free rower is drawn (#1418, RR-20)

Each publish carries `routeM`, the boat's position along the route's own direction (0 to the route length), and `dir`, 1 moving toward the route's end and -1 toward its start. `distanceM` stays the metres rowed. A reverse start, the return leg of an out-and-back and a lap row all differ from it. A publish without them (an older client) reads as `routeM = distanceM`, `dir = 1`.

Peers draw the boat at `routeM`, reckoned along `dir` and held on the route: a boat turning in a basin waits at the route's end until its `dir` flips. A boat coming down the route is placed as a reverse row, so its hull is turned round and its lane mirrored: boats meeting head-on pass on opposite sides of the centreline. Gaps, the boat order and the 60 m rig distance use route position for both boats. The bots' **Down the route** direction publishes `dir: -1`, and `presence-two-rowers.spec.ts` checks such a bot is drawn coming toward the rower.

### How free rowers are drawn (#1421, RR-23)

Live rowers follow the race-opponent rules. Every boat keeps its rower at every distance, as RR-10 FR5 does for race crews: there is no lower-detail rig. A rower whose updates stop is reckoned on for 1.5 s at most, then held while its speed falls to 0 over the next 1.5 s. A rower slower than 0.3 m/s sits easy, blades flat and still. A moving rower who sent no rate, or one under 14 spm, rows at the rate its speed implies (`cadenceForPace`). A rower who sent no hull colour gets one of RR-12's twenty race colours, chosen at least 20 ΔE76 from the local hull and from every other boat in view (`remoteHullTints.ts`). A hull the rower sent, or a race colour, always wins.

### Names and gaps on the chips (#1419, RR-21)

The rower picks the name others see in Settings, under "Row with others". The default is a name they type: 3 to 20 letters, digits, spaces, `-` or `_`. Until one is typed they show as **Guest**. They can also pick their profile's first name and initial ("Daniel W"), or Anonymous (Guest). The client sends it once per connection as `{kind: 'hello', name}`. The room strips control characters, closes up spaces, trims it, caps it at 24 characters and relays it in roster rows. A name that comes out empty is shown as Guest and never closes the socket. The athlete id still never leaves the server.

Each chip reads the name and the gap by route position, in the local boat's direction: "Sam W  +35 m" ahead, "-120 m" behind. The six nearest boats get a chip. Taken nearest first, each later chip moves up by its own height until it clears the ones already placed (`layoutChips`). The chip's border is the boat's hull colour.

### Who else is on the route (#1420, RR-22)

A HUD tile reads "On this route: N" when other live rowers share the route. It is hidden at 0 and when "Row with others" is off. A tap opens the list, nearest first: name, gap ahead or behind, ⇄ for a rower heading the other way, split and rate, and the closing rate ("catching, 2:10 to reach" or "pulling away"; nothing when the gap changes by less than 0.1 m/s). The swatch is the boat's hull colour, picked the same way the scene picks it. `liveRowerRows()` in `src/lib/domain/liveRowerRows.ts` builds the rows from the roster the scene draws, once a second (`LiveRowersView`). A rower silent for 10 s is greyed and one silent for 30 s is removed. The route map draws a dot per rower in the same colour. A short note says when someone joins or leaves ("Sam W joined, 1.2 km ahead"), at most one every 10 s and none during a structured interval. Rowers already on the route when the list starts are not announced.

### Starting alongside another rower (#1425, RR-27)

The route dialog lists who is rowing the route now, under "Rowing here now": name, how far along, and split and rate. The list comes from `GET /api/presence/roster/<routeId>`, which the route's room answers read-only (`roomRoster` in `src/lib/domain/presenceRoom.ts`). Only a signed-in rower with "Row with others" on sees it, and the asker is left out. A rower who is waiting at the start or has finished is not listed.

"Start alongside" begins the row 30 m behind that rower, facing the way they row (`startAlongside` in `src/lib/domain/startAlongside.ts`). Metres rowed still start at 0. The boat, the GPS trace and the finish line all read the start offset, kept as metres along the row's own direction (`startOffsetM` on the ride frame and on the session). A row begun part-way finishes at the end of the course.

A row begun part-way did not cover the course, so it never counts for route records, ghosts, challenges or rankings (`countsForRecords`): no route best on the summary, no PB (so no ranking entry), and it is never offered as the best ghost. It is saved and uploaded as an ordinary row, and the summary says "Started part-way along the route: not a route record". There is no part-way start during a challenge.

"Row with" in the on-route list pins one rower: their gap, split and rate stay on the HUD, and their chip shows at any distance. Starting alongside someone pins them too. A link `/row?route=<id>&with=<playerId>` opens that route's dialog with the rower chosen, while they are still on the route. There is no chat, no invite to rowers who are not on the route, and no pacing aid.
