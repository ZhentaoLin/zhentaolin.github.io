(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const HOUR = 3600000;

  /* ---------- Things remembered in this browser ---------- */
  const memory = {
    get(key, otherwise) { try { return JSON.parse(localStorage.getItem("happiness." + key)) ?? otherwise; } catch { return otherwise; } },
    set(key, value) { try { localStorage.setItem("happiness." + key, JSON.stringify(value)); } catch { /* private window: nothing is remembered */ } },
  };
  // Videos that refused to play here, by id, with when. They get another chance after a week.
  const refused = memory.get("refused", {});
  for (const id in refused) if (Date.now() - refused[id] > 7 * 24 * HOUR) delete refused[id];

  const channel = Schedule.create(window.VIDEOS);
  const TRY_AT = location.hostname === "localhost" && new URLSearchParams(location.search).get("at"); // for testing a time of day
  const skew = TRY_AT ? new Date(TRY_AT).getTime() - Date.now() : 0;
  const now = () => Date.now() + skew;

  /* ---------- Words for times ---------- */
  const clockTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const minutes = (sec) => {
    const m = Math.max(1, Math.round(sec / 60));
    return m < 60 ? m + " min" : Math.floor(m / 60) + " hr" + (m % 60 ? " " + (m % 60) + " min" : "");
  };
  const who = (v) => [v.speaker, v.channel].filter((x, i, all) => x && all.indexOf(x) === i).join(", ");
  const el = (tag, props, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
  };

  /* ---------- What is playing ----------
     current: { video, start, chosen } where start is its place in the schedule (0 if none)
     and chosen is true when the viewer picked it, so it is not following the clock. */
  let player = null, ready = false, current = null, soundOn = false, started = false, misses = 0;
  const LATE = 180;        // this close to a programme's start, play it from the top
  const LET_FINISH = 600;  // a programme running late because of ads may finish if this little is left

  function play(video, from, start, chosen) {
    current = { video, start, chosen };
    if (ready) player.loadVideoById({ videoId: video.id, startSeconds: Math.floor(from) });
    paint();
  }

  // Join whatever the schedule says is on now.
  function tuneIn() {
    const { item, offset } = channel.at(now());
    if (refused[item.video.id]) return standIn(item);
    play(item.video, offset < LATE ? 0 : offset, item.start, false);
  }

  // Something else from the same programme, when a video will not play here.
  function standIn(item) {
    const left = (item.end - now()) / 1000;
    const options = channel.pools[item.slot.pool].filter((v) => !refused[v.id]);
    if (!options.length || misses > 8) {
      // Nothing plays at all, so the videos aren't to blame: don't hold it against them.
      for (const id in refused) delete refused[id];
      memory.set("refused", refused);
      say("YouTube isn’t playing videos here right now. Try reloading the page.");
      return;
    }
    options.sort((a, b) => Math.abs(a.sec - left) - Math.abs(b.sec - left));
    play(options[0], 0, item.start, false);
  }

  function ended() {
    const { item, next } = channel.at(now());
    // Ended a little before its slot does: go straight on to the next programme.
    const early = !current.chosen && item.start === current.start;
    if (early && next[0]) {
      if (refused[next[0].video.id]) return standIn(next[0]);
      return play(next[0].video, 0, next[0].start, false);
    }
    tuneIn();
  }

  function failed(event) {
    // 5, 100, 101 and 150 are about the video; 153 is about the page and would hit every video.
    if (event.data === 153) return say("YouTube can’t tell which page this is. A privacy extension may be hiding it. Turn it off for this page and reload.");
    if (!current) return;
    misses++;
    refused[current.video.id] = Date.now();
    memory.set("refused", refused);
    const { item } = channel.at(now());
    if (current.chosen) {
      say("That one can’t be played here, so you’re back on the channel.");
      tuneIn();
    } else standIn(item);
  }

  // How the player compares with the clock: "live", "behind" or "chosen".
  function standing() {
    if (!current) return "live";
    if (current.chosen) return "chosen";
    const { item, offset } = channel.at(now());
    if (item.start !== current.start) return current.start > item.start || offset < LATE ? "live" : "behind";
    if (item.video.id !== current.video.id || !started) return "live";
    return offset - player.getCurrentTime() > LATE + 60 ? "behind" : "live";
  }

  /* ---------- The YouTube player ---------- */
  window.onYouTubeIframeAPIReady = function () {
    const { item, offset } = channel.at(now());
    const stand = refused[item.video.id];
    current = { video: item.video, start: item.start, chosen: false };
    player = new YT.Player("player", {
      width: "100%", height: "100%",
      videoId: item.video.id,
      playerVars: { autoplay: 1, mute: 1, playsinline: 1, rel: 0, start: offset < LATE ? 0 : Math.floor(offset), origin: location.origin },
      events: {
        onReady() {
          ready = true;
          if (stand) standIn(item); else player.playVideo();
          paint();
        },
        onStateChange(e) {
          if (e.data === YT.PlayerState.PLAYING) { started = true; misses = 0; if (waiting) say(""); }
          if (e.data === YT.PlayerState.ENDED) ended();
          paint();
        },
        onAutoplayBlocked() { say("Your browser is waiting for you. Press play to start the channel.", true); },
        onError: failed,
      },
    });
  };
  function loadPlayer() {
    const script = el("script", { src: "https://www.youtube.com/iframe_api", async: true });
    script.onerror = () => say("YouTube didn’t load. Check your connection, or an ad blocker, and reload.");
    document.head.append(script);
  }
  // YouTube only allows playing by itself when the page is actually being looked at.
  if (document.visibilityState === "visible") loadPlayer();
  else document.addEventListener("visibilitychange", loadPlayer, { once: true });

  /* ---------- Sound: browsers only allow it after a click or a key ---------- */
  function setSound(on) {
    soundOn = on;
    memory.set("sound", on);
    if (ready) { if (on) { player.unMute(); if (player.getVolume() < 5) player.setVolume(80); player.playVideo(); } else player.mute(); }
    paint();
  }
  if (memory.get("sound", false)) {
    const wake = (e) => {
      removeEventListener("pointerdown", wake); removeEventListener("keydown", wake);
      if (!e.target.closest?.("#sound")) setSound(true);
    };
    addEventListener("pointerdown", wake); addEventListener("keydown", wake);
  }

  /* ---------- Drawing ---------- */
  let shownSky = "", shownNext = "", shownGuide = "", guideDay = 0, showEarlier = false;
  let waiting = false, quiet = 0; // waiting: the notice goes as soon as something plays
  function say(text, untilPlaying = false) {
    waiting = untilPlaying;
    $("notice").textContent = text;
    clearTimeout(quiet);
    if (text && !untilPlaying) quiet = setTimeout(say, 20000, "");
  }

  function paint() {
    const t = now(), { item, next } = channel.at(t);
    const video = current ? current.video : item.video;
    const where = standing(), slot = item.slot;

    if (shownSky !== slot.id) {
      shownSky = slot.id;
      document.documentElement.style.setProperty("--sky", slot.sky);
      document.documentElement.style.setProperty("--ink", slot.ink);
    }
    $("clock").textContent = clockTime(t);
    $("state").textContent = where === "chosen" ? "You picked this one" : where === "behind" ? "Playing a little behind the channel" : "On now: " + slot.name;
    $("title").textContent = video.title;
    $("who").textContent = who(video);

    const pos = started && player.getCurrentTime ? player.getCurrentTime() : (t - item.start) / 1000;
    const done = Math.min(100, Math.max(0, (pos / video.sec) * 100));
    $("bar").firstElementChild.style.width = done + "%";
    $("bar").setAttribute("aria-valuenow", Math.round(done));
    $("times").textContent = where === "live" && current && current.start === item.start && item.video.id === video.id
      ? clockTime(item.start) + " to " + clockTime(item.end)
      : minutes(Math.max(0, video.sec - pos)) + " left of " + minutes(video.sec);

    $("sound").textContent = soundOn ? "Mute" : "Turn on sound";
    $("sound").classList.toggle("main", !soundOn);
    $("live").hidden = where === "live";
    $("restart").hidden = pos < 60;

    const nextKey = next.map((x) => x.start).join();
    if (shownNext !== nextKey) {
      shownNext = nextKey;
      $("upnext").replaceChildren(...next.slice(0, 3).map((x) => el("li", {}, el("time", { textContent: clockTime(x.start) }), el("span", { textContent: x.video.title }))));
    }
    placeSun(t);
    paintGuide(item);
  }

  function paintStrip() {
    const total = 24;
    $("strip").replaceChildren(...Schedule.SLOTS.map((s) => {
      const b = el("button", { type: "button", title: s.name });
      b.setAttribute("aria-label", "Go to " + s.name + " in the guide");
      b.style.flexGrow = s.to - s.from;
      b.style.background = s.sky;
      b.onclick = () => {
        if (!$("slot-" + s.id)) { showEarlier = true; shownGuide = ""; paint(); }
        $("slot-" + s.id)?.scrollIntoView({ block: "start" });
      };
      return b;
    }), el("b", {}));
    $("hours").replaceChildren(...[5, 9, 13, 17, 21, 25].map((h) => {
      const s = el("span", { textContent: new Date(2026, 0, 1, h).toLocaleTimeString([], { hour: "numeric" }) });
      s.style.left = ((h - Schedule.DAY_START) / total) * 100 + "%";
      return s;
    }));
  }
  function placeSun(t) {
    const d = new Date(t), h = (d.getHours() + d.getMinutes() / 60 - Schedule.DAY_START + 24) % 24, sun = $("strip").lastElementChild;
    sun.style.left = (h / 24) * 100 + "%";
    sun.className = h < 15 ? "" : "moon";
  }

  function paintGuide(item) {
    const today = channel.dayOf(now()), key = [guideDay, showEarlier, item.start, current && current.chosen && current.video.id].join();
    if (shownGuide === key) return;
    shownGuide = key;
    const day = channel.build(channel.shiftDay(today, guideDay));
    const hide = guideDay === 0 && !showEarlier;
    $("earlier").hidden = guideDay !== 0 || showEarlier || day.items[0].start === item.start;
    $("slots").replaceChildren(...Schedule.SLOTS.flatMap((slot) => {
      const items = day.items.filter((x) => x.slot === slot);
      const shown = hide ? items.filter((x) => x.end > now()) : items;
      if (!shown.length) return [];
      const box = el("article", { className: "slot", id: "slot-" + slot.id },
        el("div", {},
          el("p", { textContent: clockTime(items[0].start) + " to " + clockTime(items[items.length - 1].end) }),
          el("h3", { textContent: slot.name }),
          el("p", { textContent: slot.line })),
        el("ol", {}, ...shown.map((x) => {
          const row = el("button", { type: "button", className: "row" + (x.end <= now() ? " past" : ""), title: "Play this now" },
            el("time", { textContent: clockTime(x.start) }),
            el("span", {}, el("strong", { textContent: x.video.title }), who(x.video)),
            el("span", { className: "len", textContent: x.start === item.start ? "On now" : minutes(x.video.sec) }));
          if (x.start === item.start) row.setAttribute("aria-current", "true");
          row.onclick = () => {
            if (x.start === item.start) tuneIn(); else play(x.video, 0, 0, true);
            $("screen").scrollIntoView({ block: "center" });
          };
          return el("li", {}, row);
        })));
      box.style.setProperty("--s", slot.sky);
      box.style.setProperty("--i", slot.ink);
      return [box];
    }));
  }

  /* ---------- Buttons ---------- */
  $("sound").onclick = () => setSound(!soundOn);
  $("live").onclick = tuneIn;
  $("restart").onclick = () => { if (ready) { player.seekTo(0, true); player.playVideo(); } setTimeout(paint, 300); };
  $("big").onclick = () => (document.fullscreenElement ? document.exitFullscreen() : $("stage").requestFullscreen().catch(() => say("This browser can’t fill the screen from here. Use the player’s own full-screen button.")));
  $("big").hidden = !document.fullscreenEnabled;
  document.addEventListener("fullscreenchange", () => { $("big").textContent = document.fullscreenElement ? "Leave full screen" : "Fill the screen"; });
  $("earlier").onclick = () => { showEarlier = true; paint(); };
  $("tabs").onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    guideDay = +b.dataset.day;
    for (const x of $("tabs").children) x.setAttribute("aria-pressed", x === b);
    paint();
  };

  /* ---------- Once a second ---------- */
  function tick() {
    // The schedule has moved on. Let a late programme finish if it is nearly over, else catch up.
    if (ready && started && current && !current.chosen) {
      const { item } = channel.at(now());
      const left = current.video.sec - player.getCurrentTime();
      if (item.start > current.start && left > LET_FINISH && player.getPlayerState() === YT.PlayerState.PLAYING) tuneIn();
    }
    paint();
  }
  paintStrip();
  paint();
  setInterval(tick, 1000);
})();
