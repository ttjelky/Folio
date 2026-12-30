/** What an article may hold, and how it is typed. Folio saves it as blocks: lib/articleDoc.ts. */
import { Extension, markInputRule, mergeAttributes, Node, textblockTypeInputRule } from '@tiptap/core'
import { Code } from '@tiptap/extension-code'
import { Heading } from '@tiptap/extension-heading'
import { Italic } from '@tiptap/extension-italic'
import { BulletList, ListItem } from '@tiptap/extension-list'
import { Placeholder } from '@tiptap/extensions'
import { ReactNodeViewRenderer } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'

import { newPhoto, type PhotoAttrs } from '../../lib/articleDoc'
import { t } from '../../lib/i18n'
import { EditorPhoto } from './EditorPhoto'

const isWeb = (address: string) => /^https?:\/\/\S/i.test(address)

const ArticleHeading = Heading.extend({
  // A heading is read without marks.
  marks: '',
  parseHTML: () =>
    [2, 2, 3, 3, 3, 3].map((level, i) => ({ tag: `h${i + 1}`, attrs: { level } })),
  addInputRules() {
    return [
      textblockTypeInputRule({ find: /^##?\s$/, type: this.type, getAttributes: { level: 2 } }),
      textblockTypeInputRule({ find: /^###\s$/, type: this.type, getAttributes: { level: 3 } }),
    ]
  },
}).configure({ levels: [2, 3] })

const Quote = Node.create({
  name: 'quote',
  group: 'block',
  content: 'inline*',
  defining: true,
  parseHTML: () => [{ tag: 'blockquote' }],
  renderHTML: ({ HTMLAttributes }) => ['blockquote', HTMLAttributes, 0],
  addInputRules() {
    return [textblockTypeInputRule({ find: /^\s*>\s$/, type: this.type })]
  },
})

const ArticleList = BulletList.extend({
  parseHTML: () => [{ tag: 'ul' }, { tag: 'ol' }],
  addAttributes: () => ({ isTasks: { default: false, rendered: false } }),
})
/** An item is a line of its own; Folio has no lists inside lists. */
const ArticleListItem = ListItem.extend({ content: 'paragraph' })

const Photo = Node.create({
  name: 'photo',
  group: 'block',
  atom: true,
  // It is dragged by the editor itself, like every other block.
  draggable: false,
  addAttributes: () =>
    Object.fromEntries(Object.entries(newPhoto('')).map(([name, value]) => [name, { default: value, rendered: false }])),
  parseHTML: () => [
    {
      tag: 'figure[data-photo]',
      getAttrs: (element) => {
        try {
          return { ...newPhoto(''), ...(JSON.parse(element.dataset.photo!) as PhotoAttrs) }
        } catch {
          return false
        }
      },
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [
    'figure',
    mergeAttributes(HTMLAttributes, { 'data-photo': JSON.stringify(node.attrs) }),
  ],
  addNodeView: () => ReactNodeViewRenderer(EditorPhoto),
})

/** The first Backspace at the beginning of a heading, a quote or code makes it plain text again. */
const PlainAgain = Extension.create({
  name: 'plainAgain',
  priority: 1000,
  addKeyboardShortcuts() {
    return {
      Backspace: ({ editor }) => {
        const { $from, empty } = editor.state.selection
        if (!empty || $from.parentOffset > 0) return false
        if (!['heading', 'quote', 'codeBlock'].includes($from.parent.type.name)) return false
        return editor.commands.first(({ commands }) => [
          () => commands.undoInputRule(),
          () => commands.setNode('paragraph'),
        ])
      },
    }
  },
})

export const extensions = () => [
  StarterKit.configure({
    heading: false,
    blockquote: false,
    bulletList: false,
    listItem: false,
    orderedList: false,
    code: false,
    italic: false,
    strike: false,
    underline: false,
    horizontalRule: false,
    trailingNode: false,
    dropcursor: { width: 2, color: 'var(--accent-sun)' },
    codeBlock: { enableTabIndentation: true },
    link: {
      openOnClick: false,
      defaultProtocol: 'https',
      isAllowedUri: isWeb,
      shouldAutoLink: isWeb,
      HTMLAttributes: { class: 'text-link' },
    },
  }),
  // "2 * 3 * 4" is not meant to be slanted.
  Italic.extend({
    addInputRules() {
      return [markInputRule({ find: /(?:^|\s)(\*(?!\s)([^*]+)(?<!\s)\*)$/, type: this.type })]
    },
  }),
  // Code may also be bold or a link.
  Code.extend({ excludes: '' }),
  ArticleHeading,
  Quote,
  ArticleList,
  ArticleListItem,
  Photo,
  PlainAgain,
  Placeholder.configure({
    placeholder: ({ node, editor }) => {
      if (node.type.name === 'heading') return t('Heading…')
      if (node.type.name === 'quote') return t('A line worth remembering…')
      if (node.type.name === 'codeBlock') return t('Paste code…')
      if (editor.state.selection.$from.depth > 1) return ''
      return t('Write, or type / to add a block…')
    },
  }),
]
