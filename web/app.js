(function () {
  const M = window.MODEL;
  const $ = (id) => document.getElementById(id);
  const WEATHER = ["Sunny", "Cloudy", "Windy", "Fog", "Stormy", "Sandstorms"];
  const TRAFFIC = ["Low", "Medium", "High", "Jam"];
  const GROUPS = {
    traffic: TRAFFIC.map((v) => [v, v]),
    weather: WEATHER.map((v) => [v, v]),
    stops: [[0, "None"], [1, "1"], [2, "2"], [3, "3"]],
    festival: [["No", "No"], ["Yes", "Yes"]],
    prep: [[5, "5 min"], [10, "10 min"], [15, "15 min"]],
    vehicle: [["motorcycle", "Motorcycle"], ["scooter", "Scooter"], ["electric_scooter", "Electric scooter"], ["bicycle", "Bicycle"]],
    condition: [[0, "Poor"], [1, "Fair"], [2, "Good"]],
  };
  const pad = (n) => String(n).padStart(2, "0");
  const localValue = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const clock = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const store = {
    get() { try { return JSON.parse(localStorage.getItem("orders")) || []; } catch { return []; } },
    set(v) { try { localStorage.setItem("orders", JSON.stringify(v)); } catch { /* storage blocked */ } },
  };

  const home = M.cities.find((c) => c.code === "INDO") || M.cities[0];
  const offset = (p) => [+(p[0] + 0.03).toFixed(4), +(p[1] + 0.03).toFixed(4)];
  const state = {
    restaurant: home.restaurants[0], customer: offset(home.restaurants[0]),
    traffic: "Medium", weather: "Sunny", stops: 1, festival: "No", prep: 10,
    vehicle: "motorcycle", condition: 1, orderType: "Meal", area: "Metropolitian", age: 30,
    when: localValue(new Date()),
  };
  let placing = "restaurant";
  let saved = store.get();

  // A shared link carries the whole order in the address
  const query = new URLSearchParams(location.search);
  for (const key of Object.keys(state)) {
    if (!query.has(key)) continue;
    const raw = query.get(key);
    if (key === "restaurant" || key === "customer") {
      const p = raw.split(",").map(Number);
      if (p.length === 2 && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180) state[key] = p;
    } else if (GROUPS[key]) {
      const hit = GROUPS[key].find(([v]) => String(v) === raw);
      if (hit) state[key] = hit[0];
    } else if (key === "age") state.age = Math.min(39, Math.max(20, Number(raw) || 30));
    else if (key === "when" && !Number.isNaN(Date.parse(raw))) state.when = raw;
    else if (key === "area" && M.classes.City.includes(raw)) state.area = raw;
    else if (key === "orderType" && M.classes.Type_of_order.includes(raw)) state.orderType = raw;
  }

  // ---------- controls ----------
  const TILES = {
    traffic: { Low: ["🟢", "Open roads"], Medium: ["🟡", "Some delays"], High: ["🟠", "Busy"], Jam: ["🔴", "Barely moving"] },
    weather: { Sunny: ["☀️"], Cloudy: ["☁️"], Windy: ["💨"], Fog: ["🌫️"], Stormy: ["⛈️"], Sandstorms: ["🏜️"] },
  };
  const button = (label, value, click) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = label; b.dataset.v = value; b.onclick = click;
    return b;
  };
  for (const [key, options] of Object.entries(GROUPS)) {
    $(key).append(...options.map(([v, label]) => {
      const b = button(label, v, () => { state[key] = v; update(); });
      if (TILES[key]) {
        const [emoji, hint] = TILES[key][v];
        b.innerHTML = `<i aria-hidden="true">${emoji}</i>${label}${hint ? `<small>${hint}</small>` : ""}`;
      }
      return b;
    }));
  }
  const option = (value, label) => new Option(label, value);
  $("orderType").append(...["Meal", "Snack", "Drinks", "Buffet"].map((v) => option(v, v)));
  $("area").append(option("Urban", "Urban"), option("Metropolitian", "Metropolitan"), option("Semi-Urban", "Semi-urban"));
  $("city").append(...M.cities.map((c) => option(c.code, c.name)));
  for (const key of ["orderType", "area", "when", "age"]) {
    $(key).oninput = (e) => {
      if (!e.target.value) return;
      state[key] = key === "age" ? Number(e.target.value) : e.target.value;
      update();
    };
  }
  $("city").onchange = (e) => {
    const c = M.cities.find((x) => x.code === e.target.value);
    state.restaurant = c.restaurants[0];
    state.customer = offset(state.restaurant);
    placing = "restaurant";
    update(); fit();
  };
  for (const b of $("placing").children) b.onclick = () => { placing = b.dataset.v; update(); };

  // ---------- map ----------
  const map = L.map("map", { scrollWheelZoom: false });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18, attribution: "&copy; OpenStreetMap contributors",
  }).addTo(map);
  const icon = (cls, emoji) => L.divIcon({ className: `pin ${cls}`, html: emoji, iconSize: [38, 38] });
  const pins = {
    restaurant: L.marker(state.restaurant, { draggable: true, icon: icon("r", "🍲"), title: "Restaurant", alt: "Restaurant" }).addTo(map),
    customer: L.marker(state.customer, { draggable: true, icon: icon("c", "🏠"), title: "Your door", alt: "Your door" }).addTo(map),
  };
  const line = L.polyline([], { color: "#17214d", weight: 4, dashArray: "2 10" }).addTo(map);
  const move = (key, ll) => { state[key] = [+ll.lat.toFixed(5), +ll.lng.toFixed(5)]; update(); };
  for (const [key, pin] of Object.entries(pins)) pin.on("dragend", () => move(key, pin.getLatLng()));
  map.on("click", (e) => {
    const key = placing;
    placing = key === "restaurant" ? "customer" : "restaurant";
    move(key, e.latlng);
  });
  const fit = () => map.fitBounds([state.restaurant, state.customer], { padding: [60, 60], maxZoom: 14 });

  // ---------- results ----------
  const run = (changes = {}) => {
    const o = { ...state, ...changes };
    const r = ETA.predict(M, { ...o, when: new Date(o.when) });
    return { minutes: Math.min(60, Math.max(5, r.minutes)), km: r.km };
  };

  let frame = 0;
  function stopRide() {
    cancelAnimationFrame(frame); $("bar").style.width = "0"; $("status").textContent = "\u00a0";
  }
  $("ride").onclick = () => {
    stopRide();
    const total = run().minutes, prep = state.prep / total;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    const step = (now) => {
      const t = still ? 1 : Math.min(1, (now - start) / 7000);
      $("bar").style.width = `${t * 100}%`;
      $("status").textContent = t < 1
        ? `${t < prep ? "🍳 Cooking" : "🛵 On the way"}, ${Math.ceil(total * (1 - t))} min to go`
        : "🎉 Delivered";
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  function explain(now) {
    const tests = [
      ["Traffic", { traffic: "Low" }, state.traffic.toLowerCase()],
      ["Weather", { weather: "Sunny" }, state.weather.toLowerCase()],
      ["Other orders on board", { stops: 0 }, state.stops],
      ["Festival day", { festival: "No" }, state.festival.toLowerCase()],
      ["Vehicle condition", { condition: 2 }, ["poor", "fair", "good"][state.condition]],
    ];
    const rows = tests.map(([name, change, value]) => ({ name, value, delta: now - run(change).minutes }))
      .filter((r) => Math.abs(r.delta) >= 0.5)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    const top = Math.max(1, ...rows.map((r) => Math.abs(r.delta)));
    $("why").replaceChildren(...rows.map((r) => {
      const li = document.createElement("li");
      const down = r.delta < 0;
      li.innerHTML = `<span>${r.name}: ${r.value}</span><b class="${down ? "down" : ""}">${down ? "-" : "+"}${Math.abs(r.delta).toFixed(0)} min</b>
        <i style="width:${(Math.abs(r.delta) / top) * 100}%;${down ? "background:var(--green)" : ""}"></i>`;
      return li;
    }));
    if (!rows.length) $("why").innerHTML = "<li><span>Nothing much. This is about as easy as this route gets.</span></li>";
  }

  function grid() {
    const values = TRAFFIC.map((t) => WEATHER.map((w) => run({ traffic: t, weather: w }).minutes));
    const flat = values.flat(), lo = Math.min(...flat), hi = Math.max(...flat);
    const table = $("grid");
    table.innerHTML = `<tr><th><span hidden>Traffic</span></th>${WEATHER.map((w) => `<th scope="col">${w === "Sandstorms" ? "Sand" : w}</th>`).join("")}</tr>`;
    TRAFFIC.forEach((t, i) => {
      const row = table.insertRow();
      row.innerHTML = `<th scope="row">${t}</th>`;
      WEATHER.forEach((w, j) => {
        const share = (values[i][j] - lo) / (hi - lo || 1);
        const b = button(Math.round(values[i][j]), w, () => { state.traffic = t; state.weather = w; update(); });
        b.style.background = `hsl(${140 - 132 * share} 70% ${84 - 8 * share}%)`;
        b.setAttribute("aria-label", `${t} traffic, ${w}: ${Math.round(values[i][j])} minutes`);
        b.setAttribute("aria-pressed", t === state.traffic && w === state.weather);
        row.insertCell().append(b);
      });
    });
  }

  function drawSaved() {
    $("savedBox").hidden = !saved.length;
    $("saved").replaceChildren(...saved.map((s) => {
      const li = document.createElement("li");
      const b = document.createElement("b"), span = document.createElement("span");
      b.textContent = `${s.minutes} min`; span.textContent = s.label;
      li.append(b, span, button("Open", "", () => { location.search = s.query; }));
      return li;
    }));
  }

  const asQuery = () => "?" + new URLSearchParams(Object.entries(state).map(([k, v]) => [k, String(v)]));

  function update() {
    stopRide(); $("toast").textContent = "";
    pins.restaurant.setLatLng(state.restaurant); pins.customer.setLatLng(state.customer);
    line.setLatLngs([state.restaurant, state.customer]);

    for (const key of [...Object.keys(GROUPS), "placing"]) {
      const current = key === "placing" ? placing : state[key];
      for (const b of $(key).children) b.setAttribute("aria-pressed", b.dataset.v === String(current));
    }
    for (const key of ["orderType", "area", "when", "age"]) $(key).value = state[key];
    $("ageOut").textContent = state.age;

    const near = ETA.nearestCity(M, state.restaurant);
    $("city").value = near.city.code;

    const { minutes, km } = run();
    const shown = Math.round(minutes);
    $("mins").textContent = shown;
    $("kmLabel").textContent = `${km.toFixed(1)} km`;
    $("distance").textContent = `The two pins are ${km.toFixed(1)} km apart.`;
    const at = (m) => clock(new Date(Date.parse(state.when) + m * 60000));
    $("tOrder").textContent = at(0); $("tPick").textContent = at(state.prep);
    $("tDoor").textContent = $("tArrive").textContent = at(shown);
    $("range").textContent = `Most likely between ${at(Math.max(state.prep, shown - 5))} and ${at(shown + 5)}.`;

    const problems = [];
    if (km < 1.5 || km > 21) problems.push("This trip is outside the 1.5 to 21 km the model learned from, so treat the estimate with caution.");
    if (near.km > 40) problems.push("This spot is far from the 22 cities in the data.");
    $("warn").textContent = $("resultWarn").textContent = problems.join(" ");

    explain(minutes); grid();
  }

  // ---------- steps ----------
  function show(n, focus = true) {
    for (const screen of document.querySelectorAll(".screen")) screen.hidden = Number(screen.dataset.step) !== n;
    for (const b of $("steps").querySelectorAll("button")) {
      const i = Number(b.dataset.go);
      b.classList.toggle("done", i < n);
      if (i === n) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
    }
    document.querySelector(".scooter").style.left = `${12.5 + n * 25}%`;
    stopRide();
    if (n === 0) { map.invalidateSize(); fit(); }
    if (focus) {
      document.querySelector(`.screen[data-step="${n}"] h2`).focus({ preventScroll: true });
      document.querySelector(".road").scrollIntoView({ behavior: "smooth" });
    }
  }
  for (const b of document.querySelectorAll("[data-go]")) b.onclick = () => show(Number(b.dataset.go));

  $("save").onclick = () => {
    const { km } = run();
    saved = [{
      minutes: Math.round(run().minutes),
      label: `${$("city").selectedOptions[0].text}, ${km.toFixed(1)} km, ${state.traffic.toLowerCase()} traffic, ${state.weather.toLowerCase()}`,
      query: asQuery(),
    }, ...saved].slice(0, 6);
    store.set(saved); drawSaved();
    $("toast").textContent = "Saved below";
  };
  $("clear").onclick = () => { saved = []; store.set(saved); drawSaved(); };
  $("share").onclick = async () => {
    const url = location.origin + location.pathname + asQuery();
    try { await navigator.clipboard.writeText(url); $("toast").textContent = "Link copied"; }
    catch { prompt("Copy this link", url); }
  };

  fit(); update(); drawSaved();
  show(query.has("restaurant") ? 3 : 0, false); // shared and saved links open on the answer
})();
