// Same feature steps as train_model.py, then walk the XGBoost trees.
(function (root) {
  const RUSH = [0, 12, 13, 18, 19, 20, 21, 22, 23];
  const SEVERITY = { Low: 1, Medium: 2, High: 3, Jam: 4 };
  const rad = (d) => (d * Math.PI) / 180;

  // Vincenty distance on the WGS-84 ellipsoid, in km (matches geopy's geodesic)
  function distanceKm(a, b) {
    const A = 6378137, f = 1 / 298.257223563, B = A * (1 - f);
    const L = rad(b[1] - a[1]);
    const U1 = Math.atan((1 - f) * Math.tan(rad(a[0])));
    const U2 = Math.atan((1 - f) * Math.tan(rad(b[0])));
    const s1 = Math.sin(U1), c1 = Math.cos(U1), s2 = Math.sin(U2), c2 = Math.cos(U2);
    let lam = L, prev, sin, cos, sig, cosSqA, cos2m, i = 0;
    do {
      const sl = Math.sin(lam), cl = Math.cos(lam);
      sin = Math.hypot(c2 * sl, c1 * s2 - s1 * c2 * cl);
      if (sin === 0) return 0;
      cos = s1 * s2 + c1 * c2 * cl;
      sig = Math.atan2(sin, cos);
      const sinA = (c1 * c2 * sl) / sin;
      cosSqA = 1 - sinA * sinA;
      cos2m = cosSqA ? cos - (2 * s1 * s2) / cosSqA : 0;
      const C = (f / 16) * cosSqA * (4 + f * (4 - 3 * cosSqA));
      prev = lam;
      lam = L + (1 - C) * f * sinA * (sig + C * sin * (cos2m + C * cos * (-1 + 2 * cos2m * cos2m)));
    } while (Math.abs(lam - prev) > 1e-12 && ++i < 200);
    const u = (cosSqA * (A * A - B * B)) / (B * B);
    const k1 = 1 + (u / 16384) * (4096 + u * (-768 + u * (320 - 175 * u)));
    const k2 = (u / 1024) * (256 + u * (-128 + u * (74 - 47 * u)));
    const d = k2 * sin * (cos2m + (k2 / 4) * (cos * (-1 + 2 * cos2m * cos2m) -
      (k2 / 6) * cos2m * (-3 + 4 * sin * sin) * (-3 + 4 * cos2m * cos2m)));
    return (B * k1 * (sig - d)) / 1000;
  }

  function nearestCity(model, point) {
    let best = null;
    for (const city of model.cities) {
      for (const r of city.restaurants) {
        const km = distanceKm(point, r);
        if (!best || km < best.km) best = { city, km };
      }
    }
    return best;
  }

  function features(model, o) {
    const code = (col, value) => model.classes[col].indexOf(value);
    const km = Math.round(distanceKm(o.restaurant, o.customer) * 100) / 100;
    const when = o.when; // Date the order was placed
    const day = when.getDate(), month = when.getMonth() + 1, hour = when.getHours();
    const weekday = (when.getDay() + 6) % 7; // Monday = 0
    const lastDay = new Date(when.getFullYear(), month, 0).getDate();
    const severity = SEVERITY[o.traffic];
    const cityCode = code("City_code", o.cityCode || nearestCity(model, o.restaurant).city.code);
    return {
      Delivery_person_Age: o.age,
      Restaurant_latitude: o.restaurant[0], Restaurant_longitude: o.restaurant[1],
      Delivery_location_latitude: o.customer[0], Delivery_location_longitude: o.customer[1],
      Weather_Conditions: code("Weather_Conditions", o.weather),
      Road_traffic_density: code("Road_traffic_density", o.traffic),
      Vehicle_condition: o.condition,
      Type_of_order: code("Type_of_order", o.orderType),
      Type_of_vehicle: code("Type_of_vehicle", o.vehicle),
      multiple_deliveries: o.stops,
      Festival: code("Festival", o.festival),
      City: code("City", o.area),
      City_code: cityCode,
      day, month, quarter: Math.ceil(month / 3), year: when.getFullYear(),
      day_of_week: weekday,
      is_month_start: +(day === 1), is_month_end: +(day === lastDay),
      is_year_start: +(month === 1 && day === 1), is_year_end: +(month === 12 && day === 31),
      is_weekend: +(weekday >= 5),
      order_prepare_time: o.prep,
      distance: km,
      is_rush_hour: +RUSH.includes(hour),
      order_shift: code("order_shift", hour < 12 ? "Morning" : hour < 18 ? "Afternoon" : "Evening"),
      log_distance: Math.log1p(km), log_prepare_time: Math.log1p(o.prep),
      traffic_severity: severity,
      deliveries_x_traffic: o.stops * severity,
      distance_x_traffic: km * severity,
      is_bad_vehicle: +(o.condition === 0),
      is_high_load: +(o.stops >= 3),
      City_code_target: model.cityTarget[cityCode] ?? model.globalMean,
    };
  }

  function predict(model, o) {
    const f = features(model, o);
    const x = model.features.map((name) => Math.fround(f[name])); // XGBoost uses float32
    let total = model.base;
    for (const [feature, value, left, right, missingLeft] of model.trees) {
      let n = 0;
      while (left[n] !== -1) {
        const v = x[feature[n]];
        const goLeft = Number.isNaN(v) ? missingLeft[n] : v < Math.fround(value[n]);
        n = goLeft ? left[n] : right[n];
      }
      total += value[n];
    }
    return { minutes: total, km: f.distance };
  }

  const api = { predict, features, distanceKm, nearestCity };
  if (typeof module !== "undefined") module.exports = api;
  else root.ETA = api;
})(this);
