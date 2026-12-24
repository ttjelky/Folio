# Folio — AI Agent Project Context

> Concise architectural and product specification for AI coding agents working in this repository.
> Full blueprint: `docs/BRIEF.md`.

## 1. Product Summary
**Folio** is a retrospective execution log, personal progress tracker, and project devlog app (the inverse of a to-do list).
Core loop:
1. User writes a free-form daily brain-dump of what they accomplished and how their day went.
2. LLM transforms the dump into a **polished article** + **structured accomplishment checklist**.
3. Deterministic scoring compares today's weighted score against a **7-day rolling baseline** (`+1%/day` compounding philosophy).
4. Entries sync to a dedicated **Google Calendar** and accumulate in a browsable history (`Log`), alongside dedicated **Project** changelogs.

## 2. Pages & Functional Specification

| Page | Primary Role | Core Capabilities & UX Contract |
| :--- | :--- | :--- |
| **`Dump`** | Daily capture & AI synthesis | Large free-form input for unstructured daily thoughts/actions. On submit, LLM generates: (1) a short **Day Title** summarizing the day (e.g., `"Exams Sprint Day"`), (2) a well-structured, readable **article** summarizing the day, and (3) **extracted accomplishment items**. All appear on-page with edit controls, daily score, and a button to **send/sync to Google Calendar**. |
| **`Calendar`** | Google-synced time view | Synced with Google Calendar. Each day cell displays the AI-generated **Day Title** (e.g., `"Exams Sprint Day"`), accomplished items, and **daily score/rating**, alongside a **weekly score/rating** per week. Clicking any day/entry navigates directly to that day's full **Dump article**. |
| **`Log`** | Historical archive & progress | Stores all past dumps and long-term user progress. Enables browsing, filtering, and revisiting past days, articles, and progress metrics (including compounding trajectory). |
| **`Projects`** | Project lifecycle & devlogs | Users create/manage projects and publish **changelog-style articles** (like game-dev patch notes / update logs) tracking each project's evolution. Supports **two authoring modes**: (1) raw brain-dump → LLM structures into a changelog article, or (2) direct manual writing with headings, lists, and formatting. |
| **`Settings`** | Account, app & AI config | User profile, site/UI preferences, Focus Pillars (categories, weights, stickers), **LLM model configuration**, and Google Calendar integration settings. |

## 3. Core Domain Concepts & Invariants
- **Daily Dump (`DailyLog`)**: Holds `raw_brain_dump` (immutable/editable source), `day_title` (short AI-generated title for the day, e.g. `"Exams Sprint Day"`, shown in Calendar & Log), `article_markdown` (LLM-organized narrative), extracted `ChecklistItem[]`, deterministic score metrics (`total_score`, `baseline_score`, `delta_percent`), and `google_event_id`.
- **Scoring Math**:
  - Focus Pillars carry user-defined weights (`1.0x`–`2.5x`).
  - Each extracted task has an effort score (`1`–`5`) and optional duration.
  - `Daily Growth (%) = ((Today's Weighted Score - 7-Day Rolling Baseline) / 7-Day Rolling Baseline) * 100`.
  - Weekly score aggregates daily performance for calendar week rollups.
- **Projects (`Project` → `ProjectChangelog`)**:
  - Independent from daily dumps, focused on per-project chronological narrative ("life of the project").
  - Changelog entries must support both AI-generated drafts from raw dumps and direct structured editing (headings, bullet lists, Markdown).
- **Navigation Invariant**: `Calendar` and `Log` entries must deep-link directly to the full rendered Dump article view.

## 4. Tech Stack & Repo Layout
- **Frontend (`frontend/`)**: React 19, TypeScript, Vite 8, Oxlint.
- **Backend (`backend/`)**: Python 3.13+, Django 6.1, Django REST Framework.
- **Database**: PostgreSQL 18.
- **Secrets at rest**: AI keys and Google tokens use `accounts.fields.EncryptedTextField` (`FIELD_ENCRYPTION_KEYS`).
- **"Today"**: always `timezone.localdate()`; `UserTimezoneMiddleware` activates the user's timezone. The frontend uses `todayIso()` from `lib/dates.ts`.
- **Baseline**: the last 7 *normal* days everywhere (`BASELINE_DAYS`); rest and sick days are skipped.
- **Integrations**: Google OAuth2 & Calendar API (isolated secondary calendar), configurable LLM API with Structured Outputs.

## 5. Development Commands
```bash
make db        # start local PostgreSQL 18
make setup     # venv, pip install, backend/.env, createdb, migrate, npm install
make backend   # Django + DRF on http://127.0.0.1:8000
make frontend  # Vite on http://localhost:5173 (proxies /api, /admin, /media, /static)
make test      # Django tests
make check     # Django checks, migration drift check, oxlint, tsc + vite build
```

## 6. UI Interaction Rules (Strict)
- **NO hover lift on cards or buttons**: NEVER use vertical lift (`translateY`), scale-up (`scale`), or elevated hover shadows on cards, buttons, pills, or interactive rows on `:hover`.
- **Hover feedback MUST be color/darkening only**: Express hover states strictly through subtle darkening or color/background/border transitions (`background-color`, `color`, `border-color`, `filter: brightness(...)`).
