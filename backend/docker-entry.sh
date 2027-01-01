#!/bin/sh
# Starts the site inside the image (Dockerfile).
set -e
# The database is brought up to date while the site starts (config/wsgi.py); if that fails, it stops.
export MIGRATE_ON_START=1

# One process with many threads: requests mostly wait for the AI, and sign-in attempts are counted in
# the memory of the process. The log names the path without its query, which may hold one-time codes.
exec gunicorn config.wsgi \
  --bind "0.0.0.0:${PORT:-8000}" \
  --workers 1 --threads 16 --timeout 120 \
  --worker-tmp-dir /dev/shm \
  --access-logfile - --access-logformat '%(t)s %(m)s %(U)s %(s)s %(M)sms'
