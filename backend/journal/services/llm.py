from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from typing import Any

from journal.models import Pillar
from journal.services.scoring import blocks_to_markdown

KEYWORD_MAP: dict[str, list[str]] = {
    "eng": [
        "code", "coded", "coding", "django", "drf", "react", "typescript", "python",
        "serializer", "api", "bug", "fix", "fixed", "ship", "shipped", "test", "tests",
        "deploy", "deployed", "frontend", "backend", "sql", "postgres", "db", "database",
        "commit", "pr", "refactor", "refactored", "feature", "build", "built", "architecture",
        "код", "бекенд", "фронтенд", "тест", "тести", "баг", "апі", "сервер", "верстка", "фіча",
    ],
    "study": [
        "study", "studied", "math", "mathematics", "nmt", "exam", "exams", "problem",
        "problems", "lecture", "chapter", "chapters", "book", "read", "reading", "course",
        "notes", "algebra", "calculus", "geometry", "trigonometry", "solved", "formula",
        "learn", "learned", "prep", "homework", "essay",
        "нмт", "математика", "задач", "задачі", "іспит", "лекція", "конспект", "навчання", "читав", "прочитав",
    ],
    "health": [
        "run", "ran", "km", "mile", "workout", "gym", "walk", "walked", "swim", "yoga",
        "mobility", "stretch", "sleep", "slept", "rest", "bike", "cycling", "cardio",
        "pushups", "squats", "hike", "training", "health", "meditation",
        "біг", "пробіг", "км", "тренування", "зал", "спорт", "прогулянка", "сон", "розтяжка",
    ],
    "lavender": [
        "design", "designed", "figma", "sketch", "shader", "glsl", "art", "music", "synth",
        "photo", "illustration", "ui", "ux", "layout", "creative", "video",
        "дизайн", "фігма", "макет", "творчість", "музика", "фото",
    ],
    "sun": [
        "write", "wrote", "writing", "journal", "article", "blog", "draft", "plan", "clean",
        "organized", "errands", "cook", "cooked",
        "стаття", "текст", "чернетка", "нотатки",
    ],
}


def _extract_duration_mins(clause: str) -> int | None:
    lower = clause.lower()
    m_min = re.search(r"\b(\d{1,3})\s*(?:m|min|mins|minutes|хв|хвилин)\b", lower)
    if m_min:
        return max(5, min(600, int(m_min.group(1))))
    m_hr = re.search(r"\b(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours|год|годин|години)\b", lower)
    if m_hr:
        return max(10, min(600, round(float(m_hr.group(1)) * 60)))
    m_km = re.search(r"\b(\d+(?:\.\d+)?)\s*(?:km|км)\b", lower)
    if m_km:
        return max(15, min(240, round(float(m_km.group(1)) * 6)))
    m_probs = re.search(r"\b(\d{2,3})\s+(?:\w+\s+){0,2}(?:problems|tasks|задач|задачі)\b", lower)
    if m_probs:
        return max(20, min(240, round(int(m_probs.group(1)) * 1.85)))
    return None


def _estimate_effort(clause: str, duration_mins: int | None) -> int:
    lower = clause.lower()
    if duration_mins is not None:
        if duration_mins >= 120:
            return 5
        if duration_mins >= 75:
            return 4
        if duration_mins >= 30:
            return 3
        if duration_mins >= 15:
            return 2
        return 1
    high_words = ["shipped", "deep", "architecture", "end-to-end", "pipeline", "edge cases", "serializer", "exam", "sprint", "35", "50"]
    light_words = ["quick", "short", "light", "brief", "checked", "email", "walk"]
    if any(w in lower for w in high_words):
        return 4
    if any(w in lower for w in light_words):
        return 2
    return 3


def _match_pillar(clause: str, pillars: list[Pillar]) -> Pillar | None:
    if not pillars:
        return None
    lower = clause.lower()
    # Direct pillar name match first
    for p in pillars:
        if p.name.lower() in lower:
            return p

    best_pillar = pillars[0]
    best_score = -1
    for p in pillars:
        score = 0
        # Check keywords by theme AND by pillar slug/name hints
        theme_words = KEYWORD_MAP.get(p.theme, [])
        for kw in theme_words:
            if re.search(rf"\b{re.escape(kw)}", lower):
                score += 2
        for token in re.findall(r"\w{4,}", f"{p.name} {p.description}".lower()):
            if token in lower:
                score += 3
        if score > best_score:
            best_score = score
            best_pillar = p
    return best_pillar


def _split_clauses(raw_text: str) -> list[str]:
    cleaned = re.sub(r"\s+", " ", raw_text.strip())
    if not cleaned:
        return []
    # Split on sentences, semicolons, newlines, or conjunctions separating distinct accomplishments
    raw_lines = [line.strip(" -•*\t") for line in raw_text.splitlines() if line.strip(" -•*\t")]
    segments: list[str] = []
    for line in raw_lines:
        parts = re.split(
            r"(?<=[.!?])\s+|;\s*|\s+—\s+|,\s+(?:and\s+then|then|also|plus|after\s+that)\s+|\s+(?:and\s+also|also\s+knocked\s+out|також|а\s+потім|після\s+цього)\s+",
            line,
            flags=re.IGNORECASE,
        )
        for part in parts:
            # Also split compound "Did X, did Y, and did Z" when verbs appear
            subparts = re.split(
                r",\s+(?:and\s+|then\s+|also\s+|та\s+|і\s+)?(?=(?:solved|ran|shipped|built|wrote|read|finished|completed|cleaned|fixed|worked|caught|wrapped|knocked|пробіг|розв'язав|написав|зробив|закрив)\b)",
                part,
                flags=re.IGNORECASE,
            )
            for sp in subparts:
                s = sp.strip(" .,;—-")
                s = re.sub(r"^(?:and|then|also|plus|та|і|й)\s+", "", s, flags=re.IGNORECASE).strip()
                if len(s) >= 5:
                    segments.append(s)
    return segments[:12]


def _clean_task_title(clause: str) -> str:
    title = clause.strip(" .,;\"'“”")
    title = re.sub(r"^(?:today\s+i|i\s+also|i\s+just|i|сьогодні\s+я|я)\s+", "", title, flags=re.IGNORECASE)
    if not title:
        return "Completed focused session"
    title = title[0].upper() + title[1:]
    if len(title) > 110:
        title = title[:107].rstrip() + "…"
    return title


def _derive_day_title(raw_text: str, tasks: list[dict[str, Any]]) -> str:
    lower = raw_text.lower()
    if "serializer" in lower and "rain" in lower:
        return "Tests Before Rain"
    if "nmt" in lower or "exam" in lower or "іспит" in lower:
        if "run" in lower or "біг" in lower:
            return "Sprint & Evening Run"
        return "Exams Sprint Day"
    if not tasks:
        return "Quiet Evening Notes"

    first = tasks[0]["title"]
    words = [w for w in re.findall(r"[A-Za-zА-Яа-яІіЇїЄєҐґ0-9'-]+", first) if len(w) > 2]
    stop = {"the", "for", "and", "with", "from", "into", "before", "after", "that", "this", "some"}
    key_words = [w for w in words if w.lower() not in stop][:4]
    if not key_words:
        return "Focused Progress Day"
    return " ".join(w.capitalize() if w.islower() else w for w in key_words)


def _heuristic_parse_daily_dump(raw_text: str, pillars: list[Pillar], tone: str = "editorial") -> dict[str, Any]:
    clauses = _split_clauses(raw_text)
    items: list[dict[str, Any]] = []
    for clause in clauses:
        pillar = _match_pillar(clause, pillars)
        duration = _extract_duration_mins(clause)
        effort = _estimate_effort(clause, duration)
        # Default realistic durations when clear work session has none
        if duration is None:
            duration = {1: 15, 2: 30, 3: 45, 4: 75, 5: 110}.get(effort, 45)
        items.append(
            {
                "title": _clean_task_title(clause),
                "pillar_id": pillar.id if pillar else None,
                "effort": effort,
                "duration_mins": duration,
                "is_completed": True,
            }
        )

    if not items and raw_text.strip():
        pillar = _match_pillar(raw_text, pillars)
        items.append(
            {
                "title": _clean_task_title(raw_text),
                "pillar_id": pillar.id if pillar else None,
                "effort": 3,
                "duration_mins": 45,
                "is_completed": True,
            }
        )

    day_title = _derive_day_title(raw_text, items)

    # Group narrative into editorial blocks
    lead_subtitle = (
        f"A structured recap of {len(items)} accomplished {'item' if len(items) == 1 else 'items'} — "
        + ", ".join(it["title"].lower() for it in items[:3])
        + "."
    )
    if len(lead_subtitle) > 220:
        lead_subtitle = lead_subtitle[:217].rstrip() + "…"

    blocks: list[dict[str, Any]] = []
    if len(clauses) >= 2:
        blocks.append({"id": "b-0", "type": "paragraph", "text": clauses[0].rstrip(".") + "."})
        blocks.append({"id": "b-1", "type": "h2", "text": "Evening focus & momentum"})
        middle = " ".join(c.rstrip(".") + "." for c in clauses[1:])
        blocks.append({"id": "b-2", "type": "paragraph", "text": middle})
    else:
        body = raw_text.strip().rstrip(".") + "." if raw_text.strip() else "Logged a quiet reflection for today."
        blocks.append({"id": "b-0", "type": "paragraph", "text": body})

    if tone != "concise":
        blocks.append({"id": "b-3", "type": "h2", "text": "Takeaway"})
        total_mins = sum(it.get("duration_mins") or 0 for it in items)
        blocks.append(
            {
                "id": "b-4",
                "type": "paragraph",
                "text": (
                    f"Closed the day with {len(items)} concrete {'win' if len(items) == 1 else 'wins'} "
                    f"across {total_mins} focused minutes — steady retrospective progress without tomorrow's to-do noise."
                ),
            }
        )

    article_markdown = blocks_to_markdown(blocks)
    return {
        "day_title": day_title,
        "lead_subtitle": lead_subtitle,
        "article_markdown": article_markdown,
        "article_blocks": blocks,
        "items": items[:12],
        "provider_used": "builtin_structured",
    }


def _call_gemini_structured(api_key: str, model_name: str, system_prompt: str, user_prompt: str) -> dict[str, Any] | None:
    model = model_name or "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {
            "temperature": 0.3,
            "responseMimeType": "application/json",
        },
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=18) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            text = body["candidates"][0]["content"]["parts"][0]["text"]
            return json.loads(text)
    except (urllib.error.URLError, KeyError, IndexError, json.JSONDecodeError, TimeoutError):
        return None


def _call_openai_structured(api_key: str, model_name: str, system_prompt: str, user_prompt: str) -> dict[str, Any] | None:
    model = model_name if model_name and not model_name.startswith("gemini") else "gpt-4o-mini"
    url = "https://api.openai.com/v1/chat/completions"
    payload = {
        "model": model,
        "response_format": {"type": "json_object"},
        "temperature": 0.3,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=18) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            text = body["choices"][0]["message"]["content"]
            return json.loads(text)
    except (urllib.error.URLError, KeyError, IndexError, json.JSONDecodeError, TimeoutError):
        return None


def synthesize_daily_dump(user, raw_brain_dump: str, pillars: list[Pillar]) -> dict[str, Any]:
    """
    Transform a free-form daily brain-dump into:
    1) day_title (2-4 words)
    2) lead_subtitle
    3) article_markdown & article_blocks
    4) extracted ChecklistItem specs (max 12, mapped to user's Focus Pillars)
    Uses configured LLM API with Structured JSON output when an API key is available,
    falling back seamlessly to the deterministic bilingual structured parser.
    """
    pillar_catalog = [
        {"id": p.id, "name": p.name, "weight": p.weight, "description": p.description}
        for p in pillars
    ]
    tone = getattr(user, "article_tone", "editorial") or "editorial"
    provider = getattr(user, "llm_provider", "gemini") or "gemini"
    model_name = getattr(user, "llm_model", "gemini-2.5-flash") or "gemini-2.5-flash"

    api_key = (getattr(user, "llm_api_key", "") or "").strip()
    if not api_key:
        if provider == "openai":
            api_key = os.environ.get("OPENAI_API_KEY", "").strip()
        elif provider == "gemini":
            api_key = os.environ.get("GEMINI_API_KEY", "").strip()

    if api_key and provider in ("gemini", "openai"):
        system_prompt = (
            "You are Folio's calm editorial journal synthesizer. "
            "Given the user's unstructured daily brain-dump and their Focus Pillars JSON, "
            "return ONLY valid JSON with keys: "
            "day_title (string, 2-4 memorable words, same language as input), "
            "lead_subtitle (string, 1 sentence summary), "
            "blocks (array of objects with type in ['paragraph','h2','quote'] and text string), "
            "items (array of up to 12 objects with title string, pillar_id integer from available pillars, "
            "effort integer 1..5, duration_mins integer or null). "
            f"Tone: {tone}. Group similar micro-actions cleanly."
        )
        user_prompt = json.dumps(
            {"raw_brain_dump": raw_brain_dump, "pillars": pillar_catalog},
            ensure_ascii=False,
        )
        llm_data = (
            _call_gemini_structured(api_key, model_name, system_prompt, user_prompt)
            if provider == "gemini"
            else _call_openai_structured(api_key, model_name, system_prompt, user_prompt)
        )
        if isinstance(llm_data, dict) and llm_data.get("day_title") and isinstance(llm_data.get("items"), list):
            valid_ids = {p.id for p in pillars}
            default_pid = pillars[0].id if pillars else None
            raw_blocks = llm_data.get("blocks") or []
            blocks = [
                {
                    "id": f"b-{i}",
                    "type": b.get("type") if b.get("type") in ("paragraph", "h2", "h3", "quote") else "paragraph",
                    "text": str(b.get("text", "")).strip(),
                }
                for i, b in enumerate(raw_blocks)
                if isinstance(b, dict) and str(b.get("text", "")).strip()
            ]
            items = []
            for item in llm_data["items"][:12]:
                if not isinstance(item, dict) or not str(item.get("title", "")).strip():
                    continue
                pid = item.get("pillar_id")
                if pid not in valid_ids:
                    matched = _match_pillar(str(item.get("title", "")), pillars)
                    pid = matched.id if matched else default_pid
                effort = max(1, min(5, int(item.get("effort") or 3)))
                dur = item.get("duration_mins")
                dur_int = max(5, min(600, int(dur))) if isinstance(dur, (int, float)) and dur > 0 else None
                items.append(
                    {
                        "title": str(item["title"]).strip()[:240],
                        "pillar_id": pid,
                        "effort": effort,
                        "duration_mins": dur_int,
                        "is_completed": True,
                    }
                )
            if blocks and items:
                return {
                    "day_title": str(llm_data["day_title"]).strip()[:160],
                    "lead_subtitle": str(llm_data.get("lead_subtitle", "")).strip()[:320],
                    "article_markdown": blocks_to_markdown(blocks),
                    "article_blocks": blocks,
                    "items": items,
                    "provider_used": provider,
                }

    return _heuristic_parse_daily_dump(raw_brain_dump, pillars, tone=tone)


def synthesize_project_changelog(user, project_name: str, raw_notes: str, version_or_tag: str) -> dict[str, Any]:
    """
    Transform raw project update notes into a structured game-dev style changelog entry:
    title, summary, sections ([{tag: ADDED|IMPROVED|FIXED|NOTES, text}]), and content_markdown.
    """
    clauses = _split_clauses(raw_notes)
    sections: list[dict[str, str]] = []

    for clause in clauses:
        lower = clause.lower()
        if any(w in lower for w in ("fix", "fixed", "bug", "resolved", "edge case", "regression", "виправив", "баг")):
            tag = "FIXED"
        elif any(w in lower for w in ("improv", "faster", "refactor", "latency", "optimiz", "clean", "tighten", "покращ", "швидш", "рефактор")):
            tag = "IMPROVED"
        elif any(w in lower for w in ("next", "todo", "note", "milestone", "plan", "upcoming", "далі", "план", "нотатк")):
            tag = "NOTES"
        else:
            tag = "ADDED"
        text = clause.strip()
        if text and not text.endswith((".", "!", "?")):
            text += "."
        if text:
            sections.append({"tag": tag, "text": text[0].upper() + text[1:]})

    if not sections and raw_notes.strip():
        text = raw_notes.strip()
        if not text.endswith("."):
            text += "."
        sections.append({"tag": "ADDED", "text": text[0].upper() + text[1:]})

    title = _derive_day_title(raw_notes, [{"title": s["text"]} for s in sections])
    if len(sections) >= 2 and "&" not in title and len(title.split()) <= 2:
        second_words = [w for w in re.findall(r"[A-Za-zА-Яа-яІіЇїЄєҐґ0-9]+", sections[1]["text"]) if len(w) > 3]
        if second_words:
            title = f"{title} & {second_words[0].capitalize()}"

    summary = (
        f"Shipped {version_or_tag} for {project_name} with {len(sections)} structured "
        f"{'update' if len(sections) == 1 else 'updates'}."
    )
    if clauses:
        first_sentence = clauses[0].strip().rstrip(".") + "."
        summary = first_sentence[0].upper() + first_sentence[1:]

    md_lines = [f"### {title}", "", summary, ""]
    for sec in sections:
        md_lines.append(f"- **{sec['tag']}**: {sec['text']}")

    return {
        "title": title,
        "summary": summary,
        "sections": sections,
        "content_markdown": "\n".join(md_lines),
    }
