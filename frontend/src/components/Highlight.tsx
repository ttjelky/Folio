/** The text with the words that were searched for marked. */
export function Highlight({ text, words }: { text: string; words: string }) {
  const wanted = words.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')
  if (!wanted) return <>{text}</>
  return (
    <>
      {text.split(new RegExp(`(${wanted})`, 'gi')).map((part, i) =>
        i % 2 ? (
          <mark key={i} className="found">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </>
  )
}
