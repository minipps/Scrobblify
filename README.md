# Scrobblify

A [Spicetify](https://spicetify.app) extension that scrobbles what you play on Spotify to [ListenBrainz](https://listenbrainz.org), [Koito](https://github.com/gabehf/Koito), [Maloja](https://github.com/krateng/maloja) and other ListenBrainz-compatible servers. You can use several at once.

![Scrobblify settings](preview.png)

## Install

**Marketplace:** search for Scrobblify in the Extensions tab.

**Manually:** copy [`scrobblify.js`](scrobblify.js) to your Spicetify `Extensions` folder (`~/.config/spicetify/Extensions` on Linux and macOS, `%appdata%\spicetify\Extensions` on Windows), then run:

```sh
spicetify config extensions scrobblify.js
spicetify apply
```

## Set up

Click your profile picture, choose **Scrobblify settings**, and add a server:

| Service | API URL | Token |
| --- | --- | --- |
| ListenBrainz | `https://api.listenbrainz.org` | User token from your [ListenBrainz settings](https://listenbrainz.org/settings/) |
| Koito | `https://your-server/apis/listenbrainz` | API key from Koito's settings |
| Maloja | `https://your-server/apis/listenbrainz` | API key from Maloja |

For any other server, use its ListenBrainz API URL. The server must allow cross-origin (CORS) requests.

## Good to know

- A track counts once you have played half of it or 4 minutes, whichever comes first. Podcasts and ads are ignored.
- If a server is unreachable, listens are saved and sent later.
- If your server is on your local network, Spotify asks for permission the first time. Click **Allow**.
- To avoid duplicates, don't also link Spotify in your ListenBrainz account.
- Tokens are stored unencrypted in Spotify's local storage, where other extensions can read them.

## Development

Everything is in `scrobblify.js`, with no build step. Run the tests with `node test.mjs`.

## License

[GPL-3.0](LICENSE)
