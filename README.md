# Folio

A tactile, anti-hustle retrospective execution log and personal progress tracker — the inverse of a traditional to-do list.

Write a natural-language evening brain-dump of what you actually accomplished. Folio parses it into a structured daily checklist via LLM structured outputs, scores it, shows whether the day was stronger than the previous one and the week stronger than the last, and syncs the summary to a dedicated Google Calendar.

## Stack

- **Frontend:** React 19 + TypeScript + Vite 8 + Oxlint
- **Backend:** Python 3.13+ + Django 6.1 + Django REST Framework
- **Database:** PostgreSQL 18
- **Integrations:** Google OAuth2 & Calendar API, LLM API (Structured Outputs)

## Local Development

```bash
make db        # start local PostgreSQL 18
make setup     # venv, pip install, backend/.env, createdb, migrate, npm install
make backend   # Django + DRF on http://127.0.0.1:8000
make frontend  # Vite on http://localhost:5173 (proxies /api, /admin, /media, /static)
make test      # run Django tests
make e2e       # interface tests in Chromium (once before: cd frontend && npx playwright install chromium)
make check     # Django checks, migration drift check, oxlint, tsc + vite build
```

### Windows

`make` is not needed. Install PostgreSQL 18 (`winget install PostgreSQL.PostgreSQL.18`), create a `folio` role with the
`CREATEDB` right and a `folio` database that it owns, then:

```powershell
py -m venv backend\.venv
backend\.venv\Scripts\python -m pip install -r backend\requirements.txt
backend\.venv\Scripts\python backend\scripts\init_env.py   # creates backend\.env; put your DATABASE_URL there
backend\.venv\Scripts\python backend\manage.py migrate
npm --prefix frontend install
```

Run the two servers in separate terminals:

```powershell
backend\.venv\Scripts\python backend\manage.py runserver
npm --prefix frontend run dev
```

### Google Calendar and AI

Both are optional. Google sign-in and Calendar sync appear once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set in
`backend/.env` (see the comments in `backend/.env.example`). An AI key for Gemini, OpenAI or Claude is added in Settings
and stored encrypted; without a key, entries are split into items by simple rules and the text stays exactly as written.

### GitHub commits

A project can name its GitHub repository (Projects, "Edit project"). The "New commits" button then puts the commits since
the last update into the notes. Private repositories need a token that may read their contents, added in Settings.

### Email, reminders and the phone app

- `EMAIL_URL` in `backend/.env` turns on email for forgotten passwords and evening reminders. In development without it,
  emails are printed to the backend's terminal.
- Reminders also come as notifications: turn them on in Settings on each device. That needs HTTPS and the built app, and on
  an iPhone Folio has to be on the home screen. Changing `SECRET_KEY` turns them off until they are turned on again.
- Reminders are sent by `python backend/manage.py send_reminders`. On a server it runs every 10 minutes by itself.
- Folio can be added to a phone's home screen and opens without a connection when it is built and served over HTTPS, as
  the server setup below does.
- With several server processes, set Django's `CACHES` to a shared cache: sign-in attempts are counted there.

GitHub runs all checks on every push (`.github/workflows/ci.yml`) and also starts the site the way a server does.

## Putting it on a server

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

## Documentation

- [Project Specification & Blueprint](docs/BRIEF.md)
- [AI Agent Context](AGENTS.md)
