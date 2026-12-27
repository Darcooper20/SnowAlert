const $ = (sel, root = document) => root.querySelector(sel);
const main = $("#main");
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const link = (url, text) => (/^https?:\/\//.test(url ?? "") ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text));
const num = (n) => Number(n).toLocaleString("en-US");
const inches = (n) => `${n >= 10 ? Math.round(n) : n}"`;
const dated = (sec) => new Date(sec * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const timed = (sec) => new Date(sec * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const hours = (h) => [Math.floor(h) ? `${Math.floor(h)} h` : "", h % 1 ? `${Math.round((h % 1) * 60)} m` : ""].filter(Boolean).join(" ");

let app = null; // server state: settings, wallet and so on
let from = null; // { lat, lon, label, source }
let list = null;
let screen = 0; // changes on every navigation, so late replies are dropped

let toastTimer;
function toast(text) {
  $("#toast").textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#toast").textContent = ""), text.length > 25 ? 6000 : 2000);
}

async function api(path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("No connection. Check your signal and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/login") {
    app = null;
    signIn();
    throw new Error("Sign in again.");
  }
  if (!res.ok) throw new Error(data.error ?? "Something went wrong. Try again.");
  return data;
}

const save = async (path, body, done) => {
  app = await api(path, body);
  if (done) toast(done);
};

/** A snow stake: 0 to 24 inches from the ground up, with the alert threshold marked. */
function stake(snow, threshold, w = 32) {
  const y = (n) => 100 - Math.min(n, 24) * 4;
  const ticks = [6, 12, 18].map((n) => `<line x1="0" x2="${w * 0.4}" y1="${y(n)}" y2="${y(n)}"/>`).join("");
  const mark = threshold ? `<line class="mark-edge" x1="0" x2="${w}" y1="${y(threshold)}" y2="${y(threshold)}"/><line class="mark" x1="0" x2="${w}" y1="${y(threshold)}" y2="${y(threshold)}"/>` : "";
  return `<svg class="stake" viewBox="0 0 ${w} 100" preserveAspectRatio="none" aria-hidden="true"><rect class="pole" width="${w}" height="100"/><rect class="fill" width="${w}" y="${y(snow ?? 0)}" height="${100 - y(snow ?? 0)}"/>${ticks}${mark}</svg>`;
}

const coverClass = (c) => (c.state === "covered" ? "good" : c.state === "blackout" || c.state === "no-days" ? "bad" : "soft");

// ---- Sign in

function signIn() {
  screen++;
  $("#nav").hidden = true;
  main.innerHTML = `<h1>SnowAlert</h1>
    <form id="login"><label class="field"><span>Passphrase</span><input name="passphrase" type="password" autocomplete="current-password" required></label>
    <button class="main">Sign in</button><p class="bad" id="login-error" role="alert"></p></form>`;
}

// ---- Mountains

function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This phone does not share its location. Type a place instead."));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, label: "Phone location", source: "phone" }),
      (e) => reject(new Error(e.code === 1 ? "Location is off for SnowAlert. Turn it on in your phone's settings, or type a place." : "Your location could not be found. Type a place instead.")),
      { maximumAge: 600000, timeout: 15000 },
    );
  });
}

function mountainRow(m) {
  const snow = m.snow === null ? "" : inches(m.snow);
  return `<li><a class="mountain" href="#m/${encodeURIComponent(m.id)}">${stake(m.snow, app.settings.thresholdIn)}
    <div class="inches">${snow || '<span class="soft">...</span>'}</div>
    <div><div class="split"><h3>${esc(m.name)}</h3><span class="drive">${m.drive ? esc(m.drive) : `${num(m.miles)} mi direct`}</span></div>
      <p class="soft">${m.snow === null ? "No forecast yet" : m.span ? esc(m.span) : `No snow ${m.through ? `through ${esc(m.through)}` : "in the next 7 days"}`}</p>
      ${m.making ? `<p class="soft">Snowmaking weather: ${m.making.past.good} h last 2 days, ${m.making.next.good} h next 3</p>` : ""}
      <p class="${coverClass(m.cover)}">${esc(m.cover.label)}</p>
      ${m.hotels ? `<p>${m.hotels} hotel${m.hotels > 1 ? "s" : ""} with your benefits</p>` : ""}</div></a></li>`;
}

function showRows(notice = "") {
  const box = $("#rows");
  if (!box || !list) return;
  const s = app.settings;
  const shown = list.mountains.filter((m) => s.showOffPass || !["off-pass", "no-days"].includes(m.cover.state));
  const hidden = list.mountains.length - shown.length;
  const routing = {
    failed: "Drive times are unavailable right now. Distances are in a straight line, so real drives are longer.",
    "no-key": "Drive times are not set up yet. Distances are in a straight line, so real drives are longer.",
  }[list.routing];
  const warn = app.forecastWarning && `Snow forecasts have not updated${app.forecastWarning.lastOk ? ` since ${timed(app.forecastWarning.lastOk)}` : ""}. Alerts may be late.`;
  let empty = "";
  if (!shown.length) {
    if (hidden) empty = `<p>${hidden} in range, none on your pass.</p><button data-act="show-off">Show them</button>`;
    else if (list.next) {
      const need = list.next.driveSec ? Math.ceil(list.next.driveSec / 1800) / 2 : null;
      empty = `<p>No mountains within ${hours(s.maxHours)}. The nearest is ${esc(list.next.name)}, ${list.next.drive ? `${esc(list.next.drive)} away` : `${num(list.next.miles)} miles in a straight line`}.</p>
        ${need && need > s.maxHours && need <= 8 ? `<button class="main" data-act="raise" data-hours="${need}">Set max drive to ${hours(need)}</button>` : ""}`;
    } else empty = "<p>No mountains loaded. The mountain data still needs to be built. See the README.</p>";
  }
  const at = Math.min(...shown.map((m) => m.forecastAt ?? Infinity));
  box.innerHTML = `${[notice, warn, routing].filter(Boolean).map((t) => `<p class="notice">${esc(t)}</p>`).join("")}
    ${shown.length ? `<ul class="sheet">${shown.map(mountainRow).join("")}</ul>` : empty}
    <p class="soft foot">${Number.isFinite(at) ? `Forecast from ${timed(at)}. ` : ""}${list.routing === "ok" ? "Typical drive, traffic not included." : ""}</p>`;
}

const nearQuery = () => new URLSearchParams({ lat: from.lat, lon: from.lon, source: from.source, label: from.label });

/** The phone asks the forecast service itself, because Cloudflare's shared addresses can hit its limit. The server is the fallback. */
async function refresh({ ids, url }) {
  let results;
  try {
    const res = await fetch(url);
    if (res.ok) results = await res.json();
  } catch {
    // The server tries next.
  }
  return api("/forecasts", { ids, results });
}

async function loadList() {
  const mine = screen;
  const box = $("#rows");
  if (!list) box.innerHTML = "<p>Finding mountains...</p>";
  try {
    if (!from) {
      box.innerHTML = "<p>Getting your location...</p>";
      from = await locate();
      if (mine !== screen) return;
      $("#from").textContent = from.label;
      box.innerHTML = "<p>Finding mountains...</p>";
    }
    let next = await api(`/near?${nearQuery()}`);
    if (mine !== screen) return;
    list = next;
    showRows();
    if (next.stale.length) {
      const done = await Promise.allSettled(next.stale.map(refresh));
      next = await api(`/near?${nearQuery()}`);
      if (mine !== screen) return;
      list = next;
      showRows(done.some((d) => d.status === "rejected" || d.value.partial) ? "Some forecasts could not be updated. Older ones are shown." : "");
    }
    app = await api("/state");
    localStorage.setItem("lastList", JSON.stringify({ list, at: Date.now() / 1000 }));
  } catch (e) {
    if (mine !== screen || !app) return;
    const last = JSON.parse(localStorage.getItem("lastList") ?? "null");
    if (from && last) {
      list = last.list;
      showRows(`${e.message} Showing the list from ${timed(last.at)}.`);
    } else {
      box.innerHTML = `<p class="notice">${esc(e.message)}</p>`;
      if (!from) openPlaces();
    }
  }
}

function openPlaces() {
  $("#places").hidden = false;
  $("#places input").focus();
}

function mountainsScreen() {
  const s = app.settings;
  // Only passes with checked rules, or a single mountain, can tell which mountains to hide.
  const canFilter = s.passId === "single" || Boolean(app.passes.find((p) => p.id === s.passId)?.checked);
  main.innerHTML = `<h1>SnowAlert</h1>
    ${s.passId === "none" ? '<p class="notice">Pick your season pass in <a href="#settings">Settings</a> to see where it works.</p>' : ""}
    <div class="split"><p>From <strong id="from">${esc(from?.label ?? "your phone")}</strong></p><button class="plain" data-act="places">Change</button></div>
    <div id="places" hidden><form id="place-search" class="row"><input name="q" type="search" placeholder="Town or ZIP code" aria-label="Town or ZIP code" autocomplete="off" required><button>Find</button></form>
      <div id="place-results"></div><label class="check"><input type="checkbox" id="place-alerts"> Also use this place for alerts</label>
      <button class="plain" data-act="phone">Use my phone's location</button></div>
    <label class="field"><span>Max drive <output id="hours">${hours(s.maxHours)}</output></span>
      <input id="max" type="range" min="0.5" max="8" step="0.5" value="${s.maxHours}"></label>
    <label class="check"><input type="checkbox" id="on-pass" ${canFilter ? "" : "disabled"} ${canFilter && !s.showOffPass ? "checked" : ""}> Only show mountains on my pass</label>
    ${canFilter || s.passId === "none" ? "" : '<p class="soft">Not available yet. The mountains on this pass have not been verified.</p>'}
    <div id="rows" aria-live="polite"></div>`;
  if (list) showRows();
  loadList();
}

// ---- One mountain

async function mountainScreen(id) {
  const mine = screen;
  main.innerHTML = `<p><a href="#">All mountains</a></p><p>Loading...</p>`;
  const m = await api(`/mountain/${encodeURIComponent(id)}${from ? `?lat=${from.lat}&lon=${from.lon}` : ""}`);
  if (mine !== screen) return;
  const feet = (x) => num(Math.round((x * 3.28084) / 10) * 10);
  main.innerHTML = `<p><a href="#">All mountains</a></p>
    <h1>${esc(m.name)}</h1>
    <p>${m.drive ? `${esc(m.drive)} drive. Typical, traffic not included.` : m.miles !== null ? `${num(m.miles)} miles away in a straight line. No drive time available.` : "No starting point yet."}
      ${m.base && m.summit ? `<br><span class="soft">${feet(m.base)} to ${feet(m.summit)} ft</span>` : ""}</p>
    <p class="row"><a href="https://www.google.com/maps/dir/?api=1&destination=${m.lat},${m.lon}" target="_blank" rel="noopener noreferrer">Directions</a>${m.url ? link(m.url, "Resort site") : ""}</p>
    <h2>Snow</h2>
    ${m.forecastAt === null ? '<p class="notice">No forecast available. Try again later.</p>' : `
    ${m.storms.length ? m.storms.map((x) => `<p><strong>${inches(x.total)}</strong> ${esc(x.span)}</p>`).join("") : `<p>No storm ${m.through ? `through ${esc(m.through)}` : "in the next 7 days"}.</p>`}
    <ul class="days">${m.days.map((d) => `<li>${stake(d.inches, 0)}<strong>${inches(d.inches)}</strong><span class="soft">${esc(d.label.split(",")[0])}</span></li>`).join("")}</ul>
    <p class="soft foot">Middle of the mountain. Forecast from ${timed(m.forecastAt)}, by ${m.through ? `the National Weather Service. Snow amounts are only known through ${esc(m.through)}` : "Open-Meteo"}.</p>`}
    <h2>Snowmaking weather</h2>
    ${m.making ? `<ul>${[["Last 2 days", m.making.past], ["Next 3 days", m.making.next]].map(([when, h]) => `<li><strong>${when}:</strong> ${h.good} good hours, ${h.marginal} marginal</li>`).join("")}</ul>
      <p class="soft">An estimate from temperature and humidity at the middle of the mountain. It shows when snow could be made, not whether it was, and not how much. Some mountains have few or no snow guns.</p>`
      : '<p class="soft">Not available with this forecast. It returns when Open-Meteo updates.</p>'}
    <h2>Your pass</h2>
    ${passDays(m)}
    <h2>Hotels</h2>
    ${m.programs.length ? m.programs.map((p) => `<h3>${esc(p.name)}</h3><p class="why">${p.reasons.map(esc).join("<br>")}</p>
      ${hotelRows(m, p.id)}<p>${link(p.search, `Search ${p.name}`)}</p>`).join("") : '<p>Add your points, status or cards in <a href="#wallet">Wallet</a> to see matching hotels.</p>'}
    ${m.programs.length ? `<p class="soft">Within ${m.hotelMiles} miles, from Overture Maps. Some hotels may be missing. Check award prices on the program's site.</p>` : ""}
    ${m.portals.length ? `<h2>Card booking benefits</h2>${m.portals.map((p) => `<p><strong>${esc(p.card)}:</strong> ${esc(p.text)}. ${link(p.url, `Open ${p.name}`)}</p>`).join("")}` : ""}`;
}

function passDays(m) {
  const days = m.days.length ? m.days : [{ label: "Today", cover: m.cover }];
  const labels = new Set(days.map((d) => d.cover.label));
  if (labels.size === 1) return `<p class="${coverClass(days[0].cover)}">${esc(days[0].cover.label)}</p>`;
  return `<ul class="text">${days.map((d) => `<li>${esc(d.label)}: <span class="${coverClass(d.cover)}">${esc(d.cover.label)}</span></li>`).join("")}</ul>`;
}
function hotelRows(m, program) {
  const rows = m.hotels.filter((h) => h.program === program);
  if (!rows.length) return '<p class="soft">None found nearby in our map data.</p>';
  return `<ul class="text">${rows.map((h) => `<li>${link(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${h.name} ${h.lat},${h.lon}`)}`, h.name)}, ${h.miles} mi</li>`).join("")}</ul>`;
}

// ---- Wallet

const source = (at, from) => (at ? `${from === "email" ? "From email" : "Entered by you"}, ${dated(at)}` : "");

function walletScreen() {
  const held = new Map(app.wallet.map((b) => [b.program, b]));
  const g = app.gmail;
  const row = (p) => {
    const b = held.get(p.id);
    const value = [b?.status, b?.points !== null && b?.points !== undefined ? `${num(b.points)} points` : ""].filter(Boolean).join(", ");
    return `<li class="pad"><details><summary><span>${esc(p.name)}<br><span class="soft">${esc(value || "Nothing added")}</span></span></summary>
      <form data-wallet="${esc(p.id)}">
        <label class="field"><span>Points</span><input name="points" inputmode="numeric" value="${b?.points ?? ""}"></label>
        <p class="soft">${esc(source(b?.pointsAt, b?.pointsSource))}</p>
        ${p.kind === "hotel" ? `<label class="field"><span>Status</span><input name="status" maxlength="40" value="${esc(b?.status)}"></label><p class="soft">${esc(source(b?.statusAt, b?.statusSource))}</p>` : ""}
        <div class="row"><button class="main">Save</button>${b ? '<button type="button" data-act="wallet-remove">Remove</button>' : ""}</div>
      </form></details></li>`;
  };
  const programs = (kind) => app.programs.filter((p) => p.kind === kind)
    .sort((a, b) => held.has(b.id) - held.has(a.id)).map(row).join("");
  const name = (id) => app.programs.find((p) => p.id === id)?.name ?? id;
  main.innerHTML = `<h1>Wallet</h1>
    ${g.connected && !g.needsReconnect ? `<button class="main" data-act="scan">Check Gmail now</button>
      <ul class="text">${g.programs.map((p) => `<li>${esc(name(p.program))}: ${p.at ? (p.found ? `last checked ${dated(p.at)}` : `checked ${dated(p.at)}, no balance or status found`) : "not checked yet"}</li>`).join("")}</ul>`
      : `<p class="notice">${g.needsReconnect ? "Google needs you to connect Gmail again." : "Connect Gmail to fill in some balances for you, or add them below."} <a href="#settings">Open Settings</a></p>`}
    <h2>Hotel programs</h2><ul class="sheet">${programs("hotel")}</ul>
    <h2>Transferable and other points</h2><ul class="sheet">${programs("bank")}</ul>
    <h2>Cards you hold</h2>
    ${app.cards.map((c) => `<label class="check"><input type="checkbox" data-card="${esc(c.id)}" ${app.settings.cards.includes(c.id) ? "checked" : ""}><span>${esc(c.name)}${c.benefits.length ? "" : '<br><span class="soft">Hotel benefits not verified</span>'}</span></label>`).join("")}`;
}

// ---- Settings

const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const canPush = "serviceWorker" in navigator && "PushManager" in window;

async function settingsScreen() {
  const s = app.settings;
  const pass = app.passes.find((p) => p.id === s.passId);
  const sub = canPush && (await (await navigator.serviceWorker.ready).pushManager.getSubscription());
  const on = Boolean(sub) && Notification.permission === "granted" && app.devices > 0;
  const g = app.gmail;
  main.innerHTML = `<h1>Settings</h1>
    <label class="field"><span>Season pass</span><select data-set="passId">${app.passes.map((p) => `<option value="${esc(p.id)}" ${p.id === s.passId ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
    ${pass.checked ? `<p class="soft">${esc(pass.season)} rules checked ${dated(Date.parse(`${pass.checked}T12:00`) / 1000)}: ${pass.sources.map((u, i) => link(u, i ? "blackout dates" : "resort list")).join(", ")}</p>`
      : ["none", "single"].includes(s.passId) ? "" : '<p class="notice">Coverage for this pass is not verified yet. Every mountain in range is shown and can send alerts.</p>'}
    ${s.passId === "single" ? `<p>Mountain: <strong>${esc(app.singleMountain ?? "not picked")}</strong></p><form id="single" class="row"><input name="q" type="search" placeholder="Mountain name" aria-label="Mountain name" required><button>Find</button></form><div id="single-results"></div>` : ""}
    ${app.dayLimits.length ? `<details><summary>Days used at limited resorts</summary>${app.dayLimits.map((d) => `<label class="split field"><span>${esc(d.name)} <span class="soft">of ${d.days}</span></span><input class="days-used" data-days="${esc(d.key)}" type="number" inputmode="numeric" min="0" max="${d.days}" value="${s.daysUsed[d.key] ?? 0}"></label>`).join("")}</details>` : ""}

    <h2>Snow alerts</h2>
    ${on ? '<p class="good">This phone gets alerts, at any hour.</p><button data-act="push-test">Send a test alert</button>'
      : canPush ? '<button class="main" data-act="push-on">Turn on alerts on this phone</button>'
      : `<p class="notice">${standalone ? "This phone does not support alerts. iPhones need iOS 16.4 or later." : "Alerts on iPhone need the Home Screen app: tap Share, then Add to Home Screen, and open SnowAlert from there."}</p>`}
    <label class="check"><input type="checkbox" data-set="alertsOn" ${s.alertsOn ? "checked" : ""}> Check for storms</label>
    <label class="field"><span>Alert me at <output>${s.thresholdIn}"</output></span><input type="range" min="1" max="24" step="1" value="${s.thresholdIn}" data-set="thresholdIn" data-unit='"'></label>
    <p>Alerts look around <strong>${esc(s.alertPlace?.label ?? "nowhere yet")}</strong>${s.alertPlace ? `, set ${timed(s.alertPlace.at)}` : ". Open Mountains to share your location"}.</p>
    ${s.alertPlace?.source === "place" ? '<button data-act="alerts-phone">Follow my phone instead</button>' : '<p class="soft">This follows your phone each time you open Mountains.</p>'}

    <h2>Hotels</h2>
    <label class="field"><span>Distance from the mountain <output>${s.hotelMiles} mi</output></span><input type="range" min="5" max="50" step="5" value="${s.hotelMiles}" data-set="hotelMiles" data-unit=" mi"></label>

    <h2>Gmail</h2>
    <p>${g.connected ? (g.needsReconnect ? "Google needs you to connect again." : "Connected.") : "Not connected."} SnowAlert reads only emails from ${esc(g.programs.map((p) => app.programs.find((x) => x.id === p.program).name).join(", "))}, and keeps only the balance, status and date.</p>
    <div class="row">${!g.connected || g.needsReconnect ? `<button class="main" data-act="gmail-on" ${g.available ? "" : "disabled"}>Connect Gmail</button>` : ""}${g.connected ? '<button data-act="gmail-off">Disconnect Gmail</button>' : ""}</div>
    ${g.available ? "" : '<p class="soft">Needs the one-time Google setup in the README.</p>'}

    <h2>App version</h2>
    <p>Updates itself when you open it.${Date.parse(app.version.at) ? ` This version is from ${timed(Date.parse(app.version.at) / 1000)}.` : ""}</p>
    <button data-act="update">Check for updates</button>

    <h2>About the data</h2>
    <p class="soft">Mountains: ${link("https://openskidata.org/", "OpenSkiData")} / ${link("https://openskimap.org/", "OpenSkiMap.org")}, © ${link("https://www.openstreetmap.org/copyright", "OpenStreetMap contributors")} (ODbL), Skimap.org, Who's On First, © Mapterhorn. Hotels: ${link("https://docs.overturemaps.org/attribution/", "Overture Maps Foundation")}. Drive times: © ${link("https://openrouteservice.org/", "openrouteservice.org by HeiGIT")}. Forecasts and place search: ${link("https://open-meteo.com/", "Open-Meteo.com")} (CC BY 4.0), with the ${link("https://www.weather.gov/", "National Weather Service")} as backup.</p>
    <button data-act="logout">Sign out</button>`;
}

async function pushOn() {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Alerts are blocked. Allow notifications for SnowAlert in your phone's settings.");
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(app.vapidPublicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  await (await reg.pushManager.getSubscription())?.unsubscribe(); // the server key may have changed
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api("/push", { subscription: sub });
  app = await api("/state");
  toast("Alerts are on");
}

// ---- Actions

const actions = {
  places: () => ($("#places").hidden ? openPlaces() : ($("#places").hidden = true)),
  phone: () => { from = null; list = null; render(); },
  "show-off": async () => { await save("/settings", { showOffPass: true }); $("#on-pass").checked = false; showRows(); },
  raise: async (b) => { await save("/settings", { maxHours: Number(b.dataset.hours) }); render(); },
  place: async (b) => {
    from = { lat: Number(b.dataset.lat), lon: Number(b.dataset.lon), label: b.dataset.label, source: "place" };
    if ($("#place-alerts").checked) await save("/settings", { alertPlace: from }, `Alerts now use ${from.label}`);
    list = null;
    render();
  },
  single: async (b) => { await save("/settings", { singleMountainId: b.dataset.id }, "Mountain saved"); render(); },
  "wallet-remove": async (b) => { await save("/wallet", { program: b.form.dataset.wallet, remove: true }, "Removed"); render(); },
  scan: async () => {
    for (const p of app.gmail.programs) await save("/gmail/scan", { program: p.program });
    toast("Gmail checked");
    render();
  },
  "gmail-on": async () => (location.href = (await api("/gmail/start", {})).url),
  "gmail-off": async () => { await save("/gmail/disconnect", {}, "Gmail disconnected"); render(); },
  "push-on": async () => { await pushOn(); render(); },
  "update": async () => { toast((await checkVersion()) ? "Updating" : "You have the latest version"); },
  "push-test": async () => { await api("/push/test", {}); toast("Test alert sent"); },
  "alerts-phone": async () => {
    await save("/settings", { alertPlace: null });
    const here = await locate().catch(() => null);
    if (here) await save("/settings", { alertPlace: here }, "Alerts follow your phone");
    render();
  },
  logout: async () => {
    await api("/logout", {});
    localStorage.removeItem("lastList");
    app = from = list = null;
    signIn();
  },
};

async function attempt(work, button) {
  if (button) button.disabled = true;
  try {
    await work();
  } catch (e) {
    toast(e.message);
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (b) attempt(() => actions[b.dataset.act](b), b);
});

document.addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.target;
  const data = Object.fromEntries(new FormData(f));
  if (f.id === "login") {
    api("/login", data).then(start).catch((err) => ($("#login-error").textContent = err.message));
  } else if (f.id === "place-search") {
    attempt(async () => {
      const found = await api(`/places?q=${encodeURIComponent(data.q)}`);
      $("#place-results").innerHTML = found.length
        ? found.map((p) => `<button class="plain" data-act="place" data-lat="${p.lat}" data-lon="${p.lon}" data-label="${esc(p.label)}">${esc(p.label)}</button><br>`).join("")
        : "<p>No match. Try a nearby town.</p>";
    });
  } else if (f.id === "single") {
    attempt(async () => {
      const found = await api(`/search?q=${encodeURIComponent(data.q)}`);
      $("#single-results").innerHTML = found.map((m) => `<button class="plain" data-act="single" data-id="${esc(m.id)}">${esc(m.name)}, ${esc(m.region)}</button><br>`).join("") || "<p>No match.</p>";
    });
  } else if (f.dataset.wallet) {
    attempt(async () => {
      const old = app.wallet.find((b) => b.program === f.dataset.wallet);
      const text = data.points.replace(/[,\s]/g, "");
      if (text && !/^\d+$/.test(text)) throw new Error("Enter points as a whole number.");
      const points = text ? Number(text) : null;
      const body = { program: f.dataset.wallet };
      // Send only what changed, so an untouched value keeps its own date and source.
      if (points !== (old?.points ?? null)) body.points = points;
      if (data.status !== undefined && data.status.trim() !== (old?.status ?? "")) body.status = data.status;
      if (Object.keys(body).length === 1) return toast("Nothing changed");
      await save("/wallet", body, "Saved");
      render();
    });
  }
});

document.addEventListener("input", (e) => {
  if (e.target.id === "max") $("#hours").textContent = hours(Number(e.target.value));
  else if (e.target.type === "range") $("output", e.target.parentElement).textContent = e.target.value + e.target.dataset.unit;
});

document.addEventListener("change", (e) => {
  const t = e.target;
  attempt(async () => {
    if (t.id === "max") {
      await save("/settings", { maxHours: Number(t.value) });
      await loadList();
    } else if (t.id === "on-pass") {
      await save("/settings", { showOffPass: !t.checked }).catch((err) => { t.checked = !t.checked; throw err; });
      showRows();
    } else if (t.dataset.card) {
      await save("/settings", { cards: [...document.querySelectorAll("[data-card]:checked")].map((x) => x.dataset.card) }, "Saved");
    } else if (t.dataset.days) {
      await save("/settings", { daysUsed: { ...app.settings.daysUsed, [t.dataset.days]: Number(t.value) } }, "Saved");
    } else if (t.dataset.set) {
      const value = t.type === "checkbox" ? t.checked : t.type === "range" ? Number(t.value) : t.value;
      await save("/settings", { [t.dataset.set]: value }, "Saved");
      if (t.dataset.set === "passId") render();
    }
  });
});

// ---- Updates

let loadedVersion = null; // what this page started with; app.version moves on with every save

/** Switches to a newer published version. Waits while something is being typed or is not saved. */
async function checkVersion() {
  if (!loadedVersion || document.hidden) return false;
  const { id } = await api("/version");
  if (id === loadedVersion) return false;
  const unsaved = [...document.querySelectorAll("form input")].some((i) => i.value !== i.defaultValue);
  if (unsaved || document.activeElement?.matches("input:not([type=range], [type=checkbox]), select")) return true;
  sessionStorage.setItem("updated", "1");
  location.reload();
  return true;
}
const quietCheck = () => checkVersion().catch(() => {}); // no signal: try again next time
document.addEventListener("visibilitychange", quietCheck);
window.addEventListener("hashchange", quietCheck);
setInterval(quietCheck, 3600e3);

// ---- Start

function render() {
  if (!app) return;
  screen++;
  const route = location.hash.slice(1);
  $("#nav").hidden = false;
  for (const a of document.querySelectorAll("#nav a")) {
    a.toggleAttribute("aria-current", a.getAttribute("href") === (/^(wallet|settings)$/.test(route) ? `#${route}` : "#"));
    if (a.hasAttribute("aria-current")) a.setAttribute("aria-current", "page");
  }
  if (route === "wallet") walletScreen();
  else if (route === "settings") settingsScreen();
  else if (route.startsWith("m/")) mountainScreen(decodeURIComponent(route.slice(2))).catch((e) => app && (main.innerHTML = `<p><a href="#">All mountains</a></p><p class="notice">${esc(e.message)}</p>`));
  else mountainsScreen();
}
window.addEventListener("hashchange", () => { render(); scrollTo(0, 0); main.focus({ preventScroll: true }); });

async function start() {
  try {
    app = await api("/state");
    loadedVersion ??= app.version.id; // signing in again does not reload the page
    render();
    if (sessionStorage.getItem("updated")) toast("Updated");
    sessionStorage.removeItem("updated");
  } catch (e) {
    if ($("#login")) return;
    main.innerHTML = `<h1>SnowAlert</h1><p class="notice">${esc(e.message)}</p><button>Try again</button>`;
    $("button", main).addEventListener("click", start);
  }
}
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
start();
