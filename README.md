# SnowAlert

A private phone app: mountains within a drive you choose, whether your pass works there, expected snow with
phone alerts, and nearby hotels where you have points, status or card benefits.

## Set it up

You need a computer with [Node.js 22 or newer](https://nodejs.org/). Everything below has a free plan.

1. **Get the code ready.**
   ```
   git clone https://github.com/Darcooper20/SnowAlert.git
   cd SnowAlert
   npm install
   npx wrangler login
   ```
   Wrangler asks you to create a free [Cloudflare](https://dash.cloudflare.com/sign-up) account if you have none.
   `wrangler.jsonc` points at the owner's database. For your own copy, run `npx wrangler d1 create snowalert-us --location enam`
   (`enam` is eastern North America) and put the ID it prints there as `database_id`. The ID is not a secret.
2. **Publish it.** Run `npm run deploy`. It prints your address, like `https://snowalert.YOUR-NAME.workers.dev`.
   Signing in will not work until step 5.
3. **Make your keys.** Run `npm run secrets -- https://snowalert.YOUR-NAME.workers.dev` with your own address.
   It shows your passphrase once. Save it in your password manager.
4. **Add the outside services** to the new `.dev.vars` file:
   - **Drive times:** make a free account at [HeiGIT](https://account.heigit.org/), create a key, and paste it as `ORS_KEY`.
     Without it the app shows straight-line miles.
   - **Gmail (optional):** see below.
5. **Upload the keys.** Run `npx wrangler secret bulk .dev.vars`. Keep `.dev.vars` private. Git ignores it.
6. **On your phone**, open your address and add it to the Home Screen.
   - Android: in Chrome, open the menu, then **Add to Home screen** or **Install app**.
   - iPhone (iOS 16.4 or newer): in Safari, tap Share, then **Add to Home Screen**.

   Open SnowAlert from the Home Screen, sign in, pick your pass in Settings, tap **Turn on alerts on this phone**, then **Send a test alert**.
   Then open Mountains once, so alerts know where you are.

### Automatic updates

Once this is set, every change pushed to GitHub is tested and published by Cloudflare. If a test fails, the old version stays.
The app checks when you open it, once an hour while open, and when you tap **Check for updates** in Settings, then switches by itself.
Your settings, wallet and alerts are kept.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/?to=/:account/workers-and-pages), open **snowalert**, then **Settings**, **Builds**, **Connect**.
   Pick this repository and its default branch, and set the deploy command to `npm run deploy`. Leave the build command empty.
2. Cloudflare makes an access token for this, but it cannot change databases. In **My Profile**, **API Tokens**, edit that token
   and add **Account, D1, Edit**.
3. Push any change, or retry the build, and check that it passes under **Deployments**.

The free plan includes [3,000 build minutes a month](https://developers.cloudflare.com/workers/ci-cd/builds/limits-and-pricing/).

**Mountains and hotels** refresh by themselves on the 24th of each month, through a GitHub job. It refuses to save if a list shrinks or grows
sharply, loses a pass resort or fails the tests, and GitHub then emails you. To run it sooner, open **Actions**,
**Refresh mountains and hotels**, **Run workflow**. GitHub pauses such jobs after 60 days without activity in the repository;
the same page turns it back on. Because the job saves to GitHub, run `git pull` before changing files on your computer.

**Pass rules** do not refresh by themselves. They need a person to check them each season.

### Gmail

Reads one Gmail inbox: the Google account you do this with.

1. In [Google Cloud](https://console.cloud.google.com/), create a new project and enable the **Gmail API**.
2. Open the [Personal mode page](https://console.cloud.google.com/auth/overview/personal). It sets up the app for your account only
   and makes a client (type **Web application**) in one step. Google does not let you change this choice later.
3. Use this redirect address: `https://snowalert.YOUR-NAME.workers.dev/api/gmail/callback`.
4. If it asks for scopes, add `https://www.googleapis.com/auth/gmail.readonly`.
5. Paste the client ID and secret into `.dev.vars`, repeat step 5 above, then tap **Connect Gmail** in Settings.

It finds World of Hyatt and Hilton balances and status, IHG status, and Citi ThankYou points. Enter the rest by hand.

## Good to know

- The Google scope allows reading all mail. The app only asks for four loyalty senders, and keeps only the balance, status and date.
- Alerts look around your phone's location from the last time you opened Mountains. It cannot follow you in the background.
- Only the **2026/27 Ikon Base Pass** has checked rules (`data/passes.ts`). They stop applying after June 30, 2027.
- Killington and Pico, and the three SkiBig3 resorts, are treated as sharing one 5-day limit. Check with Ikon before relying on it.
- Forecasts come from Open-Meteo. If it refuses the server, alerts use the National Weather Service: US mountains only, about 3 days ahead.
  Canadian mountains then wait for Open-Meteo, and the app shows a warning after two failed checks.
- **Snowmaking weather** counts hours cold and dry enough for snow guns, using [OpenSnow's ranges](https://opensnow.com/news/post/snowmaking-explained).
  It is an estimate. It does not know whether a mountain made snow, or how much, and it never triggers alerts.
- Your phone asks Open-Meteo directly for forecasts, so Open-Meteo sees its IP address and which mountains are near you.
- To replace your passphrase and keys, delete `.dev.vars` and repeat steps 3 to 5. You will need to turn on alerts and connect Gmail again.

## Work on it

```
npm run check                                     # types and tests
npm run secrets -- https://localhost.example      # once, if you have no .dev.vars
npm run dev                                       # http://localhost:8787
npm run data:mountains                            # refresh mountains; delete .cache first
pip install pyarrow && npm run data:hotels        # refresh hotels, about 2 minutes
```

## Data credits

- Mountains: [OpenSkiData](https://openskidata.org/) / [OpenSkiMap.org](https://openskimap.org/), © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), Skimap.org, Who's On First, © Mapterhorn. `data/mountains.json` is under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/).
- Hotels: [Overture Maps Foundation](https://docs.overturemaps.org/attribution/) places, including data from Meta, Microsoft, AllThePlaces and Foursquare (Copyright 2024 Foursquare Labs, Inc., [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0)), filtered and matched to programs here.
- Forecasts and place search: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Backup forecasts: [National Weather Service](https://www.weather.gov/). Drive times: © [openrouteservice.org by HeiGIT](https://openrouteservice.org/), OpenStreetMap contributors.
