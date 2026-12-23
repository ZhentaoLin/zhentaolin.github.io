/* Works out what is on at any moment. The same date always gives the same line-up,
   so no server is needed: the clock and the video list decide everything.
   Used by the page (window.Schedule) and by the tests (module.exports). */
(function (root) {
  "use strict";

  // A broadcast day runs from 5 am to 5 am in the viewer's own time zone.
  const DAY_START = 5;

  // The day's programme. Hours past 24 belong to the small hours of the next morning.
  // sky and ink are the page's colours while that programme is on.
  const SLOTS = [
    { id: "dawn", from: 5, to: 6, pool: "practice", name: "Easy start", line: "Short practices to do along with", sky: "#ffb79f", ink: "#2b0f05" },
    { id: "breakfast", from: 6, to: 9.5, pool: "lab", name: "The Happiness Lab at breakfast", line: "Laurie Santos on what really makes us happy", sky: "#ffd84a", ink: "#261a00" },
    { id: "talks", from: 9.5, to: 11.5, pool: "talks", name: "Short talks", line: "One good idea at a time", sky: "#86d2ff", ink: "#001c30" },
    { id: "experiments", from: 11.5, to: 13, pool: "experiments", name: "The experiments", line: "Why people do what they do, tested on camera", sky: "#4db2fb", ink: "#00182b" },
    { id: "research", from: 13, to: 17, pool: "research", name: "New findings", line: "Researchers explain their work", sky: "#5accc6", ink: "#00211f" },
    { id: "evening", from: 17, to: 21, pool: "lab", name: "The Happiness Lab", line: "Full episodes, back to back", sky: "#ff8f45", ink: "#2a0e00" },
    { id: "conversation", from: 21, to: 24, pool: "interviews", name: "In conversation", line: "Long interviews with people worth hearing", sky: "#4a3478", ink: "#f6efff" },
    { id: "late", from: 24, to: 26, pool: "research", name: "Late lectures", line: "Slow, deep and good company", sky: "#151c45", ink: "#e9edff" },
    { id: "overnight", from: 26, to: 28, pool: "lab", name: "The Happiness Lab overnight", line: "For anyone who can’t sleep", sky: "#1f2a63", ink: "#e9edff" },
    { id: "night", from: 28, to: 29, pool: "practice", name: "Wind down", line: "Quiet practices until sunrise", sky: "#3c4482", ink: "#f0f1ff" },
  ];

  // Small seeded random generator, so a shuffle can be repeated exactly.
  function random(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  function shuffle(list, seed) {
    const next = random(seed), out = list.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  // The date a moment's broadcast day began on, as local year, month, day.
  function dayOf(ms) {
    const d = new Date(ms);
    if (d.getHours() < DAY_START) d.setDate(d.getDate() - 1);
    return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate() };
  }
  const dayNumber = (day) => Math.round(Date.UTC(day.y, day.m, day.d) / 86400000);
  const shiftDay = (day, by) => {
    const d = new Date(day.y, day.m, day.d + by);
    return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate() };
  };
  // Date() normalises hour 27 to 3 am the next day and copes with clock changes.
  const hourOf = (day, hour) => new Date(day.y, day.m, day.d, Math.floor(hour), (hour % 1) * 60).getTime();

  // Of these videos, the set whose total comes closest to `room` seconds without going over.
  function bestFit(videos, room) {
    let sums = new Map([[0, []]]);
    for (const v of videos) {
      const more = new Map(sums);
      for (const [total, set] of sums) {
        const t = total + v.sec;
        if (t <= room && !more.has(t)) more.set(t, set.concat(v));
      }
      sums = more;
    }
    let best = 0;
    for (const t of sums.keys()) if (t > best) best = t;
    return sums.get(best);
  }

  const TAIL = 70 * 60; // the last stretch of a slot is packed to end close to on time

  function fill(queue, used, room) {
    const picked = [];
    const free = () => queue.filter((v) => !used.has(v.id));
    for (;;) {
      const next = free().find((v) => v.sec <= room);
      if (!next || room <= TAIL) break;
      picked.push(next);
      used.add(next.id);
      room -= next.sec;
    }
    for (const v of bestFit(free().filter((v) => v.sec <= room).slice(0, 18), room)) {
      picked.push(v);
      used.add(v.id);
      room -= v.sec;
    }
    return picked;
  }

  // Line-ups are worked out in runs of 28 days, so that each day knows what has just been shown.
  const RUN = 28;

  function create(videos) {
    const pools = {};
    for (const v of videos) (pools[v.pool] = pools[v.pool] || []).push(v);
    const runs = new Map();

    // Longest unseen first. Videos not shown yet in this run come first, in shuffled order.
    // A video with only: "night" is kept for the slot with that id.
    function queueFor(slot, seen, run) {
      const fits = (pools[slot.pool] || []).filter((v) => !v.only || v.only === slot.id);
      return shuffle(fits, hash(slot.pool + run)).sort((a, b) => (seen.get(a.id) ?? -1) - (seen.get(b.id) ?? -1));
    }

    function buildDay(day, seen, run) {
      const n = dayNumber(day), used = new Set(), items = [];
      let t = hourOf(day, DAY_START);
      for (const slot of SLOTS) {
        const queue = queueFor(slot, seen, run);
        const room = Math.floor((hourOf(day, slot.to) - t) / 1000);
        let picked = fill(queue, used, room);
        // A small pool can run dry on its second slot of the day; then allow a rerun.
        const total = picked.reduce((s, v) => s + v.sec, 0);
        if (room - total > 1800) picked = picked.concat(fill(queue, new Set(picked.map((v) => v.id)), room - total));
        for (const video of picked) {
          items.push({ video, slot, start: t, end: t + video.sec * 1000 });
          t += video.sec * 1000;
          used.add(video.id);
          seen.set(video.id, n);
        }
      }
      return { day, items };
    }

    function build(day) {
      const n = dayNumber(day), run = Math.floor(n / RUN), at = n - run * RUN;
      if (!runs.has(run)) runs.set(run, { days: [], seen: new Map() });
      const { days, seen } = runs.get(run);
      while (days.length <= at) days.push(buildDay(shiftDay(day, days.length - at), seen, run));
      return days[at];
    }

    // What is on at `ms`, what follows, and how many seconds in we are. In the short pause
    // before 5 am the next day's first programme is returned with 0 seconds.
    function at(ms, ahead = 4) {
      const today = build(dayOf(ms));
      let all = today.items;
      let i = all.findIndex((x) => ms < x.end);
      if (i < 0 || i + ahead >= all.length) {
        all = all.concat(build(shiftDay(today.day, 1)).items);
        i = all.findIndex((x) => ms < x.end);
      }
      const item = all[i];
      return { item, next: all.slice(i + 1, i + 1 + ahead), offset: Math.max(0, (ms - item.start) / 1000) };
    }

    return { build, at, dayOf, shiftDay, pools };
  }

  const api = { create, SLOTS, DAY_START };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Schedule = api;
})(typeof window !== "undefined" ? window : globalThis);
