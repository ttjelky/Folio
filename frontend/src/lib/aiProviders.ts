export type Provider = 'gemini' | 'openai' | 'anthropic' | 'local'

/** Without a label: no AI at all, named by the page. */
export const PROVIDERS: Array<{ value: Provider; label: string }> = [
  { value: 'gemini', label: 'Gemini' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Claude' },
  { value: 'local', label: '' },
]

export const MODEL_PRESETS: Record<Provider, string[]> = {
  gemini: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-carbon'],
  openai: ['gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.3-astra'],
  anthropic: ['claude-haiku-5-5', 'claude-sonnet-5-6', 'claude-opus-5-6'],
  local: [],
}

/** Where each of them gives out keys. */
export const KEY_PAGES: Record<Exclude<Provider, 'local'>, string> = {
  gemini: 'https://aistudio.google.com/apikey',
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://platform.claude.com/settings/keys',
}
