<div align="center">

<img src="frontend/src/assets/brand/folio-mark.svg" width="96" alt="Folio logo" />

# Folio

**A to-do list in reverse.**

In the evening you write a few messy sentences about your day. Folio turns them into a short article, a list of what you did and a score. No plans, no deadlines, only what has already happened.

[![Checks](https://github.com/ttjelky/Folio/actions/workflows/ci.yml/badge.svg)](https://github.com/ttjelky/Folio/actions/workflows/ci.yml)
![Django](https://img.shields.io/badge/Django-6-092E20?style=flat&logo=django&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=flat&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=flat&logo=vite&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-4169E1?style=flat&logo=postgresql&logoColor=white)

**[Open Folio](https://folio-7jkz.onrender.com)** · [Case study](https://ttjelky.github.io/portfolio/en/work/folio/) · [Features](#features) · [Getting started](#getting-started) · [Deploy](docs/DEPLOY.md) · [Architecture](AGENTS.md)

<img src="docs/screenshots/dump.webp" width="100%" alt="Main screen: a text field, today's article, the list of things done and objects lying on the desk" />

<sub>The live app runs on a free server that falls asleep: the first page may take up to a minute.</sub>

</div>

## Why

Every evening a to-do list reminds you of what you didn't get to. Folio does the opposite: the day ends with proof that it wasn't wasted, and the proof adds up.

## How it works

```
messy notes → AI: title, article, things done → a formula scores the day
            → calendar, log and project updates
```

The AI only writes and sorts. The score is always computed by a formula: effort × the weight of the area of life it belongs to. Without an AI key, simple rules split the notes into items and the text stays as you wrote it.

## Features

| Calendar | Article of the day |
|:-:|:-:|
| <img src="docs/screenshots/calendar.webp" alt="A month with a title and points in every day, and the open day beside it" /> | <img src="docs/screenshots/article.webp" alt="The article of one day with its contents, a quote and a photo" /> |
| Every day has a title and points, every week an average | Headings, quotes and photos, and everything can be edited |

**You against yourself.** A day is compared with the one before it and a week with the last one. Rest and sick days stay out of every comparison.

| Log | Week review |
|:-:|:-:|
| <img src="docs/screenshots/log.webp" alt="The archive of days with a chart of scores" /> | <img src="docs/screenshots/week.webp" alt="A review of one week over the calendar" /> |
| All days with a chart and search; end the search with `?` to ask a question | A finished week, and a whole year, in one card |

<img src="docs/screenshots/projects.webp" width="100%" alt="Projects with a feed of updates, like patch notes" />

**Patch notes for your projects.** Each project has its own feed: added, improved, fixed. Write an update yourself or let the AI shape it from rough notes, from things done on your days or from GitHub commits. A project can be shared by a private link.

<img src="docs/screenshots/landing.webp" width="100%" alt="The first page: one question, What did you do today?, over a pile of desk objects" />

<div align="center">
<img src="docs/screenshots/phone.webp" width="85%" alt="Folio on a phone: the main screen, the calendar and an open day" />
</div>

**And also**

- English and Ukrainian; an entry is written in the language of your notes, whatever the interface speaks
- One-way sync to a separate Google Calendar
- Gemini, OpenAI or Claude with your own key, stored encrypted
- Installs on a phone, opens offline and adds what you wrote once you are back online
- Evening reminders by email or notification
- The whole journal exports to one file and imports back
- A desk with real physics: pick up the camera, the mug or the bananas and throw them

## Stack

| Part | Built with |
| :--- | :--- |
| Interface | React 19, TypeScript, Vite 8, Matter.js, plain CSS |
| Server | Python 3.13, Django 6.1, Django REST Framework |
| Data | PostgreSQL 18, AI keys and Google tokens encrypted at rest |
| Quality | Django tests, Playwright, Oxlint, GitHub Actions |
| Hosting | Render and Neon, or Docker Compose with Caddy, automatic HTTPS and daily backups |

## Getting started

You need Python 3.13+, Node 24 and PostgreSQL 18.

```bash
make db        # start PostgreSQL
make setup     # dependencies, backend/.env with fresh secrets, the database
make backend   # http://127.0.0.1:8000
make frontend  # http://localhost:5173
```

Open http://localhost:5173 and create an account. To look around first, load the sample notebook.

Windows, Google Calendar, email and tests are covered in [Development](docs/DEVELOPMENT.md).

## More

- [Development](docs/DEVELOPMENT.md): setup on every system, integrations, tests
- [Putting Folio on a server](docs/DEPLOY.md): free on Render and Neon, or one command on a server of your own
- [Architecture and rules](AGENTS.md)
- [Product brief](docs/BRIEF.md)

## License

[MIT](LICENSE)
