"""
WSGI config for config project.

It exposes the WSGI callable as a module-level variable named ``application``.

For more information on this file, see
https://docs.djangoproject.com/en/6.1/howto/deployment/wsgi/
"""

import os

from django.core.wsgi import get_wsgi_application

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')

application = get_wsgi_application()

# Here and not in a command of its own, which would start all of Django a second time: on a small
# server that takes as long as the rest of waking up. There is one process (docker-entry.sh).
if os.environ.get('MIGRATE_ON_START'):
    from django.core.management import call_command
    from django.db import connections

    call_command('migrate', interactive=False)
    connections.close_all()
