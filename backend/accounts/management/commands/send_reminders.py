from datetime import datetime
from zoneinfo import ZoneInfo

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.mail import send_mail
from django.core.management.base import BaseCommand
from django.utils import translation

from accounts import push
from accounts.middleware import is_valid_timezone
from accounts.texts import language_of, tr, tr_many
from journal.models import DailyLog, DayNote


class Command(BaseCommand):
    help = "Reminds everyone whose time has come and whose day is still empty. Run it every 10 minutes."

    def handle(self, *args, **options):
        sent = 0
        users = get_user_model().objects.filter(is_active=True, reminder_time__isnull=False)
        for user in users.iterator():
            zone = user.timezone_name if is_valid_timezone(user.timezone_name) else "UTC"
            now = datetime.now(ZoneInfo(zone))
            today = now.date()
            if user.reminded_on == today or now.time() < user.reminder_time:
                continue
            if DailyLog.objects.filter(user=user, date=today).exists():
                continue
            # Marked first: a missed reminder is better than the same one every ten minutes.
            user.reminded_on = today
            user.save(update_fields=["reminded_on"])
            reached = self._notify(user)
            if user.reminder_by_email and user.email_confirmed and user.email and settings.EMAIL_AVAILABLE:
                with translation.override(language_of(user)):
                    reached = self._mail(user, today) or reached
            sent += reached
        self.stdout.write(f"Sent {sent} reminders.")

    def _notify(self, user) -> bool:
        reached = False
        for device in user.push_devices.all():
            try:
                push.send(device.endpoint)
            except push.DeviceGone:
                device.delete()
            except OSError as exc:
                self.stderr.write(f"User {user.pk}: {exc}")
            else:
                reached = True
        return reached

    def _mail(self, user, today) -> bool:
        kept = DayNote.objects.filter(user=user, date=today).count()
        first = (
            tr_many(
                kept,
                "You kept {n} note today. Turn them into an entry:",
                "You kept {n} notes today. Turn them into an entry:",
            )
            if kept
            else tr("A few rough lines are enough:")
        )
        try:
            send_mail(
                tr("What did you do today?"),
                f"{first}\n{settings.FRONTEND_URL}/app\n\n"
                f"{tr('Change or turn off this reminder:')} {settings.FRONTEND_URL}/app/settings\n",
                None,
                [user.email],
            )
        except OSError as exc:
            self.stderr.write(f"User {user.pk}: {exc}")
            return False
        return True
