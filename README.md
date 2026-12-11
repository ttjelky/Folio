# Folio

A tactile, anti-hustle retrospective execution log and personal progress tracker — the inverse of a traditional to-do list.

Write a natural-language evening brain-dump of what you actually accomplished. Folio parses it into a structured daily checklist via LLM structured outputs, scores it against your 7-day rolling baseline, tracks your compounding trajectory against the $+1\%$/day curve, and syncs the summary to a dedicated Google Calendar.

## Stack

- **Frontend:** React 19 + TypeScript + Vite 8 + Oxlint
- **Backend:** Python 3.14 + Django 6.1 + Django REST Framework
- **Database:** PostgreSQL 18
- **Integrations:** Google OAuth2 & Calendar API, LLM API (Structured Outputs)

## Local Development

```bash
make db        # start local PostgreSQL 18
make setup     # venv, pip install, backend/.env, createdb, migrate, npm install
make backend   # Django + DRF on http://127.0.0.1:8000
make frontend  # Vite on http://localhost:5173 (proxies /api, /admin, /media, /static)
make test      # run Django tests
make check     # Django checks, migration drift check, oxlint, tsc + vite build
```

## Documentation

- [Project Specification & Blueprint](docs/BRIEF.md)
- [AI Agent Context](AGENTS.md)
