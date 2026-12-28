# Conn server

An optional server that you run yourself. Conn works without it. It does three things:

- It connects a paired phone to your computer when they are on different networks.
- It passes a webhook from another service, such as GitHub, to the teammate on your computer that waits for it.
- It signs people in to Google apps, Gmail and GitHub in Conn's Marketplace. Google and GitHub require a registered client with a secret, and the secret stays on this server.

It does not run agents, store chats, or keep accounts. The computer must be on with Conn open, because the chats live there.

## What the server can see

| | The server sees | The server does not see |
| --- | --- | --- |
| Phone link | The network addresses of the phone and the computer, when they talk, and how much | Chats, names, photos, and the pairing token. The phone and the computer encrypt them with a key the server never gets. |
| Webhooks | What the other service sends, as it passes it on, and the address it was sent to | The signing secret, and what the teammate does with it. |
| Google and GitHub sign-in | The sign-in code, and the access and refresh tokens, as it passes them between Conn and the provider | Your files, mail, calendar and code. Conn talks to Google and GitHub directly for those. |

The server writes none of this to its log. It counts what each network address has open, to limit it. On your own machine that count is in memory only. On Cloudflare it is in the Worker's storage, as a list of open connections under a scrambled form of the address, and each entry goes when its connection closes.

## Run it on Cloudflare

This is how `https://api.useconn.dev` runs. It needs a Cloudflare account and no machine. The free plan is enough for a small group: each computer has a room of its own that sleeps while nobody talks. Set an access key too, unless you mean to run it for everyone. See [Limit who can use it](#limit-who-can-use-it).

1. In `wrangler.jsonc`, change `api.useconn.dev` to a name on a domain in your account. Without a domain, delete the `routes` line and set `workers_dev` to `true`.
2. In this folder, sign in and publish:

	```sh
	npx wrangler login
	npx wrangler deploy
	```

3. Check it. The answer is `{"ok":true}`.

	```sh
	curl https://conn.example.com/health
	```

The settings that go in `.env` below are secrets here. Set each with `npx wrangler secret put <NAME>`, which asks for the value: `CONN_SERVER_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. A change takes effect at once.

`worker.mjs` is this version of the server, and `index.js` is the one that runs on a machine. Both follow `wire.js`.

## Run it on your own machine

You need a machine with a public address, Docker with Compose, and a domain name that points at the machine. Ports 80 and 443 must be open and free.

1. Get the code and create the settings file:

	```sh
	git clone https://github.com/umarbashirr/Conn.git
	cd Conn/server
	cp .env.example .env
	```

2. Set `DOMAIN` in `.env` to your domain name, such as `conn.example.com`.
3. Start the server:

	```sh
	docker compose up -d
	```

4. Check it with your own domain name. The answer is `{"ok":true}`.

	```sh
	curl https://conn.example.com/health
	```

Caddy gets the HTTPS certificate on the first start and renews it. The first check can fail for a minute while it does.

## Use it in Conn

1. Open **Settings > Phone** and find **Away from home**.
2. Enter the address, such as `https://conn.example.com`.
3. Enter the access key if the server has one.
4. Turn on **Reach this computer from any network**. The line under it says **Ready** when the computer is connected.
5. Update the phone app. A phone that is already paired learns the address the next time it connects on the computer's own network. A phone that is not paired scans the code.

To ship builds of Conn that already know the address, set `CONN_SERVER_URL` when you package them. See [CONTRIBUTING.md](../CONTRIBUTING.md#build-with-a-conn-server-address). The switch stays off until each person turns it on.

## Limit who can use it

Without an access key, anyone who finds the address can use the server: their computers take up its rooms, and on Cloudflare their traffic counts toward your plan. They cannot read your chats or reach your computer. The server prints a warning when it starts without a key. On Cloudflare, `npx wrangler tail` shows it with the first request.

To keep the server to people you choose, make a key:

```sh
openssl rand -hex 24
```

On Cloudflare, set it with `npx wrangler secret put CONN_SERVER_KEY`. On your own machine, set it as `CONN_SERVER_KEY` in `.env` and run `docker compose up -d` again. Then give the key to those people. Conn on the computer sends the key. The phone does not need it.

## Set up Google sign-in

Skip this section if you only want the phone link.

1. Create a project in the [Google Cloud console](https://console.cloud.google.com/).
2. Enable these APIs in the project:
	- `drivemcp.googleapis.com`, `calendarmcp.googleapis.com`, `docsmcp.googleapis.com`, `sheetsmcp.googleapis.com`, and `slidesmcp.googleapis.com`
	- `drive.googleapis.com`, `calendar-json.googleapis.com`, `docs.googleapis.com`, `sheets.googleapis.com`, `slides.googleapis.com`, and `gmail.googleapis.com`
3. Set up the OAuth consent screen. Add the scopes listed for the Google apps in [`src/shared/mcp-gallery.js`](../src/shared/mcp-gallery.js), and `gmail.readonly` for Gmail.
4. Create an OAuth client of type **Desktop app**. Select **Use this client for an AI-powered agent**.
5. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to the client's ID and secret, as secrets on Cloudflare or in `.env` on your own machine.
6. On your own machine, run `docker compose up -d` again. Either way, `https://conn.example.com/v1/connect` then lists `google`.

If the consent screen's audience is **External**, only the test users you list can sign in until Google verifies the app. Restricted scopes also need Google's review.

## Set up GitHub sign-in

Without this, people connect GitHub with the `gh` CLI's sign-in or a pasted token.

1. [Register an OAuth app](https://github.com/settings/applications/new) on GitHub.
2. Set its redirect URI to `http://127.0.0.1/mcp/oauth`. GitHub accepts any port on that address.
3. Leave **Expire user access tokens** on. Conn needs the refresh token that comes with it.
4. Generate a client secret, then set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` the same way as for Google. `/v1/connect` then lists `github`.

## Update it

On Cloudflare, `git pull` and `npx wrangler deploy`. On your own machine:

```sh
git pull
docker compose up -d --build
```

Computers reconnect by themselves after the restart.

## Limits

- On your own machine, the server is one process and keeps its connections in memory. Do not run two copies behind one address.
- One phone is linked to a computer at a time.
- One network address can hold 100 connections, and one server 10,000 computers. An IPv6 network (a /64) counts as one address. The numbers are in `wire.js`.
- The computer must be on, awake, and running Conn.
