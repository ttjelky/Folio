import type { Text } from './i18n'

export const SETTINGS_SECTIONS = [
  { id: 'pillars', title: 'Focus pillars', icon: 'M4 6h16M4 12h10M4 18h6' },
  { id: 'articles', title: 'Articles', icon: 'M5 19l1-4L16 5l3 3L9 18l-4 1zM13 19h6' },
  { id: 'day', title: 'Day and reminders', icon: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2' },
  { id: 'look', title: 'Look and language', icon: 'M12 4a8 8 0 1 0 0 16zM12 4a8 8 0 0 1 0 16M12 8h3.6M12 12h4M12 16h3.6' },
  {
    id: 'connections',
    title: 'Connections',
    icon: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  },
  {
    id: 'account',
    title: 'Account and data',
    icon: 'M12 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM5 19.5c.8-3 3.5-4.5 7-4.5s6.2 1.5 7 4.5',
  },
] as const satisfies ReadonlyArray<{ id: string; title: Text; icon: string }>

export type SectionId = (typeof SETTINGS_SECTIONS)[number]['id']
