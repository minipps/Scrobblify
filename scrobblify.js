// NAME: Scrobblify
// DESCRIPTION: Scrobble to ListenBrainz, Koito, Maloja and other ListenBrainz-compatible servers.

Spicetify.Events.webpackLoaded.on(() => {
  const KEY = "scrobble:servers";
  // [{ url, token, maloja?, queue: [listen] }]
  let servers = JSON.parse(localStorage.getItem(KEY) ?? "[]");
  const save = () => localStorage.setItem(KEY, JSON.stringify(servers));

  // --- Submitting ---
  // Uses fetch, not Spicetify.CosmosAsync: that one sends tokens through a third-party CORS proxy.

  const malojaTest = (root, token) => fetch(`${root}/apis/mlj_1/test?key=${encodeURIComponent(token)}`);

  async function send({ url, token, maloja }, listen) {
    if (!maloja) {
      const res = await fetch(`${url}/1/submit-listens`, {
        method: "POST",
        headers: { Authorization: `Token ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ listen_type: "single", payload: [listen] }),
      });
      return res.status;
    }
    // Maloja rejects CORS preflights, so its ListenBrainz API is unreachable from here. Its native API
    // takes a plain form post, but the response is unreadable: check the server and key first.
    const { status } = await malojaTest(maloja, token);
    if (status !== 200) return status;
    const { artist_name, track_name, release_name, additional_info: info } = listen.track_metadata;
    const fields = [
      ["key", token],
      ...(info.artist_names ?? [artist_name]).map((name) => ["artist", name]),
      ["title", track_name],
      ["album", release_name],
      ["length", Math.round(info.duration_ms / 1000)],
      ["time", listen.listened_at],
    ];
    await fetch(`${maloja}/apis/mlj_1/newscrobble`, {
      method: "POST",
      mode: "no-cors",
      body: new URLSearchParams(fields.filter(([, value]) => value)),
    });
    return 200;
  }

  // Unsent listens stay queued and are retried on the next scrobble or restart.
  const flushing = new Set();
  async function flush(server) {
    if (flushing.has(server)) return;
    flushing.add(server);
    try {
      while (server.queue.length) {
        const listen = server.queue[0];
        const status = await send(server, listen);
        if (status === 401 || status === 403) Spicetify.showNotification(`Scrobblify: ${server.url} rejected the token`, true);
        // 400 and 409 (duplicate) will never succeed, so drop those instead of blocking the queue.
        if (status === 400 || status === 409) console.warn("[scrobble] dropped", status, listen);
        else if (status < 200 || status > 299) throw new Error(`HTTP ${status}`);
        server.queue = server.queue.filter((l) => l !== listen);
        save();
      }
    } catch (err) {
      console.warn("[scrobble] will retry", server.url, err);
    } finally {
      flushing.delete(server);
    }
  }

  function scrobble({ uri, meta, duration, start }) {
    const artists = [meta.artist_name];
    for (let i = 1; meta[`artist_name:${i}`]; i++) artists.push(meta[`artist_name:${i}`]);
    const link = uri.startsWith("spotify:track:") ? `https://open.spotify.com/track/${uri.split(":")[2]}` : undefined;
    const listen = {
      listened_at: Math.floor(start / 1000),
      track_metadata: {
        artist_name: artists.join(", "),
        track_name: meta.title,
        release_name: meta.album_title || undefined,
        additional_info: {
          media_player: "Spotify",
          submission_client: "Scrobblify",
          music_service: link && "spotify.com",
          origin_url: link,
          spotify_id: link,
          artist_names: artists,
          duration_ms: duration,
        },
      },
    };
    for (const server of servers) server.queue.push(listen);
    save();
    servers.forEach(flush);
  }

  // --- Tracking ---

  let cur = null;
  function tick() {
    const now = Date.now();
    const { item, isPaused } = Spicetify.Player.data ?? {};
    const pos = item ? Spicetify.Player.getProgress() : 0;
    const gap = cur ? now - cur.tick : 0;

    if (cur?.playing) {
      // Capped so that suspending the computer mid-song doesn't count as listening.
      cur.played += Math.min(gap, 60_000);
      // ListenBrainz's rule: half the track or 4 minutes, whichever comes first.
      if (!cur.done && cur.played >= Math.min(cur.duration / 2, 240_000)) {
        cur.done = true;
        scrobble(cur);
      }
    }

    // Repeat-one doesn't fire songchange: spot it by the position jumping back to the start.
    const repeated = cur?.done && pos < cur.pos && pos <= gap + 2000;
    if (cur?.uri !== item?.uri || repeated) {
      const meta = item?.metadata;
      cur = item && {
        uri: item.uri,
        meta,
        duration: Number(meta?.duration) || Spicetify.Player.getDuration(),
        played: 0,
        // Never scrobble podcasts, ads or untagged local files.
        done: !/^spotify:(track|local):/.test(item.uri) || !meta?.title || !meta.artist_name,
      };
    }
    if (!cur) return;
    cur.tick = now;
    cur.pos = pos;
    cur.playing = !isPaused;
    if (cur.playing) cur.start ??= now;
  }
  for (const event of ["songchange", "onplaypause", "onprogress"]) Spicetify.Player.addEventListener(event, tick);

  // --- Settings ---

  async function connect(input, token) {
    const url = input.replace(/\/+$/, "").replace(/\/1$/, "");
    const rejected = new Error(`${url} rejected the token.`);
    const res = await fetch(`${url}/1/validate-token`, { headers: { Authorization: `Token ${token}` } }).catch(() => null);
    const body = await res?.json().catch(() => null);
    if (body?.valid) return { url, token, maloja: undefined };
    if (res?.status === 401 || body?.valid === false) throw rejected;

    const maloja = url.match(/^(.+)\/apis\//)?.[1];
    const test = maloja && (await malojaTest(maloja, token).catch(() => null));
    if (test?.status === 403) throw rejected;
    if (test?.ok) return { url, token, maloja };
    throw new Error(`No ListenBrainz API reachable at ${url}.`);
  }

  function openSettings() {
    const form = document.createElement("form");
    form.className = "scrobble-settings";
    form.innerHTML = `
      <style>
        .scrobble-settings p { margin: 0 0 1.5rem; }
        .scrobble-settings fieldset { border: 0; padding: 0; margin: 0 0 1.5rem; }
        .scrobble-settings legend { font-weight: 700; }
        .scrobble-settings label { display: block; margin-top: .75rem; }
        .scrobble-settings input { box-sizing: border-box; width: 100%; padding: .75rem; font: inherit; color: var(--spice-text); background: var(--spice-main); border: 1px solid var(--spice-subtext); border-radius: 4px; }
        .scrobble-settings button { padding: .75rem 2rem; font: inherit; font-weight: 700; color: var(--spice-main); background: var(--spice-button); border: 0; border-radius: 2rem; cursor: pointer; }
        .scrobble-settings :focus-visible { outline: 3px solid var(--spice-text); outline-offset: 2px; }
      </style>
      <p id="scrobble-help">ListenBrainz: https://api.listenbrainz.org<br>Koito or Maloja: https://your-server/apis/listenbrainz<br>Clear a URL to remove that server.</p>
      ${[...servers, null]
        .map(
          (server, i) => `<fieldset>
            <legend>${server ? `Server ${i + 1}` : "Add a server"}</legend>
            <label for="scrobble-url-${i}">API URL</label>
            <input id="scrobble-url-${i}" name="url" type="url" autocomplete="off" spellcheck="false" aria-describedby="scrobble-help">
            <label for="scrobble-token-${i}">User token or API key</label>
            <input id="scrobble-token-${i}" name="token" type="password" autocomplete="off">
          </fieldset>`,
        )
        .join("")}
      <p role="status"></p>
      <button type="submit">Save</button>`;

    const inputs = (name) => [...form.querySelectorAll(`[name=${name}]`)];
    servers.forEach((server, i) => {
      inputs("url")[i].value = server.url;
      inputs("token")[i].value = server.token;
    });

    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = form.querySelector("button");
      const status = form.querySelector("[role=status]");
      button.disabled = true;
      status.textContent = "Connecting… If Spotify asks for local network access, allow it.";
      try {
        const tokens = inputs("token").map((el) => el.value.trim());
        const configs = await Promise.all(inputs("url").map((el, i) => el.value.trim() && connect(el.value.trim(), tokens[i])));
        servers.forEach((server, i) => configs[i] || (server.queue = []));
        servers = configs.map((config, i) => config && Object.assign(servers[i] ?? { queue: [] }, config)).filter(Boolean);
        save();
        servers.forEach(flush);
        Spicetify.PopupModal.hide();
        Spicetify.showNotification("Scrobblify settings saved");
      } catch (err) {
        status.textContent = err.message;
      } finally {
        button.disabled = false;
      }
    };
    Spicetify.PopupModal.display({ title: "Scrobblify settings", content: form, isLarge: true });
  }
  new Spicetify.Menu.Item("Scrobblify settings", false, openSettings).register();

  servers.forEach(flush);
});
