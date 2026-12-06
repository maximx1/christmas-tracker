# Christmas Tracker 🎄

Who got what, and how much it cost. Mobile-first, one Node process, one SQLite file.

- Lists (e.g. "Christmas 2026") with people and the gifts bought for them
- Per-person and overall totals (item count, dollars, TBD count)
- Accounts, shared lists with **owner / editor / viewer** roles
- An account can be linked to a person on a list; gifts marked *hidden from recipient* are invisible
  to that account (and left out of the totals it sees) while everyone else on the list sees them
- API tokens for bots / LLMs, with optional read-only and single-list scope
- It snows. Sometimes.

## Install on a server (Docker Compose, behind nginx)

**Back up first** if a copy is already running: `deploy/backup.sh`.

```bash
cp .env.docker.example .env
```

```bash
mkdir -p data
```

```bash
docker compose up -d --build
```

Set `APP_UID`/`APP_GID` in `.env` first (`id -u`, `id -g`). The database is `./data/christmas.db`
next to `compose.yaml`; the app listens on `127.0.0.1:3000` for nginx and restarts on its own.
The nginx site, accounts, nightly backups, updating and restoring are in [docs/deploy.md](docs/deploy.md).

## Run it locally

Needs Node 24+ (uses built-in `node:sqlite` and runs the TypeScript server directly).

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000 (also reachable from your phone on the LAN at `http://<this-machine>:3000`).
`dev` serves the API and the web app (with hot reload) from the same process.

Production-ish:

```bash
npm run build && npm start
```

| env | default | |
|---|---|---|
| `PORT` | 3000 | |
| `HOST` | 0.0.0.0 | |
| `DB_PATH` | ./data/christmas.db | gitignored |
| `ALLOW_SIGNUP` | true | set `false` once the family has accounts |
| `COOKIE_SECURE` | false | `true` when served over HTTPS |

Admin CLI: `npm run cli -- backup <file>`, `npm run cli -- list-users`, `npm run cli -- reset-password <user> <password>`,
`npm run cli -- create-user <user> <display name> <password>`.

## API & LLM imports

- API reference: [docs/API.md](docs/API.md) — also served at `/api/v1/help` and `/llms.txt`
- Instructions to hand an LLM for bulk imports: [docs/LLM-IMPORT.md](docs/LLM-IMPORT.md)
- Real data waiting to be imported lives in `import/` (gitignored) — see `import/README.md`

Make a token on the **Account** page, then:

```bash
curl -H "Authorization: Bearer xmas_..." http://localhost:3000/api/v1/lists
```

## Design notes

See [SPEC.md](SPEC.md) for the data model, access rules, and API contract.

## License

[MIT](LICENSE)
