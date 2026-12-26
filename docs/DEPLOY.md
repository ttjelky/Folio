# Putting Folio on a server

Two ways: [free, on Render and Neon](#free-render-and-neon), or [a server of your own](#a-server-of-your-own).

## Free: Render and Neon

Render builds the `Dockerfile` and gives the address and HTTPS; Neon keeps the PostgreSQL. Render's own free database is
deleted after a month, so it is not used.

1. **Database.** On [neon.com](https://neon.com) create a project in **AWS Europe Central 1 (Frankfurt)**. In *Connect*
   switch **Connection pooling off** and copy the address (`postgresql://…?sslmode=require…`).
2. **Site.** On [render.com](https://dashboard.render.com/blueprints) choose *New → Blueprint* and this repository. Render
   reads `render.yaml` and asks only for `DATABASE_URL`: paste the address from Neon. The first build takes several minutes.
3. **Copy the key.** In the service, under *Environment*, save `FIELD_ENCRYPTION_KEYS` somewhere else: without it the saved
   AI keys and Google tokens are lost.
4. **Timer.** On [cron-job.org](https://cron-job.org) open `https://<address>/api/reminders/` **every 10 minutes from 7:00
   to 23:50**. It sends the evening reminders (up to half an hour late) and keeps the site awake during the day.

Optional, under *Environment*:

| What | Variables |
| :--- | :--- |
| Google sign-in and Calendar | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; the redirect URI is `https://<address>/api/auth/google/callback/` |
| Email | `EMAIL_URL`, `EMAIL_FROM`. Render's free plan closes ports 25, 465 and 587, so take a service with port **2525**, such as Brevo: `smtp+tls://LOGIN:KEY@smtp-relay.brevo.com:2525`, with `@` in the login written as `%40` |
| Your own domain | Add it under *Custom Domains*, then set `ALLOWED_HOSTS=<domain>`, `CSRF_TRUSTED_ORIGINS=https://<domain>`, `FRONTEND_URL=https://<domain>` |

What free means here (December 2026):

- After 15 minutes without visits the site sleeps, and the next visit waits about a minute.
- Render gives 750 hours a month to **all** free services of a workspace together, and stops them all when the hours run
  out. The timer above takes about 530, so do not run it around the clock beside another free service.
- Neon gives 1 GB, with photos in it, and can go back only 6 hours. Now and then download a copy in Folio's Settings, or
  of the whole database: `pg_dump -Fc "<address from Neon>" -f folio.dump`.
- Render has no terminal on this plan. For an administrator run `python manage.py createsuperuser` on your computer with
  `DATABASE_URL` set to the address from Neon.

A push to `main` updates the site by itself once the checks on GitHub are green.

## A server of your own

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
