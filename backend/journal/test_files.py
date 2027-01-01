import io
import zipfile
from datetime import date

from django.core.files.uploadedfile import SimpleUploadedFile

from journal.models import DailyLog, DayFile
from journal.services.day_files import MAX_FILES, clean_name
from journal.test_more import Base, User

DAY = "2026-12-01"
JPEG_BYTES = b"\xff\xd8\xff\xe0 picture"


class DayFileTests(Base):
    def add(self, name="report.pdf", content=b"%PDF report", day=DAY, is_photo=False):
        body = {"date": day, "is_photo": "true" if is_photo else "false", "file": SimpleUploadedFile(name, content)}
        return self.client.post("/api/files/", body)

    def write(self, **more):
        return self.post("/api/logs/parse/", {"raw_brain_dump": "Fixed the login", "date": DAY, **more}).json()["log"]

    def test_a_file_waits_for_the_entry_that_takes_it_in(self):
        file = self.add().json()
        other_day = self.add(day="2026-12-02").json()
        foreign = DayFile.objects.create(user=self.other, date=date(2026, 12, 1), name="x", size=1, data=b"x")
        self.assertEqual(self.client.get(f"/api/dump/{DAY}/").json()["files"], [file])

        log = self.write(file_ids=[file["id"], other_day["id"], str(foreign.id), "nonsense"])
        self.assertEqual(log["files"], [file])
        self.assertEqual(self.client.get(f"/api/dump/{DAY}/").json()["files"], [])
        self.assertEqual(DayFile.objects.filter(daily_log=None).count(), 2)

    def test_files_alone_join_an_entry_and_leave_its_words(self):
        log = self.write()
        photo = self.add("sea.jpg", JPEG_BYTES, is_photo=True).json()
        url = f"/api/logs/{log['id']}/append/"
        after = self.post(url, {"text": "", "file_ids": [photo["id"]]}).json()
        self.assertEqual(after["files"], [photo])
        for field in ("raw_brain_dump", "article_markdown", "total_score"):
            self.assertEqual(after[field], log[field])
        self.assertEqual(self.post(url, {"text": "", "file_ids": [photo["id"]]}).status_code, 400)
        more = self.add().json()
        after = self.post(url, {"text": "Ran 5km", "file_ids": [more["id"]]}).json()
        self.assertEqual([f["id"] for f in after["files"]], [photo["id"], more["id"]])

    def test_only_the_owner_gets_a_file_and_never_as_a_page(self):
        page = self.add("page.html", b"<script>alert(1)</script>").json()
        res = self.client.get(f"/api/files/{page['id']}/")
        self.assertEqual(res["Content-Type"], "application/octet-stream")
        self.assertIn("attachment", res["Content-Disposition"])
        self.assertEqual(res["X-Content-Type-Options"], "nosniff")
        photo = self.add("sea.jpg", JPEG_BYTES, is_photo=True).json()
        self.assertEqual(self.client.get(f"/api/files/{photo['id']}/")["Content-Type"], "image/jpeg")
        self.client.force_login(self.other)
        for method in (self.client.get, self.client.delete):
            self.assertEqual(method(f"/api/files/{photo['id']}/").status_code, 404)

    def test_what_cannot_be_kept_is_refused(self):
        self.assertEqual(self.add(content=b"").status_code, 400)
        self.assertEqual(self.add("not.jpg", b"<html>", is_photo=True).status_code, 400)
        for _ in range(MAX_FILES):
            self.assertEqual(self.add().status_code, 201)
        self.assertEqual(self.add().status_code, 400)
        self.assertEqual(clean_name("../../a\n.txt"), "a.txt")
        self.assertEqual(len(clean_name("я" * 300 + ".pdf")), 160)

    def test_a_removed_file_and_a_deleted_day_come_back(self):
        file = self.add().json()
        token = self.client.delete(f"/api/files/{file['id']}/").json()["undo"]
        self.assertFalse(DayFile.objects.exists())
        self.assertEqual(self.post("/api/undo/", {"token": token}).status_code, 200)
        log = self.write(file_ids=[file["id"]])
        token = self.client.delete(f"/api/logs/{log['id']}/").json()["undo"]
        self.assertFalse(DayFile.objects.exists())
        self.post("/api/undo/", {"token": token})
        self.assertEqual(bytes(DailyLog.objects.get().files.get().data), b"%PDF report")

    def test_a_copy_brings_the_files_along(self):
        self.write(file_ids=[self.add().json()["id"]])
        self.add("later.txt", b"Later", day="2026-12-05")
        copy = self.client.get("/api/settings/export/").content
        self.assertIn("report.pdf", zipfile.ZipFile(io.BytesIO(copy)).read(f"days/{DAY}.md").decode())
        newcomer = User.objects.create_user(username="new", email="new@example.com", password="QuietNotebook!2026")
        self.client.force_login(newcomer)
        for _ in range(2):
            res = self.client.post("/api/settings/import/", {"file": SimpleUploadedFile("folio.zip", copy)})
            self.assertEqual(res.status_code, 200)
        mine = DayFile.objects.filter(user=newcomer)
        self.assertEqual(
            [(f.name, bytes(f.data), f.daily_log is None) for f in mine.order_by("date")],
            [("report.pdf", b"%PDF report", False), ("later.txt", b"Later", True)],
        )
