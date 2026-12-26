"""The sample notebook in Ukrainian. The keys are the texts of demo.py exactly as they stand there."""

SAMPLE_UK: dict[str, str] = {
    "Project Skeleton": "Каркас проєкту",
    "Initialized Django 6 + Vite 8 monorepo": "Створено репозиторій: Django 6 і Vite 8",
    "Reviewed linear algebra set": "Повторення лінійної алгебри",
    "Auth Session Flow": "Вхід і сесії",
    "Built session + CSRF auth endpoints": "Вхід через сесії та захист CSRF",
    "Evening 4km run": "Вечірня пробіжка, 4 км",
    "Trigonometry Block": "Синуси й косинуси",
    "Solved 28 trigonometry identities": "Розв’язано 28 тригонометричних тотожностей",
    "Mobility & stretching": "Розминка й розтяжка",
    "Pillar Weights Schema": "Ваги сфер",
    "Designed Focus Pillar multiplier tables": "Продумано таблиці з вагами сфер",
    "Read 2 systems chapters": "Прочитано 2 розділи про системи",
    "Quiet Sunday Walk": "Тиха недільна прогулянка",
    "Long park walk without screens": "Довга прогулянка парком без екранів",
    "Typography Tokens": "Шрифти й розміри",
    "Configured Newsreader + DM Sans + JetBrains Mono": "Підібрано й підключено шрифти",
    "Calculus derivatives drill": "Вправи на похідні",
    "Postgres Migrations": "Міграції Postgres",
    "Verified zero-drift migration checks": "Перевірено, що міграції збігаються з моделями",
    "Evening run 5km": "Вечірня пробіжка, 5 км",
    "Stereometry Sketches": "Перерізи від руки",
    "Hand-drew 14 stereometry cross-sections": "Накреслено 14 перерізів від руки",
    "Core workout": "Тренування на прес",
    "Landing Chapters": "Перша сторінка",
    "Shipped editorial landing chapters 01–04": "Готова перша сторінка сайту",
    "Formula review": "Повторення формул",
    "Mock Exam Sprint": "Пробний іспит",
    "Full timed NMT math practice variant": "Повний варіант НМТ з математики на час",
    "Recovery walk": "Спокійна прогулянка",
    "OAuth Sync Shipped": "Google Календар працює",
    "Wired isolated Google Calendar creation flow": "Створено окремий календар у Google",
    "20 algebra problems": "20 задач з алгебри",
    "Schema Cleanup": "Лад у базі даних",
    "Normalized ChecklistItem sort ordering": "Упорядковано сортування пунктів",
    "30m tempo run": "Темповий біг, 30 хв",
    "Light Reading Day": "День із книжкою",
    "Low-energy midweek recharge with two focused study chapters": "Спокійний день і два розділи підручника",
    "Early screen-off & stretch": "Рання перерва від екрана й розтяжка",
    "Baseline Math Lab": "Середнє за 7 днів",
    "Tested 7-day rolling baseline edge cases": "Перевірено крайні випадки середнього за 7 днів",
    "Derivative tangent-line set": "Задачі на дотичну й похідну",
    "Exams Sprint Day": "Ривок перед іспитом",
    "Solved 40 NMT practice tasks back-to-back": "Розв’язано 40 завдань НМТ поспіль",
    "4km evening jog": "Легкий біг увечері, 4 км",
    "Sunday Recovery": "Неділя для відновлення",
    "Reviewed weekly weak-spot notebook": "Розібрано слабкі місця за тиждень",
    "Long mobility reset": "Довга розтяжка",
    "DRF API & Docs": "API та документація",
    "Documented REST payloads for Calendar & Log": "Описано API для календаря й архіву",
    "Logarithmic inequalities drill": "Вправи на логарифмічні нерівності",
    "LLM Parser Deep Dive": "Розбір нотаток",
    "Built end-to-end /api/logs/parse/ pipeline with effort scoring": "Готовий розбір нотаток від тексту до балів",
    "Reviewed linear algebra notes": "Перечитано конспект з лінійної алгебри",
    "Evening mobility session": "Вечірня розминка",
    "Strict JSON Output": "Чіткий формат відповідей",
    "Enforced strict JSON schema outputs for day titles and checklist extraction": "Налаштовано чіткий формат для назв дня і списку справ",
    "Timed 25-problem study block": "25 задач на час",
    "Kept focus steady and logged progress cleanly at the end of the evening.": "Темп був рівний, а ввечері лишилося тільки записати, що вийшло.",
    "Takeaway": "Висновок",
    "Consistent evening synthesis makes weekly momentum visible without planning overhead.": "Кілька рядків щовечора, і поступ за тиждень видно без жодних планів.",
    # the featured day
    "Tests Before Rain": "Тести до дощу",
    "Locking down the serializer tests": "Тести, які більше не підводять",
    (
        "The afternoon centered on locking down the DailyLog serializer tests in Django. "
        "Once the basic happy paths were green, I probed the rolling baseline calculation and "
        "caught two subtle edge cases when an account has fewer than seven logged days or skips a midweek dump."
    ): (
        "Після обіду були тести серіалізатора в Django. Коли прості випадки стали зеленими, "
        "черга дійшла до середнього за сім днів, і там знайшлися дві тонкі помилки: коли днів ще менше семи і коли посеред тижня є пропуск."
    ),
    (
        "Writing deterministic fixtures first made the rest of the afternoon calm and predictable — "
        "zero guessing, clean green test suite before stepping away from the keyboard."
    ): "Спершу з’явилися сталі дані для тестів, тож решта дня минула спокійно: без здогадок і з усіма зеленими тестами.",
    (
        "Catching the fewer-than-seven-days baseline edge case in backend tests saved hours of silent "
        "chart drift before the Calendar view ever touched real data."
    ): "Одна помилка, знайдена в тестах, зберегла години пошуків, чому графік показує не те.",
    "FIG. 01 — Late-afternoon light on the desk right after the Django serializer test suite turned green · 17:42": "МАЛ. 01 — Надвечірнє світло на столі, щойно всі тести стали зеленими · 17:42",
    "Evening focus & NMT math sprint": "Вечір із математикою",
    (
        "After a short coffee reset, I switched gears from code to exam prep. The rule for tonight was strict: "
        "solve 35 NMT mathematics problems end-to-end without peeking at worked solutions mid-way."
    ): "Після кави код поступився підготовці. Правило на вечір було суворе: 35 задач НМТ від початку до кінця, не підглядаючи в розв’язки.",
    "FIG. 02 — Study sprint breakdown · 65m": "МАЛ. 02 — Як минуло навчання · 65 хв",
    "Breaking the set into three timed blocks kept accuracy high without mental fatigue:": "Три блоки на час допомогли не втомитися й не наробити помилок:",
    "18 trigonometry identities — cleanest speed so far": "18 тригонометричних тотожностей — найшвидше за весь час",
    "11 derivative & tangent-line problems — 2 slips caught on review": "11 задач на похідну й дотичну — 2 помилки знайшлися під час перевірки",
    "6 stereometry sketches — drew every cross-section by hand": "6 задач зі стереометрії — кожен переріз від руки",
    "Five kilometers before the rain": "П’ять кілометрів до дощу",
    (
        "Clouds rolled in fast around 20:15, which turned out to be the best pacemaker. Laced up immediately "
        "and ran a brisk 5km loop through the park, getting back through the front door two minutes before the downpour started."
    ): "Близько 20:15 швидко насунули хмари, і це був найкращий тренер. Кросівки, п’ять кілометрів парком, і двері зачинилися за дві хвилини до зливи.",
    (
        "Closing the day with movement instead of one more hour of tweaking CSS kept the whole evening feeling grounded — "
        "exactly the anti-hustle rhythm Folio is meant to encourage."
    ): "Завершити день рухом, а не ще однією годиною за CSS, було правильно: вечір вийшов спокійний, саме такий, як хотілося.",
    (
        "Shipped the DRF serializer tests for DailyLog and caught two edge cases on the rolling baseline. "
        "Also knocked out 35 NMT math problems without checking answers mid-way, then ran 5km right before the rain started."
    ): "Готові тести серіалізатора, знайшлися дві помилки в середньому за 7 днів. Ще 35 задач НМТ, не підглядаючи у відповіді, а потім 5 км бігу, якраз до дощу.",
    (
        "Locking down the Django baseline serializer before touching any UI, pushing through 35 NMT math problems "
        "without checking solutions, and beating the storm on a 5km evening loop."
    ): "Тести в Django ще до інтерфейсу, 35 задач НМТ без підказок і п’ять кілометрів наввипередки з грозою.",
    "Shipped DRF serializer tests for DailyLog": "Готові тести серіалізатора",
    "Solved 35 NMT mathematics problems": "Розв’язано 35 задач НМТ з математики",
    "5km evening run before the rain": "Вечірня пробіжка до дощу, 5 км",
    # projects
    (
        "Retrospective execution log and personal progress tracker — evening brain-dump to structured "
        "daily checklist, 7-day rolling baseline math, and Google Calendar sync."
    ): "Щоденник зробленого: вечірні нотатки стають статтею і списком справ, а дні видно в Google Календарі.",
    "Calendar Heatmap & Serializer Hardening": "Кольоровий календар і надійніші бали",
    "Shipped the full Calendar view with daily score heatmaps and locked down baseline edge cases in Django.": "Календар готовий, дні в ньому мають колір за балами, а середнє більше не помиляється.",
    "Heatmap-tinted calendar day cells, weekly score sparklines, and accessible shape glyphs (● ◆ ■) for Focus Pillars.": "Кольорові дні в календарі, графіки тижнів і знаки сфер (● ◆ ■), які видно й без кольору.",
    "Resolved 7-day rolling baseline division edge case in DailyLog serializer when a user has fewer than 7 logged days.": "Середнє за 7 днів правильне й тоді, коли днів ще менше семи.",
    "Next milestone: wire Projects CRUD endpoints and manual Markdown toolbar with headings & checklists.": "Далі: сторінка проєктів і редактор із заголовками та списками.",
    "Strict JSON Outputs for Evening Brain-Dump": "Чіткий розбір вечірніх нотаток",
    "Switched the daily parser to structured JSON schemas so extracted items and day titles never drift.": "Відповіді ШІ тепер мають сталий формат, тож назви днів і пункти не губляться.",
    "Structured output schema extracting day_title, article_markdown, and weighted ChecklistItems in a single LLM pass.": "Назва дня, стаття і список справ приходять одним запитом.",
    "Cut average parse latency from 3.4s to 1.6s by tightening prompt instructions and removing redundant post-processing.": "Розбір нотаток триває 1,6 с замість 3,4 с.",
    "NMT Math Prep": "Математика до НМТ",
    "Daily problem sprints, weak-spot log & formula sheets.": "Щоденні задачі, слабкі місця й аркуші з формулами.",
    "Trigonometry & Stereometry Timed Blocks": "Тригонометрія та стереометрія на час",
    "Structured 35-problem evening sprints without mid-way solution checks.": "Вечори по 35 задач без підглядання в розв’язки.",
    "Three-block timed sprint format covering identities, derivatives, and stereometry cross-sections.": "Три блоки на час: тотожності, похідні й перерізи.",
    "Reduced sign-flip slips on tangent-line derivative problems to under 6%.": "Помилок зі знаком у задачах на дотичну стало менше ніж 6%.",
    "Shader Sketchbook": "Альбом шейдерів",
    "GLSL noise fields and tactile clay lighting studies.": "Шуми на GLSL і вправи зі світлом на глині.",
    "Matcap Subsurface Clay Lighting": "М’яке світло на глині",
    "Soft studio rim-lighting pass for desk toy & eraser shaders.": "М’яке студійне світло для іграшок і гумки на столі.",
    "Simplex grain normal perturbation for matte clay surfaces on #FAF9F6 canvas.": "Дрібне зерно, від якого глина виглядає матовою.",
}
