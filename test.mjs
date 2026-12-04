// Run: node test.mjs
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";

let clock = 1_000_000_000;
let pos = 0;
let status = 200;
const sent = [];
const on = {};
const store = { "scrobble:servers": JSON.stringify([{ url: "http://lb", token: "t", queue: [] }]) };
const Player = {
  data: null,
  getProgress: () => pos,
  getDuration: () => 200_000,
  addEventListener: (type, fn) => (on[type] = fn),
};
vm.runInNewContext(readFileSync(new URL("scrobblify.js", import.meta.url), "utf8"), {
  Date: { now: () => clock },
  console: { warn() {} },
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) },
  fetch: async (url, { body }) => {
    if (status === 200) sent.push(JSON.parse(body).payload[0]);
    return { status };
  },
  Spicetify: {
    Player,
    Events: { webpackLoaded: { on: (fn) => fn() } },
    Menu: { Item: class { register() {} } },
    showNotification() {},
  },
});

function start(id, type = "track") {
  pos = 0;
  Player.data = {
    isPaused: false,
    item: { uri: `spotify:${type}:${id}`, metadata: { title: id, artist_name: "A", "artist_name:1": "B", duration: "200000" } },
  };
  on.songchange();
}
async function play(seconds, step = 1) {
  for (let s = 0; s < seconds; s += step) {
    clock += step * 1000;
    pos = (pos + step * 1000) % 200_000;
    on.onprogress();
  }
  await new Promise(setImmediate);
}
function pause(paused) {
  Player.data = { ...Player.data, isPaused: paused };
  on.onplaypause();
}
const titles = () => sent.splice(0).map((l) => l.track_metadata.track_name);

start("skipped");
await play(90);
start("full");
const startedAt = Math.floor(clock / 1000);
await play(199);
assert.equal(sent[0].listened_at, startedAt);
assert.equal(sent[0].track_metadata.artist_name, "A, B");
assert.deepEqual(titles(), ["full"], "skipped tracks don't count, full ones count once");

start("paused");
await play(60);
pause(true);
clock += 3_600_000;
pause(false);
await play(30);
assert.deepEqual(titles(), [], "paused time doesn't count");

start("repeat");
await play(390);
assert.deepEqual(titles(), ["repeat", "repeat"], "repeat-one counts each play");

start("throttled");
await play(390, 30);
assert.deepEqual(titles(), ["throttled", "throttled"], "works with throttled background timers");

start("podcast", "episode");
await play(199);
assert.deepEqual(titles(), []);

status = 503;
start("offline");
await play(199);
assert.deepEqual(titles(), []);
assert.equal(JSON.parse(store["scrobble:servers"])[0].queue.length, 1, "failed listens are persisted");
status = 200;
start("online");
await play(199);
assert.deepEqual(titles(), ["offline", "online"], "failed listens are retried in order");

console.log("ok");
