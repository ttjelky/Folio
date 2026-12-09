# Folio — Project Specification & Blueprint

## 1. Overview & Core Idea
**Folio** is a retrospective execution log and personal progress tracker—the inverse of a traditional to-do list. Instead of listing what you *plan* to do, you write a natural-language evening "brain-dump" of what you actually accomplished.

Folio uses an LLM to parse your text into a structured daily checklist, calculates your exact percentage growth against your 7-day rolling baseline (the "1% better every day" philosophy), and automatically syncs the completed checklist into a dedicated Google Calendar (which natively mirrors to Apple Calendar on iOS/macOS).

---

## 2. Brand Identity & Aesthetic
* **Name:** Folio
* **Positioning:** A tactile, warm, anti-hustle daily notebook backed by transparent progress math.
* **Visual Direction:** Playful modern minimalist / digital notebook.
  * Soft, light surfaces with pill-shaped floating inputs and subtle drop shadows.
  * Tactile 3D/clay stickers assigned to user focus pillars (e.g., pixel cursor for coding, pink eraser for studying) and special milestone stickers unlocked when beating your daily baseline.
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
2. **AI Task Extraction:** Each parsed task receives an effort score (`1` = light task to `5` = deep work) and optional duration.
3. **Deterministic Growth Formula:**
   $$\text{Daily Growth (\%)} = \left( \frac{\text{Today's Weighted Score} - \text{7-Day Rolling Baseline}}{\text{7-Day Rolling Baseline}} \right) \times 100$$
4. **Compounding Visualization:** Tracks cumulative progress over time against the theoretical $+1\%$/day compounding curve ($1.01^n$).

---

## 5. MVP Scope & Architecture

### Backend (Django + DRF)
* **Models:**
  * `User` (stores `google_calendar_id` for the dedicated *"Folio — Daily Log"* calendar)
  * `Pillar` (`name`, `weight`, `sticker_slug`)
  * `DailyLog` (`date`, `raw_brain_dump`, `total_score`, `baseline_score`, `delta_percent`, `google_event_id`)
  * `ChecklistItem` (`daily_log`, `pillar`, `title`, `effort`, `duration_mins`, `is_completed`)
* **Endpoints:**
  * `POST /api/google/init-calendar/` — Creates the dedicated secondary Google Calendar on first login.
  * `POST /api/logs/parse/` — Parses raw brain-dump text into draft `ChecklistItems` and computes the preliminary `delta_percent`.
  * `POST /api/logs/{id}/sync/` — Saves user edits to the checklist and inserts/updates the formatted summary event in Google Calendar.
  * `GET /api/analytics/compound/` — Fetches historical logs and delta percentages for the compounding chart and archive grid.

### Frontend (React + TypeScript)
* **`TodayStudio` (Main Workspace):**
  * Floating pill-shaped brain-dump input (`Cmd + Enter` to parse).
  * Interactive parsed checklist card with category stickers, effort toggles, and live `% vs 7d avg` badge.
  * One-click Google Calendar sync button.
* **`FolioArchive` (History & Analytics):**
  * Compounding curve chart comparing actual trajectory vs. the $1\%$ daily benchmark.
  * Notebook-style calendar grid showing past days, earned stickers, and daily delta badges.
