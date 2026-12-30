import type { ReactNode } from 'react'

const PATHS = {
  plus: <path d="M9 3.5v11M3.5 9h11" />,
  link: <path d="M7.6 10.4a3 3 0 0 0 4.3 0l2.3-2.3a3 3 0 0 0-4.3-4.3l-.9.9M10.4 7.6a3 3 0 0 0-4.3 0L3.8 9.9a3 3 0 0 0 4.3 4.3l.9-.9" />,
  code: <path d="M6 5.5 2.5 9 6 12.5M12 5.5 15.500 9 12 12.500" />,
  list: (
    <>
      <path d="M7 4.500h8M7 9h8M7 13.500h8" />
      <path d="M3.200 4.500h.01M3.200 9h.01M3.200 13.500h.01" strokeWidth="2.400" />
    </>
  ),
  quote: <path d="M7.500 5.500H4v4h3.500zm0 0v4c0 1.700-1 2.700-2.500 3M14 5.500h-3.500v4H14zm0 0v4c0 1.700-1 2.700-2.500 3" />,
  photo: (
    <>
      <rect x="2.500" y="3.500" width="13" height="11" rx="2.500" />
      <path d="m3 12.500 3.400-3.300 2.800 2.600 2.100-1.900 3.700 3.100" />
      <circle cx="11.700" cy="6.800" r=".9" />
    </>
  ),
  undo: <path d="M6 3.500 3 6.500l3 3M3.300 6.500h6.900a4 4 0 0 1 0 8H7" />,
  redo: <path d="m12 3.500 3 3-3 3M14.700 6.500H7.800a4 4 0 0 0 0 8H11" />,
  up: <path d="M9 14.500v-11M4.500 8 9 3.500 13.500 8" />,
  down: <path d="M9 3.500v11M4.500 10 9 14.500l4.500-4.500" />,
  bin: <path d="M3.500 5h11M7 5V3.500h4V5M5 5l.6 9.500h6.800L13 5" />,
  open: <path d="M7 4H4v10h10v-3M10 4h4v4M14 4 8.500 9.500" />,
  pen: <path d="m11.500 3.500 3 3L7 14H4v-3z" />,
  grip: (
    <path
      d="M7 4.500h.01M11 4.500h.01M7 9h.01M11 9h.01M7 13.500h.01M11 13.500h.01"
      strokeWidth="2.300"
    />
  ),
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof PATHS

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="ed-icon" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      {PATHS[name]}
    </svg>
  )
}
