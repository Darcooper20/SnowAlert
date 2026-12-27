# SnowAlert design

Status: approved by the owner on 2026-12-27 with one change: alerts at any hour. Built the same day.
Changes made while building are listed at the end.

## Intent

One snowboarder wants to open an app on their phone and see which mountains are
within a drive they choose, whether their season pass works there, how much snow
is expected, and where they can stay using hotel points, status or card benefits.
They also want a phone alert when a real storm is coming.

## Goals

1. List mountains within an adjustable drive time of the phone's current location. Default: 3 hours.
2. Show for each mountain whether the selected pass covers it on a given date.
3. Show expected snow and send one phone alert when a storm is forecast to reach the threshold. Default: 6 inches.
4. Show nearby hotels in programs where the owner has points, status or a card benefit.
5. Fill in points and status from Gmail, and let the owner add or correct anything by hand.

## Non-goals

- Other users, accounts or sharing.
- Booking hotels, lift tickets or resort reservations.
- Background location tracking.
- Live award-night pricing in version 1. Each hotel links to its program's site for rates.

## Anti-goals

- Repeated alerts for one storm.
- A stale balance or forecast shown as current. Every balance and forecast shows its date.
- Personal data in this repository, which is **public**. Balances, cards held, status, pass
  held, location, email addresses and email contents live only in the private database.
  Test fixtures use invented data. Keys live in Worker secrets.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **Phone web app with Gmail scan (owner's pick)** | One small app, push alerts and automatic balances. Needs a one-time Google setup. Cannot track location in the background. |
| Same app without Gmail | Simpler and more private, but balances go stale. |
| Native iPhone app | Allows background location, but more work and a paid Apple developer membership. |

## What the owner sees

```
SnowAlert                       [settings]
From: current location        [change]
Max drive  ----o-----  3 h

Example Mountain           1 h 45 m
9" expected  Fri 6 PM to Sat 2 PM
On your pass, 5-day limit
Hotels: 2 with your benefits

Other Mountain             2 h 20 m
2" expected  Sat
Not on your pass
```

- **Mountains:** sorted by expected snow, then drive time. Expected snow means the next forecast storm,
  with its dates; the pass label covers those dates, or today if no storm is forecast. No date picker. Mountains not on the pass appear
  with a label and can be hidden. A blackout or reservation requirement is stated in words.
- **Mountain page:** 7-day snowfall by day, storm total, pass rule for each day, drive time,
  hotels, and links to the resort's site and directions.
- **Wallet:** programs, balances, status and cards. Each row shows its source (email or manual) and date.
- **Settings:** pass, max drive, snow threshold, alerts on/off, hotel radius, Gmail connect/disconnect.
- **Starting point:** current location by default, or a typed place. If location is denied, ask for a place.
  A typed place changes only what is on screen unless the owner turns on "use for alerts". Settings
  shows the alert location separately.
- **Empty list:** say how far the nearest mountain is and offer to raise the drive limit.

## Behavior rules

### Pass

The picker offers Ikon, Ikon Base, Ikon Session, Epic, Epic Local, Indy, single mountain and none.
Pass rules are a data file in the repo. Each entry has season, resort, access (unlimited or a day
limit), blackout dates, reservation requirement, source URL and date checked. A pass
without checked data shows "coverage not verified" and never guesses.

Ikon Base 2026/27 ships first, from
[Ikon's pass page](https://www.ikonpass.com/en/shop-passes/ikon-base-pass) and
[blackout page](https://www.ikonpass.com/en/help/blackout-dates/what-are-the-ikon-base-pass-blackout-dates):

- Northern Hemisphere blackouts: December 26-30, 2026; January 16-17, 2027; February 13-14, 2027.
- Southern Hemisphere blackouts: July 4-19, 2026; July 3-18, 2027.
- Lift reservations: Deer Valley and Loon.
- The builder copies the resort list from the pass page and checks for resort-specific exceptions.

Other passes need the same check on the issuer's own site before they show coverage.
Blackouts are evaluated in the mountain's time zone. The owner can record days used
at a day-limited resort; the app does not detect visits.

### Drive time

Preselect mountains by straight-line distance, then get driving durations from openrouteservice.
Label them "typical drive, traffic not included". Cache by rounded start point for 7 days.
If routing fails, show the straight-line distance labeled as such; never present it as a drive time.

### Snow and alerts

- Forecast at the midpoint between base and summit elevation, using Open-Meteo's `elevation` parameter.
- Check twice a day for on-pass mountains within the drive limit of the alert location: the last phone
  location the app saw, or a typed place chosen for alerts. The app shows it with its date.
- If the pass is "none" or its coverage is not verified, check every mountain in range and say so in the alert.
- A day-limited resort with no recorded days left counts as not on the pass.
- A storm is a run of forecast snow with no gap of 12 hours or more.
- Alert when a storm starting in the next 5 days totals at least the threshold.
- Send one alert per storm per mountain. If several mountains qualify in one check, send one combined alert.
- Send an update each time the total has changed by 3 inches or more, or the start has moved by 12 hours
  or more, since the last message about that storm. Send one "no longer expected" message if it falls
  below the threshold, and alert again only if it recovers to the threshold plus 1 inch.
- Storms overlapping a previously alerted storm at the same mountain count as the same storm.
- If a storm falls on a blackout day, still alert and say so.
- Send alerts 24/7, as soon as a check finds one. There are no quiet hours (owner's decision).

### Points from Gmail

- Use a Google OAuth app in [Personal mode](https://support.google.com/cloud/answer/15549945).
  Google says it needs no verification and is exempt from the 7-day test-user token expiry.
  It works only for the one Google account that created it, so one inbox is scanned.
- Scope: `gmail.readonly`. The scope permits reading all mail, so the app must limit itself:
  query only an allowlist of loyalty senders, and never store or log message bodies.
- Store only program, balance, status, message date and message ID. Encrypt the refresh token.
- Start with parsers for World of Hyatt, Hilton Honors, IHG One Rewards, Citi ThankYou and Bilt.
  Treat only an explicit balance as a balance. "Points earned" is not a balance.
- Some programs' emails may state status but no balance. Those balances are entered by hand.
- Before writing each parser, inspect real messages privately with the owner's authorized Gmail access
  and commit only invented fixtures with the same structure. Drop a parser if no stable pattern exists.
- A manual entry wins until an email dated after that entry gives a newer value.
- If a parser stops matching, keep the old value with its date.
- Disconnecting Gmail revokes and deletes the token. Imported balances stay until deleted.

### Hotels and card benefits

- Show hotels within 30 miles (adjustable) of the mountain, from OpenStreetMap, matched to programs by brand.
  This list will be incomplete, so each mountain also links to every relevant program's own search.
- Transferable points (Citi ThankYou, Bilt and others) appear as "can transfer from" on hotels in partner
  programs, using a sourced and dated partner data file. They are never added to the hotel balance.
- Rank by: status plus points, then status, then points, then transferable points, then card benefit only.
- Say why each hotel appears, for example "status: breakfast" or "card: free night, category limit applies".
- Do not say a balance covers a night, because version 1 has no live award prices.
- Card benefits are a data file with source URL, date checked, limits and booking channel.
  The cards held are private data. Benefits that depend on enrollment say "if enrolled".
- A hotel gets a card-program label (for example Fine Hotels + Resorts) only with a checked
  source for that property. Otherwise link to the program's search.

Benefit facts found so far; the builder rechecks each on the issuer's site:

| Card | Hotel benefit | Source |
|---|---|---|
| Amex Platinum | Up to $300 twice a year on prepaid Fine Hotels + Resorts and The Hotel Collection stays | [Amex](https://www.americanexpress.com/en-us/travel/benefits/lodging-credit/) |
| World of Hyatt | One free night a year, category 1-4 | [Hyatt](https://world.hyatt.com/content/gp/en/rewards/hyatt-credit-card.html) |
| United Quest, United Club Business | Breakfast, $100 property credit and possible upgrade at Renowned Hotels | [Chase](https://www.chase.com/travel/renowned-hotels) |
| Bilt Palladium | $200 twice a year on Bilt Travel stays of 2+ nights | [Bilt](https://www.bilt.com/card/palladium) |

Any other card starts as "hotel benefits not verified".

## How it is built

- **Hosting:** Cloudflare Workers with static assets, D1 and Cron Triggers, in TypeScript.
  The [free plan](https://developers.cloudflare.com/workers/platform/limits/) allows 5 cron triggers and
  10 ms of CPU per run. Split work into small batches. Measure early; the paid plan is the fallback,
  and only with the owner's approval.
- **Sign-in:** one long passphrase, stored hashed as a secret, with rate limiting and a long-lived secure
  cookie. This avoids relying on Google sign-in inside an iPhone Home Screen app.
- **Alerts:** standard Web Push. On iPhone this needs iOS 16.4 or later and the app added to the Home Screen.
- **Forecasts:** [Open-Meteo](https://open-meteo.com/en/docs), free for non-commercial use, with attribution.
- **Mountains:** [OpenSkiData](https://openskidata.org/), filtered to operating downhill areas and stored as a
  build-time snapshot, with the required attribution. Its feature IDs are unstable, so join on source IDs.
- **Driving:** openrouteservice free plan, which needs a key.
- **Regions:** version 1 covers North America. The data format must not prevent adding others.

If a service fails, show the last good data with its time. Two failed forecast
checks in a row show a warning in the app.

## Owner setup

The owner creates a Cloudflare account, an openrouteservice key and a Google Personal mode
app, using step-by-step instructions the builder writes. No secret goes in chat or the repo.

## Acceptance checks

1. Changing the drive limit changes the list, and the default is 3 hours.
2. A blackout date shows as blacked out; the day after does not.
3. A 6-inch storm sends one alert. Rerunning the check sends none. A 3-inch change sends one update.
   Falling below the threshold sends one "no longer expected" message.
4. A newer email replaces a manual balance; an older email does not.
5. An email with only "points earned" does not change a balance.
6. A request without a valid session gets no data.
7. A test push arrives on the owner's own phone from the Home Screen app.
8. A search of the repo finds no personal data or secrets.

## Left to the builder

File layout, visual style, parser internals, batching, and test tooling. The hotel dataset
should be sampled around several mountains first; if brand coverage is poor, ship the
program search links alone and tell the owner.

## Changes made while building

- **Checks run every 6 hours, not twice a day.** Fits the 24/7 alerts, still free. The timer runs hourly in small
  batches, so a failed check is retried within the hour.
- **Hotels come from Overture Maps, not OpenStreetMap.** The OpenStreetMap query service refused connections from the
  build machine. Overture's [places data](https://docs.overturemaps.org/attribution/) is openly licensed and covers brands well.
- **Forecasts have a backup.** Open-Meteo's free limit is [per IP address](https://news.ycombinator.com/item?id=46591888), and
  Cloudflare apps share addresses, so the server can be refused. The phone therefore fetches the list's forecasts itself.
  For alerts, the server falls back to the [National Weather Service](https://www.weather.gov/documentation/services-web-api):
  US only, snow amounts about 3 days ahead. It can start an alert, but only change or cancel one it started.
- **openrouteservice moved.** Its old address shut down in November 2026; the app uses `api.heigit.org`.
- **Updates itself.** Cloudflare tests and publishes each push. The open app compares its version with the server's and reloads,
  but never while something is being typed.
- **Mountain and hotel lists refresh monthly** through a GitHub job, which refuses to save data that looks wrong.
- **No Bilt parser.** No Bilt email seen states a balance, so it is entered by hand.
- **Raising the alert threshold sends no "no longer expected" message.** The storm did not change; the setting did.
