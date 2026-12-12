import { markdownEngine, markdownTokenTree, normalizeMarkdownExternalUrl, type MarkdownEnvironment, type MarkdownNode } from '@shared/markdownEngine'
import { markdownInlineText } from '@shared/markdownHeadingText'
import { parseLocalMarkdownUrl } from '@shared/markdownLinks'
import { SYNCED_CANONICAL_BLOCK_ADDRESS_PREFIX } from '@shared/synced-canonical-block-address'
export type BlockRichMediaImage = {
  alt: string
  url: string
}

export type BlockRichMediaLink = {
  label: string
  url: string
}

export type BlockRichMedia = {
  images: BlockRichMediaImage[]
  links: BlockRichMediaLink[]
}

const KNOWBOOK_ASSET_PREVIEW_SCHEME = 'knowbook-asset'

export function isBlockNavigationUrl(url: string): boolean {
  return url.startsWith(SYNCED_CANONICAL_BLOCK_ADDRESS_PREFIX) || parseLocalMarkdownUrl(url) !== null
}

export function extractBlockRichMedia(content: string, references?: MarkdownEnvironment['references'], includeLocalLinks = false): BlockRichMedia {
  return parseBlockMedia(content, references, includeLocalLinks).media
}

export function extractBlockMediaSource(content: string, references?: MarkdownEnvironment['references']) {
  const { media, nodes, tokens } = parseBlockMedia(content, references, false)
  // Only standalone links and images can be represented by their cards alone.
  // Reuse the parsed tokens so a collapsed source keeps the surrounding prose.
  const caption = (media.images.length || media.links.length) && hasMediaProse(nodes)
    ? tokens.filter(token => token.type === 'inline')
      .map(token => markdownInlineText(token.children ?? [])).join('\n').trim()
    : undefined
  return { ...media, caption }
}

function parseBlockMedia(content: string, references: MarkdownEnvironment['references'], includeLocalLinks: boolean) {
  const images: BlockRichMediaImage[] = []
  const links: BlockRichMediaLink[] = []
  const imageUrls = new Set<string>()
  const linkUrls = new Set<string>()
  const label = (nodes: MarkdownNode[]): string => nodes.map((node) => node.children.length ? label(node.children) : node.token.content).join('')
  const visit = (nodes: MarkdownNode[]) => {
    for (const { token, children } of nodes) {
      if (token.type === 'footnote_block_open') continue
      if (token.type === 'image') {
        const url = normalizeMarkdownExternalUrl(String(token.attrGet('src') ?? ''))
        if (url && !url.startsWith('mailto:') && !imageUrls.has(url)) {
          imageUrls.add(url)
          images.push({ alt: label(children) || token.content, url })
        }
      } else if (token.type === 'link_open') {
        const href = String(token.attrGet('href') ?? '')
        const url = normalizeMarkdownExternalUrl(href) ?? (includeLocalLinks && isBlockNavigationUrl(href) ? href : null)
        if (url && !linkUrls.has(url)) {
          linkUrls.add(url)
          links.push({ label: label(children) || url, url })
        }
        visit(children)
      } else if (children.length) visit(children)
    }
  }
  const tokens = markdownEngine.parse(content, { references: { ...references } })
  const nodes = markdownTokenTree(tokens)
  visit(nodes)
  const media: BlockRichMedia = { images, links: links.filter((link) => !imageUrls.has(link.url)) }
  return { media, tokens, nodes }
}

function hasMediaProse(nodes: MarkdownNode[]): boolean {
  return nodes.some(({ token, children }) => {
    if (token.type === 'image' || token.type === 'link_open' || token.type === 'footnote_block_open') return false
    return children.length ? hasMediaProse(children) : Boolean(token.content.trim())
  })
}

export function toBlockRichMediaPreviewUrl(url: string): string {
  if (!url.startsWith('file://')) {
    return url
  }

  return `${KNOWBOOK_ASSET_PREVIEW_SCHEME}://preview/?source=${encodeURIComponent(url)}`
}
