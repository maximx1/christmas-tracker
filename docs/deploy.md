# Running Christmas Tracker with Docker Compose

Everything worth keeping is one SQLite file, `christmas.db`, in the `data` volume
(`/data` inside the container). The image needs nothing else: no database server, no secrets.

All commands run from the folder that holds `compose.yaml` (e.g. `/opt/christmas-tracker`).

## Rules for whoever runs this (people and AI assistants)

- **Back up before every install, update, or config change** (see [Backups](#backups)). If there is
  already a running copy, the backup comes first; no exceptions.
- Never run `docker compose down -v`, `docker volume rm`, or `docker system prune --volumes`:
  they delete the database.
- `docker compose down` (no `-v`), `restart`, `up -d --build` are safe: the volume survives them.

## First install

### 1. Is there already a copy running? Back it up first

```bash
docker compose ps
```

If that lists an `app` service (or you're reinstalling into a folder that had one), take a backup
now and check the file exists before going on:

```bash
deploy/backup.sh /var/backups/christmas-tracker
```

If you are moving from running it with `npm run dev`, your data is in `data/christmas.db` in the old
checkout. Stop the dev server, then copy that file somewhere safe; step 5 brings it in.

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

Open `.env` and decide two things:

| You'll open it at | Set |
|---|---|
| `https://christmas.example.com` through **your own reverse proxy** on this machine | defaults are right; point the proxy at `127.0.0.1:3000` |
| `https://christmas.example.com` with the **bundled Caddy** | `APP_DOMAIN=christmas.example.com`; start with `--profile caddy` |
| `http://<server-ip>:3000` on the **home network only**, no HTTPS | `APP_BIND=0.0.0.0` and `COOKIE_SECURE=false` |

`COOKIE_SECURE=true` (the default) means the login cookie only travels over HTTPS. If you open the
site over plain `http://` with it on, sign-in will look like it works and then bounce you back to
the login page.

Port 3000 already taken? Set `APP_PORT=3001` (the outside port; the container still uses 3000).

To keep the database in a folder you can see instead of a Docker volume, set
`DATA_MOUNT=/srv/christmas-tracker/data` and make that folder owned by uid 1000:

```bash
sudo mkdir -p /srv/christmas-tracker/data && sudo chown 1000:1000 /srv/christmas-tracker/data
```

### 4. Start it

```bash
docker compose up -d --build
```

or, with the bundled HTTPS proxy:

```bash
docker compose --profile caddy up -d --build
```

Check it's healthy (give it ~20 seconds):

```bash
docker compose ps
```

```bash
curl -s http://127.0.0.1:3000/api/v1/health
```

### 5. Bring in existing data (only if you have a `christmas.db` from before)

```bash
docker compose stop app
```

```bash
docker compose run --rm -v /path/to/folder-with-old-db:/old:ro app \
  sh -c 'cp /old/christmas.db /data/christmas.db && rm -f /data/christmas.db-wal /data/christmas.db-shm'
```

```bash
docker compose start app
```

### 6. Accounts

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
deploy/backup.sh /var/backups/christmas-tracker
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
deploy/backup.sh /var/backups/christmas-tracker
```

That writes `christmas-<date>-<time>.db`, a consistent snapshot taken safely while the app is
running (SQLite `VACUUM INTO`). Don't copy the raw file out of the volume while the app runs; it may
be mid-write. With no argument it writes to `./backups` (gitignored).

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
   deploy/backup.sh /var/backups/christmas-tracker
   ```
2. Stop the app:
   ```bash
   docker compose stop app
   ```
3. Copy the snapshot in (`SNAPSHOT` = e.g. `christmas-20261220-030000.db`). The `rm` matters: leftover
   `-wal`/`-shm` files belong to the old database and SQLite would replay them onto the snapshot.
   ```bash
   docker compose run --rm -v /var/backups/christmas-tracker:/backups:ro app \
     sh -c 'cp /backups/SNAPSHOT /data/christmas.db && rm -f /data/christmas.db-wal /data/christmas.db-shm'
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

## LLM imports against the server

Point the LLM at `https://<your-domain>` as `BASE_URL` and give it [LLM-IMPORT.md](LLM-IMPORT.md) plus
a token from the Account page. The import file in `import/` stays on the machine that has it; the
LLM sends it over HTTP, so it doesn't need to be on the server.
