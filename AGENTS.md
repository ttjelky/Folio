# Folio — AI Agent Project Context

> Concise architectural and product specification for AI coding agents working in this repository.
> Full blueprint: `docs/BRIEF.md`.

## 1. Product Summary
**Folio** is a retrospective execution log, personal progress tracker, and project devlog app (the inverse of a to-do list).
Core loop:
1. User writes a free-form daily brain-dump of what they accomplished and how their day went.
2. LLM transforms the dump into a **polished article** + **structured accomplishment checklist**.
3. Deterministic scoring compares each day with the **previous scored day** and each week with the **week before**.
4. Entries sync to a dedicated **Google Calendar** and accumulate in a browsable history (`Log`), alongside dedicated **Project** changelogs.

## 2. Pages & Functional Specification

| Page | Primary Role | Core Capabilities & UX Contract |
| :--- | :--- | :--- |
| **`Dump`** | Daily capture & AI synthesis | Large free-form input for unstructured daily thoughts/actions. On submit, LLM generates: (1) a short **Day Title** summarizing the day (e.g., `"Exams Sprint Day"`), (2) a well-structured, readable **article** summarizing the day, and (3) **extracted accomplishment items**. All appear on-page with edit controls, daily score, and a button to **send/sync to Google Calendar**. |
| **`Calendar`** | Google-synced time view | Synced with Google Calendar. Each day cell displays the AI-generated **Day Title** (e.g., `"Exams Sprint Day"`), accomplished items, and **daily score/rating**, alongside a **weekly score/rating** per week. Clicking any day/entry navigates directly to that day's full **Dump article**. |
| **`Log`** | Historical archive & progress | Stores all past dumps and long-term user progress. Enables browsing, filtering, and revisiting past days, articles, and progress metrics (daily scores, this week against the last). |
| **`Projects`** | Project lifecycle & devlogs | Users create/manage projects and publish **changelog-style articles** (like game-dev patch notes / update logs) tracking each project's evolution. Supports **two authoring modes**: (1) raw brain-dump → LLM structures into a changelog article, or (2) direct manual writing with headings, lists, and formatting. |
| **`Settings`** | Account, app & AI config | User profile, site/UI preferences, Focus Pillars (name, weight, colour), **LLM model configuration**, and Google Calendar integration settings. |

## 3. Core Domain Concepts & Invariants
- **Daily Dump (`DailyLog`)**: Holds `raw_brain_dump` (immutable/editable source), `day_title` (short AI-generated title for the day, e.g. `"Exams Sprint Day"`, shown in Calendar & Log), `article_markdown` (LLM-organized narrative), extracted `ChecklistItem[]`, deterministic score metrics (`total_score`, `previous_score`, `delta_percent`, `baseline_score`), and `google_event_id`.
- **Scoring Math**:
  - Focus Pillars carry user-defined weights (`1.0x`–`2.5x`).
  - Effort `1`–`5` gives `1, 2, 3, 5, 8` points; a task longer than 2 hours gets `+1` per extra 30 minutes. Item points = that × pillar weight.
  - A **scored day** is a published normal day with points. Rest, sick, draft and empty days are left out of every comparison and average.
  - Percentages always mean *change against the previous period*: a day vs the previous scored day, a week's average per scored day vs the week before (both need 3 scored days). There is no monthly comparison.
  - The **usual level** (`baseline_score`, average of the 7 scored days before, `0` until there are 7) is shown in words only (`above` / `steady` / `lighter`, ±10%) and colours the calendar.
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
- **Scores**: all score maths lives in `journal/services/scoring.py` (and `item_points` in `journal/models.py`); pages only print what the API returns. `frontend/src/lib/score.ts` holds the wording and repeats the points formula for previews before saving: change both together.
- **Removed pillars** that past items use are only hidden (`is_active=False`), so old points never change.
- **Items and projects**: `ChecklistItem.project` is found by the project's name in the notes or picked in the item dialog; `ChecklistItem.changelog` is the update that already tells about it. Rebuilding a day's items must keep both (`_replace_log_items`).
- **Regenerate never takes the user's work**: an item the user added or changed has `is_edited` and stays; `found_title` is what Folio first called it, so it is not found twice. The day before is in `DailyLog.before_regenerate` for Undo (`journal/services/regenerate.py`); call `forget_day` in every later edit.
- **Language of an entry**: `writing_rules(notes)` in `journal/services/llm.py` finds the language in the notes and names it to the AI; the interface language never decides it. Use it in every prompt that writes about the user's text.
- **A saved item keeps its identity**: the editor sends `items` with their `id`, and `_replace_log_items` finds them by it before the title, so a renamed item keeps its project and `changelog`. Ids are only trusted from the user's own day.
- **Notes of a hand-written day** follow its article, without photos (`_notes_are_article`), until the user writes notes of their own. Photos inside a text never go to the AI (`without_photos`).
- **Sample days and projects** become the user's own (`is_sample=False`) as soon as they write in them, so removing the samples never takes their work.
- **Unsent words** (`lib/draftStore.ts`): a draft per day, also of an addition, and one per project for its next update (without photos). The Dump page stays on the day it was opened for while something is being written and goes on to the new day only when someone comes back to it (`DumpPage` and `DumpDayPage`).
- **An unsaved article** lies in the browser's IndexedDB with its photos (`lib/articleDraft.ts`) and comes back by itself; when the entry was saved elsewhere since (`base`), Folio only offers it. Saving to the server stays the user's decision: it changes the scores.
- **Stop** (`lib/stoppable.ts`, `journal/services/stopping.py`): Django finishes a request even when the browser has gone, so every AI request that saves carries a `request_id`, and the view calls `claim_answer(request)` after the AI and right before its transaction. Whoever claims first wins; a stopped request changes nothing. `Stopped` is not an error to report.
- **An article is shown while it is written** (`journal/services/live.py`, `readLive` in `lib/folioApi.ts`, `components/LiveArticle.tsx`): with `live: true` parse and regenerate answer in lines, `draft` as often as the text grows and `done` or `failed` at the end. A draft is only shown, never saved. Without a key, or with rules, the answer is the usual JSON. A stream that breaks off is an error, not "offline": the server may have saved the entry, so its notes are not queued again. Additions to an entry do not come live.
- **Regenerate takes a wish** (`components/RegenerateDialog.tsx`): how to write, never what happened; it is not stored.
- **Undo of deleting** (`journal/services/undo.py`): the rows of a deleted day, project or update wait ten minutes in Django's cache, never in the database, and come back under the same ids. A new model below them belongs in its `keep_…` function. The page that is open listens with `useRestored`; the message uses `undoAction`. Do not write that such deleting is final.
- **"Try again"** (`lib/useRetry.ts`) does what the page would do now, with the text that is there now.
- **Coming back from an article**: the Calendar notes its day in the address (`?date=`); the Log keeps its search, pillar, period, days, conversation and scroll place in memory (`lib/logView.ts`), never in the address, which servers log.
- **By day Dump only collects notes** (`isDaytime` in `lib/dates.ts`, 5:00–17:00): for today the main button and `Ctrl/Cmd+Enter` keep the text as a note; an entry is written in the evening, at night, or for an earlier day. Until 5:00 the Dump page is still about the day that has just ended (`writingDay`), while the Calendar and the server go on at midnight.
- **Quick notes (`DayNote`)**: kept on the Dump page without AI and shown on a yellow sheet behind the prompt bar (`components/DayNotes.tsx`): the last three (two on a phone), the older ones folded. The sheet never scrolls inside; the page gets longer by `--notes-room`. `lib/noteSheet.ts` moves it: a kept text flies from the field to its row, rows glide, the last one takes the sheet away. An entry takes them in by `note_ids`, and only then are they deleted, in the same transaction.
- **The Dump page loads in one request** (`GET /api/dump/<date>/`, `dump_view`): the free server is slow at several at once, so add what the page needs there. `lib/dayMemory.ts` keeps the days already shown and Dump opens from it at once, then asks the server; every request that changes something empties it (`apiRequest`).
- **Log list**: `GET /api/logs/` sends whole months until there are 30 days (`archive_page`), and `?before=` the rest, always without the texts (`ArchiveLogSerializer`). The chart and the numbers still use every day.
- **Questions to a long archive**: the AI first names what to search for, then gets the days that match (`_choose_entries`). A further question brings the earlier ones along (`earlier`, `read_earlier`); the server keeps none of them.
- **Search** (`journal/services/search.py`): the Log and the quick search find days with `search_days`, and `explain_match` gives the words around the match when the row does not show them.
- **Year review** (`journal/services/years.py`): like the week review, but without points and comparisons on purpose.
- **GitHub** (`journal/services/github.py`): only reads commit messages, without the signatures of people (`read_message`), only from `api.github.com`, only when the user presses "Last commit" or opens the list to choose one. `told_in` names the update that already tells about a commit, found by `ProjectChangelog.github_sha` (the newest commit it tells about) or by the line in its notes. The repository's name never reaches the public page.
- **Sections of an update** that Folio structures stand by tag in the order of `CHANGELOG_TAGS` (`synthesize_project_changelog`); a hand-written update keeps its own order. In the feed a long update is folded to `--update-limit`, and a click on it opens it (`components/UpdateCard.tsx`); the public page shows updates in full.
- **Backup** (`journal/services/backup.py`): export and import share one format (`FORMAT`); a new field of a day, item or project belongs in both. Import only adds and never replaces.
- **Week review** (`journal/services/weeks.py`): numbers and pillar balance are computed; only the short text is the AI's, written once the week is over and stored in `WeekReview` until its days change. Without a key there is no text, never an invented one.
- **Public project page** (`/p/<share_token>`): only what `PublicProjectSerializer` lists. Closing it deletes the token.
- **Offline**: `frontend/public/sw.js` stores only the empty app, never `/api`. Notes sent offline wait in `lib/outbox.ts`, those kept by day apart from those for an entry, and are added to the day, never put over it.
- **Email**: `send_reminders` (cron) and forgotten passwords; `EMAIL_AVAILABLE` tells the interface whether the server can send.
- **Notifications** (`accounts/push.py`, `lib/push.ts`, `public/sw.js`): Web Push without a message inside; the service worker holds the text. The key comes from `SECRET_KEY`, and only known push services are ever called (`SERVICES`).
- **Server** (`Dockerfile`, `deploy/`): one image; with `FRONTEND_DIST` Django also serves the built interface (`config/urls.py`, WhiteNoise), and Caddy in front does HTTPS. It runs one process with threads, because sign-in attempts are counted in its memory.
- **Free hosting** (`render.yaml`): Render and Neon. The address comes from `RENDER_EXTERNAL_HOSTNAME`; with `REMINDERS_BY_PING` an outside timer opens `/api/reminders/`, which asks the database at most once in half an hour so that Neon can sleep. Nothing else may query the database on a timer.
- **Privacy page** (`/privacy`, `pages/PrivacyPage.tsx`): linked from Google's consent screen. When Folio starts to keep, send or receive something new, change the text and `UPDATED` with it.
- **Logs**: with `DEBUG=False` everything goes to the output of the process. Log only names, statuses and ids: never notes, addresses with a query, keys or tokens.
- **Languages** (English and Ukrainian): the English text in the code is the key. Interface: `t()`, `many()`, `rich()` from `frontend/src/lib/i18n.ts` with `locales/uk.ts`; a missing translation does not compile, and text after `|` in a key is only context. Server: `tr()`, `tr_many()` from `accounts/texts.py` with `texts_uk.py` (`accounts/test_language.py` finds missing ones); never call them at the top of a module. The user's `language` wins, then the `folio_language` cookie, then the browser. Address people with «ви» and without a gender. Newsreader and DM Sans have no Cyrillic, so `html[lang='uk']` uses Source Serif 4 and Onest; check long Ukrainian words at 360px.
- **Themes** (light and dark): every colour in the CSS is a variable or a `light-dark(light, dark)` pair; the list is at the top of `frontend/src/index.css`. `lib/theme.ts` puts `data-theme` on the page (kept on the device; Settings has Auto, Light, Dark), and a dialog takes the scheme of its own colour. In the dark a fill of `--ink-primary` is light, so what lies on it uses `--on-ink`, never white. Icon pictures get the class `icon`. The pastel `--nav-*` colours are the same in both themes and always carry their own dark ink. Check new things in both.
- **Integrations**: Google OAuth2 & Calendar API (isolated secondary calendar), configurable LLM API with Structured Outputs.

## 5. Development Commands
```bash
make db        # start local PostgreSQL 18
make setup     # venv, pip install, backend/.env, createdb, migrate, npm install
make backend   # Django + DRF on http://127.0.0.1:8000
make frontend  # Vite on http://localhost:5173 (proxies /api, /admin, /media, /static)
make test      # Django tests
make e2e       # interface tests (Playwright, frontend/e2e) on the built app
make check     # Django checks, migration drift check, oxlint, tsc + vite build
```

## 6. UI Interaction Rules (Strict)
- **NO hover lift on cards or buttons**: NEVER use vertical lift (`translateY`), scale-up (`scale`), or elevated hover shadows on cards, buttons, pills, or interactive rows on `:hover`.
- **Hover feedback MUST be color/darkening only**: Express hover states strictly through subtle darkening or color/background/border transitions (`background-color`, `color`, `border-color`, `filter: brightness(...)`).
- **Button hover, three kinds**: (1) coloured buttons and black buttons swap their background and text colours; (2) white outlined buttons turn black with white text; (3) quieter controls (icons, menus, toolbars, grey fills, choices, text) only darken. Kinds 1 and 2 are defined once at the end of `frontend/src/interactions.css`; add new button classes there. Cards, day cells and rows only darken.
- **Dialogs grow out of their button**: always use `components/Modal.tsx`. Like the iPhone's Dynamic Island, `lib/island.ts` keeps one corner of the card on the same corner of the clicked button, lets the rest swell out of it like a drop of jelly and sucks it back on close (`lib/jelly.ts` draws the soft skin while the real card stands still under it, then the CSS box takes over without a jump); the page behind is neither blurred nor dimmed (a plain fade when there is no visible button or motion is reduced). The card takes the fill and border its button has at rest; `data-tone` (`light`, `tinted`, `dark`) in `interactions.css` recolours what is inside, so dialog content must use the colour variables, not fixed colours. Do not call `showModal()` directly.
- **Dialogs report their own result**: pass `saving` and `doneLabel` to `Modal`. The card shrinks to a pill (spinner, then a check mark) and folds into the button; when saving fails it shakes and opens again with the typed text. Do not add a success toast that says the same. A question inside an open dialog (such as removing) changes the content of the same card through `view`; it does not open a second dialog.
- **The Dump page answers with the island**: `lib/dumpIsland.ts` (motion in `lib/inkMotion.ts`) folds the prompt bar into a pill while the AI works, then a drop from it becomes the cards or the new checklist row. It finds elements by the class names in `FIND`, only sets inline styles and `data-island`, and gives everything back at the end; the page must update inside its callbacks with `flushSync`. `Ctrl/Cmd+Enter` sends, `Enter` is a new line. Do not add a success toast that says the same.
- **Publishing an update plays the same way**: `lib/updateIsland.ts` folds the sheet into a pill, and a drop from it becomes the version of the new update. The pill itself is shared with Dump (`lib/pillLabel.ts`). Its layers lie inside `.proj-devlog-col`, so the page may scroll meanwhile. A long update opens on a spring that can be turned around halfway (`lib/unfold.ts`).
- **The prompt bar stands above the phone's keyboard**: `lib/keyboardDock.ts` follows the visual viewport and sets `is-docked` (`phone.css`). Call its `release` before anything else moves the bar. Text in it is 16px on a phone, or iOS zooms in; `main.tsx` stops that zoom for the other fields.
- **The open day in the calendar shows as many items as fit** (`showRowsThatFit`); only the rest hide behind "Show all".
- **The phone calendar is the whole screen**: a day opens `components/DaySheet.tsx` over it, with three stops (`closed`, `half`, `full`). It is dragged by its top strip, and half open by any part; the strip, the close button and `Escape` do the same without a drag. The calendar scrolls the chosen week above the half-open sheet.
- **Choices share one look**: a choice between options is `components/Segmented.tsx`: plain words and one flat pill in `--page-accent`, the colour of the page in the main navigation (the Log filters look the same). No track, border or shadow.
- **Dictation** (`lib/useDictation.ts`): words stand in the field while they are said, at the cursor, and the field always holds the whole text. A browser ends a recognition after a pause, so the next one starts by itself; what the user types or where they put the cursor meanwhile is respected. `lib/spokenLayer.ts` only draws the words appearing over the transparent text of the field: its text must have the same metrics as the field and `.caret-mirror`. `lib/spokenText.ts` joins and fits the words, also for Chrome on Android, which repeats them.
- **Typing anywhere on Dump** goes to the field (`useTypingAnywhere`); a kept note is changed in its own row.
- **The article editor is one document**: `lib/blockEditing.ts` holds what `## `, `- `, `Backspace`, `Enter` and `/` do, as functions of the blocks alone; photos are dropped or pasted anywhere on the page.
- **Fields grow with their text**: use `components/AutoTextarea.tsx` (`oneLine` for a long line without breaks). A field never has a handle to resize it by hand.
- **The next update is a sheet, not a card**: on Projects it has the colour of its project, and the text lies on it without a frame. Photos come in through `PhotoArea` (`components/Photos.tsx`): the button, dropping anywhere on the form, or pasting.
- **Projects on a desktop are two panes** (`desktop.css`): the list and the chosen project scroll apart, and the page stands still. The project goes up to the top of the window, under the navigation; a phone and a low window have one scroll. Whatever scrolls the page to a place asks `lib/scroller.ts` what to scroll.
- **The user's own order of projects** (`Project.sort_order`, `PUT /api/projects/order/`): dragged with `lib/dragSort.ts` (a finger rests on it first), or moved from the menu. Once something was moved, work on a project no longer changes its place; a new one comes first.
- **Settings are sections, not a list** (`SettingsPage.tsx`): each says on the left what it is set to, and the chosen one is a sheet in its own colour. The section is in the address (`?section=`), so link to the right one. A new setting joins a section; the length of a pillar's bar is its weight.
- **Photos of an update are small prints** (`.update-photos`), the same as in the form. A click grows the print itself into the whole photo over a dimmed page and closing lays it back (`components/PhotoViewer.tsx`): the only dialog that is not `Modal`.
- **Desk objects fall once per page load**: `lib/deskPhysics.ts` keeps the desk while other pages are open and puts it back as it was; a new layout later only fades in.
- **A desktop page has one main card**: `frontend/src/desktop.css` (≥ 861px) keeps a card for the main thing on the page (the bar and two cards on Dump, the open day in Calendar, the chart in Log, the text in editors, the sheet of the new update in Projects); everything beside it lies on the page, and rows inside are parted by a hairline, never boxed as tiles.
- **The first page is a desk and coloured sheets** (`pages/LandingPage.tsx`, `landing.css`): one question over the pile of desk objects, then sheets in the colours of the navigation slide over it. One thought and one picture per sheet; nothing waits for scrolling to appear.
- **New features join what is there**: a week opens in `useWeekDialog` from the Calendar, Log and Dump, a year in `useYearDialog` from the Log and Dump; questions use the Log's search field (a text ending with `?`); Dump has one line for looking back (notes left on an earlier day, or else the year at its end, the finished week, or this day a month or a year ago). Prefer that to new pages, cards or navigation items.
- **Links are links**: whatever opens a page of Folio is an `<a>` with `linkTo` (`lib/links.ts`), so `Ctrl/Cmd` + click opens a tab. Buttons are for actions.
- **Quick search and shortcuts** (`components/JumpDialog.tsx`, `lib/shortcuts.ts`): `Ctrl/Cmd+K` finds days, projects, pages and actions, `?` lists the shortcuts (on Dump, where plain keys are text, `Ctrl/Cmd+/`). Letters are read by `code`, so they work in the Ukrainian layout. A page adds its own with `useShortcut`; add it to `KEYS` too.
- **Bold, italics and links in a text** are read only by `lib/inline.ts`, for the page and for Copy (`lib/copyText.ts`); only `http(s)` addresses become links.
- **The title of a day** is changed where it stands (`components/DayTitle.tsx`). Photos of an article open with `usePhotoViewer`, as in Projects.
- **A finger turns the month** in the phone calendar (`lib/monthSwipe.ts`); up and down stays scrolling.
- **A phone shows one quiet layer**: `frontend/src/phone.css` (loaded last, ≤ 860px) takes the tiles, shadows and repeated numbers off the page styles: rows parted by a hairline, one frame at most, pillar weights only in Settings (`.pillar-weight`), secondary details marked `phone-hide`. Calendar cells there show only the day and its points; the title is in the day sheet. Put phone-only looks in this file.
