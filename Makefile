.PHONY: setup db backend frontend test e2e check

ifeq ($(OS),Windows_NT)
PY := backend/.venv/Scripts/python.exe
else
PY := backend/.venv/bin/python
endif

# First-time setup: venv, dependencies, .env, local Postgres DB, migrations, npm install
setup:
	python3 -m venv backend/.venv
	$(PY) -m pip install -r backend/requirements.txt
	$(PY) backend/scripts/init_env.py
	createdb folio 2>/dev/null || true
	$(PY) backend/manage.py migrate
	cd frontend && npm install

# Start local Homebrew PostgreSQL 18
db:
	LC_ALL=en_US.UTF-8 pg_ctl -D $$(brew --prefix)/var/postgresql@18 -l $$(brew --prefix)/var/log/postgresql@18.log start

backend:
	$(PY) backend/manage.py runserver 127.0.0.1:8000

frontend:
	cd frontend && npm run dev

test:
	$(PY) backend/manage.py test accounts journal

# Interface tests on the built app, with a database of their own. Once before: npx playwright install chromium
e2e:
	cd frontend && PYTHON=../$(PY) npm run e2e

check:
	$(PY) backend/manage.py check
	$(PY) backend/manage.py makemigrations --check --dry-run
	cd frontend && npm run lint && npm run build
