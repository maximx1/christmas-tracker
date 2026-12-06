# Running Christmas Tracker with Docker Compose behind nginx

The setup: the app runs in Docker, listening only on `127.0.0.1:3000`; nginx on the same machine
serves the site over HTTPS and forwards to it. Docker restarts it after a crash or a reboot.

Everything worth keeping is one SQLite file, **`./data/christmas.db`, next to `compose.yaml`**.
No database server, no secrets.

All commands run from the folder that holds `compose.yaml` (e.g. `/opt/christmas-tracker`).

## Rules for whoever runs this (people and AI assistants)

- **Back up before every install, update, or config change** (see [Backups](#backups)). If a copy is
  already running, the backup comes first; no exceptions.
- Never delete or move `./data` while the app runs, and never `rm -rf` it to "start fresh" without a backup.
- `docker compose down`, `restart`, `up -d --build` are safe: they don't touch `./data`.

## First install

### 1. Is there already a copy running? Back it up first

```bash
docker compose ps
```

If that lists an `app` service, take a backup now and check the file exists before going on:

```bash
deploy/backup.sh
```

If you are moving from running it with `npm run dev`, your data is in `data/christmas.db` in that
checkout. Stop the dev server and copy that file somewhere safe; step 4 brings it in.

### 2. Get the code

```bash
git clone <repo-url> /opt/christmas-tracker
```

```bash
cd /opt/christmas-tracker
```

### 3. Settings

```bash
cp .env.docker.example .env
```

Set `APP_UID` and `APP_GID` in `.env` to the user that will own `./data` (usually yours):

```bash
id -u && id -g
```

Everything else in `.env` is already right for nginx on this machine serving HTTPS:

| setting | value | why |
|---|---|---|
| `APP_BIND` | `127.0.0.1` | only nginx (on this machine) can reach the app; nothing else on the network can |
| `COOKIE_SECURE` | `true` | the login cookie only travels over HTTPS, which nginx provides |
| `APP_PORT` | `3000` | the port nginx forwards to; change it if 3000 is taken |

Only change `COOKIE_SECURE` to `false` if the site is served over plain `http://` with no certificate.
With it `true` over http, signing in looks like it worked and then sends you straight back to the
login page.

### 4. The data folder

Create it as the user from step 3 **before** the first start (if Docker creates it, it's owned by
root and the app can't write to it):

```bash
mkdir -p data
```

Bringing in an existing database? Copy it in now, and make sure no `-wal`/`-shm` files from another
database are left next to it:

```bash
cp /path/to/old/christmas.db data/christmas.db && rm -f data/christmas.db-wal data/christmas.db-shm
```

### 5. Start it

```bash
docker compose up -d --build
```

Give it ~20 seconds, then check it's `healthy`:

```bash
docker compose ps
```

```bash
curl -s http://127.0.0.1:3000/api/v1/health
```

### 6. nginx

Add a site that forwards to `127.0.0.1:3000`, alongside your others:

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name christmas.example.com;
    # ssl_certificate / ssl_certificate_key as for your other sites

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Bulk imports from an LLM are small JSON, but leave room above nginx's 1 MB default.
        client_max_body_size 2m;
    }
}
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

`127.0.0.1` works because nginx runs on the host. If your nginx runs in its own Docker container
instead, attach the `app` service to that container's network and use `proxy_pass http://app:3000;`.

### 7. Accounts

Open the site and use **Create an account** for each family member. Once everyone has one, set
`ALLOW_SIGNUP=false` in `.env` and apply it:

```bash
docker compose up -d
```

Admin commands run inside the container:

```bash
docker compose exec app node server/cli.ts list-users
```

```bash
docker compose exec app node server/cli.ts reset-password <username> <new-password>
```

```bash
docker compose exec app node server/cli.ts create-user <username> "<Display Name>" <password>
```

## Updating later

Back up, then pull and rebuild. Database changes are applied automatically when the new version starts.

```bash
deploy/backup.sh
```

```bash
git pull
```

```bash
docker compose up -d --build
```

If it doesn't come up healthy, `docker compose logs --tail 100 app` says why.

## Backups

```bash
deploy/backup.sh
```

That writes `backups/christmas-<date>-<time>.db` (next to `compose.yaml`, gitignored), a consistent
snapshot taken safely while the app runs (SQLite `VACUUM INTO`). Give it a folder to write elsewhere,
e.g. `deploy/backup.sh /var/backups/christmas-tracker`. Don't just `cp data/christmas.db` while the
app runs: it may be mid-write, and recent changes can still be in the `-wal` file.

Nightly with systemd: `/etc/systemd/system/christmas-backup.service`

```ini
[Unit]
Description=Back up Christmas Tracker

[Service]
Type=oneshot
WorkingDirectory=/opt/christmas-tracker
ExecStart=/opt/christmas-tracker/deploy/backup.sh /var/backups/christmas-tracker
```

and `/etc/systemd/system/christmas-backup.timer`

```ini
[Unit]
Description=Nightly Christmas Tracker backup

[Timer]
OnCalendar=daily
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
sudo systemctl enable --now christmas-backup.timer
```

Snapshots pile up; prune old ones however you prune other backups, and copy them off the server if
it's the only place they exist.

## Restoring a backup

This **replaces everything** in the live database with the snapshot. AI assistants: only do this when
the owner asked for a restore in this conversation and named the snapshot.

1. Save what's there now (the way back if this was a mistake):
   ```bash
   deploy/backup.sh
   ```
2. Stop the app:
   ```bash
   docker compose stop app
   ```
3. Copy the snapshot in (`SNAPSHOT` = e.g. `backups/christmas-20261220-030000.db`). The `rm` matters:
   leftover `-wal`/`-shm` files belong to the old database and SQLite would replay them onto the snapshot.
   ```bash
   cp SNAPSHOT data/christmas.db && rm -f data/christmas.db-wal data/christmas.db-shm
   ```
4. Start it and check it's healthy:
   ```bash
   docker compose start app
   ```

## Looking at what it's doing

```bash
docker compose logs -f app
```

```bash
docker compose ps
```

| What goes wrong | What happens |
|---|---|
| The server process crashes | Docker starts it again (`restart: unless-stopped`) |
| The machine reboots | Docker starts on boot (if the Docker service is enabled) and brings it back |
| Running but stuck, no longer answering | The health check turns `unhealthy`; `docker compose --profile autoheal up -d` adds a watcher that restarts it |
| `SQLITE_CANTOPEN` / permission denied on start | `./data` isn't owned by `APP_UID`:`APP_GID`; fix with `sudo chown -R <uid>:<gid> data` |

## LLM imports against the server

Point the LLM at `https://christmas.example.com` as `BASE_URL` and give it [LLM-IMPORT.md](LLM-IMPORT.md)
plus a token from the Account page. The import file in `import/` stays on the machine that has it; the
LLM sends it over HTTP, so it doesn't need to be on the server.
