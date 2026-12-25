# Putting Folio on a server

One Linux server with Docker is enough: 1 GB of memory to run, about 2 GB to build. Point the domain's DNS record to the
server and open ports 80 and 443. Then, on the server, in the folder with this repository:

```bash
python3 backend/scripts/init_env.py folio.example.com   # your domain; creates deploy/.env with fresh secrets
nano deploy/.env                                        # Google keys and email, both optional
docker compose -f deploy/compose.yml up -d --build
```

This starts the site with an HTTPS certificate that renews itself, PostgreSQL, the evening reminders and a daily backup.
**Keep a copy of `deploy/.env` somewhere else**: without `FIELD_ENCRYPTION_KEYS` saved AI keys and Google tokens are lost.

| What | Command |
| :--- | :--- |
| Update | `git pull`, then the same `up -d --build` (the database is changed by itself) |
| Logs | `docker compose -f deploy/compose.yml logs -f app` |
| An administrator for `/admin` | `docker compose -f deploy/compose.yml exec app python manage.py createsuperuser` |
| Is it alive | `https://<domain>/api/health/` |

Backups of the last two weeks are in `deploy/backups`, on the same server, so copy them elsewhere too. To bring one back:

```bash
docker compose -f deploy/compose.yml stop app reminders
docker compose -f deploy/compose.yml exec -T db pg_restore -U folio -d folio --clean --if-exists < deploy/backups/folio-2026-12-25.dump
docker compose -f deploy/compose.yml up -d
```

Browsers remember for 30 days that the domain is HTTPS only. The `Dockerfile` also works alone on a hosting that builds
images: give it the variables from `backend/.env.example` with `DEBUG=False`, and run `python manage.py send_reminders`
there every 10 minutes.
