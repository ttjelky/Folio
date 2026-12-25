from datetime import datetime
from zoneinfo import ZoneInfo

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.mail import send_mail
from django.core.management.base import BaseCommand

from accounts.middleware import is_valid_timezone
from journal.models import DailyLog


class Command(BaseCommand):
    help = "Emails everyone whose reminder time has come and whose day is still empty. Run it every 10 minutes."

    def handle(self, *args, **options):
        sent = 0
        users = get_user_model().objects.filter(is_active=True, reminder_time__isnull=False).exclude(email="")
        for user in users.iterator():
            zone = user.timezone_name if is_valid_timezone(user.timezone_name) else "UTC"
            now = datetime.now(ZoneInfo(zone))
            today = now.date()
            if user.reminded_on == today or now.time() < user.reminder_time:
                continue
            if DailyLog.objects.filter(user=user, date=today).exists():
                continue
            # Marked first: a missed email is better than the same one every ten minutes.
            user.reminded_on = today
            user.save(update_fields=["reminded_on"])
            try:
                send_mail(
                    "What did you do today?",
                    f"A few rough lines are enough:\n{settings.FRONTEND_URL}/app\n\n"
                    f"Change or turn off this reminder: {settings.FRONTEND_URL}/app/settings\n",
                    None,
                    [user.email],
                )
            except OSError as exc:
                self.stderr.write(f"User {user.pk}: {exc}")
            else:
                sent += 1
        self.stdout.write(f"Sent {sent} reminders.")
