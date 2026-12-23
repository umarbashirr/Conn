# Conn server

An optional server that you run yourself. Conn works without it. It does two things:

- It connects a paired phone to your computer when they are on different networks.
- It signs people in to Google apps in Conn's Marketplace. Google requires a registered client with a secret, and the secret stays on this server.

It does not run agents, store chats, or keep accounts. The computer must be on with Conn open, because the chats live there.

## What the server can see

| | The server sees | The server does not see |
| --- | --- | --- |
| Phone link | The network addresses of the phone and the computer, when they talk, and how much | Chats, names, photos, and the pairing token. The phone and the computer encrypt them with a key the server never gets. |
| Google sign-in | The sign-in code, and the access and refresh tokens, as it passes them between Conn and Google | Your files and calendar. Conn talks to Google directly for those. |

The server writes none of this to disk or to its log. It holds network addresses in memory to limit how often each one may connect.

## Run it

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

Without an access key, any Conn can use the server. To keep it to people you choose, make a key:

```sh
openssl rand -hex 24
```

Set it as `CONN_SERVER_KEY` in `.env`, run `docker compose up -d` again, and give the key to those people. Conn on the computer sends the key. The phone does not need it.

## Set up Google sign-in

Skip this section if you only want the phone link.

1. Create a project in the [Google Cloud console](https://console.cloud.google.com/).
2. Enable these APIs in the project:
	- `drivemcp.googleapis.com`, `calendarmcp.googleapis.com`, `docsmcp.googleapis.com`, `sheetsmcp.googleapis.com`, and `slidesmcp.googleapis.com`
	- `drive.googleapis.com`, `calendar-json.googleapis.com`, `docs.googleapis.com`, `sheets.googleapis.com`, and `slides.googleapis.com`
3. Set up the OAuth consent screen. Add the scopes listed for the Google apps in [`src/shared/mcp-gallery.js`](../src/shared/mcp-gallery.js).
4. Create an OAuth client of type **Desktop app**. Select **Use this client for an AI-powered agent**.
5. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env` to the client's ID and secret.
6. Run `docker compose up -d` again. `docker compose logs conn` then says `Sign-ins: google`.

If the consent screen's audience is **External**, only the test users you list can sign in until Google verifies the app. Restricted scopes also need Google's review.

## Update it

```sh
git pull
docker compose up -d --build
```

Computers reconnect by themselves after the restart.

## Limits

- The server is one process and keeps its connections in memory. Do not run two copies behind one address.
- One phone is linked to a computer at a time.
- The computer must be on, awake, and running Conn.
