# Folio — Project Specification & Blueprint

## 1. Overview & Core Idea
**Folio** is a retrospective execution log and personal progress tracker—the inverse of a traditional to-do list. Instead of listing what you *plan* to do, you write a natural-language evening "brain-dump" of what you actually accomplished.

Folio uses an LLM to parse your text into a structured daily checklist, shows how much stronger or weaker the day was than the previous one, and the week than the last, and automatically syncs the completed checklist into a dedicated Google Calendar (which natively mirrors to Apple Calendar on iOS/macOS).

---

## 2. Brand Identity & Aesthetic
* **Name:** Folio
* **Positioning:** A tactile, warm, anti-hustle daily notebook backed by transparent progress math.
* **Visual Direction:** Playful modern minimalist / digital notebook.
  * Soft, light surfaces with pill-shaped floating inputs and subtle drop shadows.
  * Tactile 3D/clay stickers assigned to user focus pillars (e.g., pixel cursor for coding, pink eraser for studying) and a day that beats the previous one gets the sticker of the pillar that gave it the most points.
  * *(Typography & Color Palette: TBD)*

---

## 3. Tech Stack
* **Frontend:** React + TypeScript (Vite)
* **Backend:** Python + Django + Django REST Framework (DRF)
* **Database:** PostgreSQL
* **Integrations:**
  * **Google OAuth2 & Google Calendar API** (`calendar.app.created` / `calendar.events` scopes for isolated secondary calendar syncing)
  * **LLM API with Structured Outputs** (strict JSON schema extraction for tasks, categories, and effort scoring)

---

## 4. Core Mechanics & Math
1. **Focus Pillars:** Users define 3–4 core categories (e.g., *Engineering*, *Study*, *Health*) with custom weight multipliers (`1.0x` – `2.5x`) and an assigned 3D sticker.
2. **AI Task Extraction:** Each parsed task receives an effort score (`1` = under 15 minutes to `5` = 2 hours or more) and optional duration. Efforts `1`–`5` give `1, 2, 3, 5, 8` points, plus `1` for every 30 minutes past the second hour, times the pillar weight.
3. **Deterministic Comparison:** `Change (%) = (Current - Previous) / Previous × 100`.
   * **Day:** against the previous scored day.
   * **Week:** average points per scored day against the week before, once both have 3 scored days.
   * Rest, sick and empty days are left out. There is no monthly comparison.
4. **Usual Level:** The average of the last 7 scored days, shown in words (above / steady / lighter) and as calendar colours.

---

## 5. Information Architecture (Pages & Flows)

### 1. `Dump` (Daily Brain-Dump & AI Synthesis)
* **Purpose:** Primary daily capture and synthesis workspace.
* **Input:** Large free-form text area where the user dumps everything they did and how their day went without worrying about structure.
* **Notes during the day:** `Keep` saves a quick line without AI; the lines wait above the text and become one entry in the evening.
* **AI Processing:** LLM transforms the raw dump into three synchronized outputs:
  1. **Day Title (`day_title`)** — a short, memorable title summarizing the day (e.g., *"Exams Sprint Day"*), used as the headline in `Calendar`, `Log`, and the article view.
  2. **Structured Article (`article_markdown`)** — a clean, readable, editorial narrative of the day.
  3. **Extracted Accomplishments** — structured list of concrete completed items (with pillar, effort score, optional duration).
* **Post-Submit View:** Displays the AI-generated day title and article alongside the extracted items, with editing controls, daily score (`% vs the previous scored day`), and a one-click action to **sync/push to Google Calendar**. Regenerating keeps the items the user changed and can be undone.

### 2. `Calendar` (Google-Synced Progress Calendar)
* **Purpose:** Visual time-based overview of execution and momentum.
* **Sync:** Connected to Google Calendar (dedicated secondary calendar).
* **Per-Day Display:** Shows each day's AI-generated **Day Title** (e.g., *"Exams Sprint Day"*), completed items/pillars, and **daily score/rating**.
* **Per-Week Display:** Aggregates and displays a **weekly score/rating**.
* **Navigation:** Every calendar entry links directly to the corresponding full **Dump article**.

### 3. `Log` (History & Progress Archive)
* **Purpose:** Chronological repository of all past dumps and long-term user progress.
* **Capabilities:** Browse, search, and revisit past days, inspect historical articles/checklists, and follow daily scores and compare this week with the last.
* **Year review:** The fullest day of each month, where the effort went and what became of the projects, without points or comparisons.

### 4. `Projects` (Project Lifecycle & Devlog Changelogs)
* **Purpose:** Track the ongoing life and evolution of personal/work projects over time.
* **Entities:** User creates and manages individual **Projects**.
* **Changelog Articles:** Within each project, users publish **changelog-style articles** (similar to game-dev patch notes / update logs after each milestone or update).
* **Dual Authoring Modes:**
  * **AI-Assisted Dump:** Dump raw notes/thoughts and let the LLM format them into a structured changelog article.
  * **From GitHub:** The last commit, or one chosen from the list, can be put into the notes.
  * **Manual Structured Writing:** Write directly with headings, bullet lists, and formatted sections (Markdown / rich editor).

### 5. `Settings` (Profile, App & AI Configuration)
* **Purpose:** Centralized configuration for account, workspace, and integrations.
* **Sections:**
  * **Profile:** User identity and account details.
  * **Site Preferences:** Theme, UI/editor preferences, Focus Pillars (names, weights, stickers).
  * **AI / Models:** LLM provider/model selection and formatting/tone preferences.
  * **Integrations:** Google OAuth & Google Calendar sync configuration, a GitHub token for private repositories.
  * **Reminders:** By email and as a notification on each device.
  * **Data:** Download everything, bring a downloaded copy back, delete the account.

---

## 6. Architecture & Data Model

### Backend (Django + DRF)
* **Models:**
  * `User` (profile, site/AI preferences, `llm_model`, `google_calendar_id` for the dedicated *"Folio — Daily Log"* calendar)
  * `Pillar` (`user`, `name`, `weight`, `sticker_slug`)
  * `DailyLog` (`user`, `date`, `raw_brain_dump`, `day_title`, `article_markdown`, `total_score`, `previous_score`, `delta_percent`, `baseline_score`, `google_event_id`)
  * `ChecklistItem` (`daily_log`, `pillar`, `title`, `effort`, `duration_mins`, `is_completed`)
  * `DayNote` (`user`, `date`, `text`), `WeekReview` and `YearReview` (the AI's text about a finished week or year)
  * `PushDevice` (`user`, `endpoint`)
  * `Project` (`user`, `name`, `slug`, `description`, `status`, `created_at`, `updated_at`)
  * `ProjectChangelog` (`project`, `title`, `version_or_tag`, `raw_input`, `content_markdown`, `authoring_mode` [`ai_dump` | `manual`], `published_at`)
* **Core Endpoints:**
  * `POST /api/google/init-calendar/` — Creates/connects the dedicated secondary Google Calendar.
  * `POST /api/logs/parse/` — Processes raw brain-dump into a short `day_title`, polished `article_markdown`, draft `ChecklistItems`, and preliminary `delta_percent`.
  * `POST /api/logs/{id}/regenerate/` & `POST /api/logs/{id}/restore/` — Writes the day anew from its notes, and undoes that.
  * `GET/POST /api/notes/` & `DELETE /api/notes/{id}/` — Quick notes of a day.
  * `GET/POST /api/weeks/{date}/` & `GET/POST /api/years/{year}/` — Reviews; `POST` also asks the AI for their text.
  * `POST /api/logs/{id}/sync/` — Saves edits and creates/updates the formatted event in Google Calendar.
  * `GET /api/logs/` & `GET /api/logs/{id}/` — Lists and retrieves past dumps/articles for `Log` and `Calendar`.
  * `GET /api/calendar/` — Returns calendar range data with daily dumps, accomplishments, daily scores, and weekly rollups.
  * `GET/POST /api/projects/` & `GET/POST /api/projects/{id}/changelogs/` — CRUD for projects and changelog entries (with optional AI structuring endpoint for raw dumps).
  * `GET /api/projects/{id}/commits/` — The latest commits, and the update that already tells about each.
  * `GET /api/settings/export/` & `POST /api/settings/import/` — A copy of everything, and bringing it back.
  * `POST /api/auth/email/change/`, `email/send/`, `email/confirm/` & `password/change/` — The address and the password of the account.
  * `POST /api/auth/delete/` & `POST/DELETE /api/auth/push/` — Deletes the account; turns notifications of a device on and off.
  * `GET/PATCH /api/settings/` — Reads and updates user profile, site settings, model selection, and pillars.
