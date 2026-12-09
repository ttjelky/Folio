.PHONY: setup db backend frontend test check

PY := backend/.venv/bin/python

# First-time setup: venv, dependencies, .env, local Postgres DB, migrations, npm install
setup:
	python3 -m venv backend/.venv
	$(PY) -m pip install -r backend/requirements.txt
	test -f backend/.env || sed "s|SECRET_KEY=change-me|SECRET_KEY=$$($(PY) -c 'import secrets; print(secrets.token_urlsafe(50))')|" backend/.env.example > backend/.env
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
	cd backend && .venv/bin/python manage.py test

check:
	$(PY) backend/manage.py check
	$(PY) backend/manage.py makemigrations --check --dry-run
	cd frontend && npm run lint && npm run build
