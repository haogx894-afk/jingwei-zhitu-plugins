import { memo } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/** Model text is Markdown, never executable HTML. Images use the real export cards. */
export const AssistantMarkdown = memo(function AssistantMarkdown({ text }: { text: string }) {
  return <div className="markdown-body"><Markdown remarkPlugins={[remarkGfm]} skipHtml components={{
    table: ({ children }) => <div className="markdown-table-scroll" tabIndex={0} role="region" aria-label="回答表格，可横向滚动"><table>{children}</table></div>,
    a: ({ href, children }) => href ? <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> : <span>{children}</span>,
    img: ({ alt }) => <span className="markdown-image-label">{alt || '图片'}（请通过素材或导出卡片查看）</span>,
  }}>{text}</Markdown></div>
})
