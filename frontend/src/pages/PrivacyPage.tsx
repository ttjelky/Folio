import folioIcon from '../assets/brand/folio-mark.svg'
import { formatDate } from '../lib/dates'
import { rich, t, type Text } from '../lib/i18n'

/** Change the date together with the text. */
const UPDATED = '2027-01-01'
const CONTACT = 'bezklinskiyalexey@gmail.com'

const PARTS: { title: Text; lines: Text[] }[] = [
  {
    title: 'What Folio keeps',
    lines: [
      'Your email, your name if you give it, and your password in a form that cannot be read back.',
      'What you write and add: notes, entries, tasks, projects, photos and files.',
      'Your settings, and the AI key, GitHub token and Google access you connect. These three are stored encrypted.',
    ],
  },
  {
    title: 'Google',
    lines: [
      'When you sign in with Google, Folio receives your email, your name and the number of your Google account, only to open your account here.',
      'If you allow the calendar, Folio creates its own calendar and writes your days into it: the title, a short summary, the tasks and the score. It cannot see your other calendars.',
      'Data from Google is not sold, not used for advertising and not sent to an AI. You can disconnect Google in Settings at any time.',
    ],
  },
  {
    title: 'Who else receives something',
    lines: [
      'The AI service you choose (Google Gemini, OpenAI or Anthropic) receives your notes when it writes for you, and your questions with the entries they are about. Without a key nothing is sent there.',
      'Photos and files you attach are never sent to the AI.',
      'When you dictate, the speech service of your browser turns your voice into text: Google in Chrome, Microsoft in Edge, Apple in Safari. Folio gets only the text and never the sound. If you have an AI key, the dictated words go to your AI service at once to get their punctuation.',
      'The site runs on Render, and the database is kept by Neon, both in Frankfurt, Germany. Emails go out through a mail service, and notifications through the service of your browser, without any text of yours.',
      'Every night an encrypted copy of the database goes to GitHub, in case something is lost. Nobody can read it without the key, which GitHub shows to no one.',
      'The letters on the page come from Google Fonts, which sees the address of your device but not what you write.',
      'When a page of Folio breaks, the server learns which error it was and where in the code, never what you wrote.',
      'A project page is seen by anyone who has its link, but only after you open it yourself.',
    ],
  },
  {
    title: 'In your browser',
    lines: [
      'Folio uses cookies only to keep you signed in, protect forms and remember the language. Unsent drafts and the chosen theme stay in your browser. There is no advertising and no tracking.',
    ],
  },
  {
    title: 'Your data is yours',
    lines: [
      'What you delete can be taken back for ten minutes; until then the memory of the server still holds it.',
      'In Settings you can download everything or delete the account. Deleting removes it from the database at once; encrypted copies for recovery disappear within 30 days. The calendar in Google stays yours until you delete it there.',
    ],
  },
]

/** Public, and linked from the screen where Google asks for permission. */
export default function PrivacyPage() {
  return (
    <div className="public-page">
      <main className="public-page__main">
        <header>
          <h1 className="log-page-title">{t('Privacy')}</h1>
          <p className="proj-hero-card__desc">
            {t('Changed on {date}', {
              date: formatDate(UPDATED, { month: 'long', day: 'numeric', year: 'numeric' }),
            })}
          </p>
        </header>
        {PARTS.map((part) => (
          <section key={part.title} className="public-update">
            <h2 className="changelog-card__title">{t(part.title)}</h2>
            {part.lines.map((line) => (
              <p key={line} className="privacy-line">
                {t(line)}
              </p>
            ))}
            {part.title === 'Google' && (
              <p className="privacy-line">
                {rich('Folio follows the {policy}, including its Limited Use requirements.', {
                  policy: (
                    <a href="https://developers.google.com/terms/api-services-user-data-policy">
                      Google API Services User Data Policy
                    </a>
                  ),
                })}
              </p>
            )}
          </section>
        ))}
        <section className="public-update">
          <h2 className="changelog-card__title">{t('Questions')}</h2>
          <p className="privacy-line">
            <a href={`mailto:${CONTACT}`}>{CONTACT}</a>
          </p>
        </section>
      </main>
      <a href="/" className="public-page__mark">
        <img src={folioIcon} alt="" width="18" height="18" /> Folio
      </a>
    </div>
  )
}
