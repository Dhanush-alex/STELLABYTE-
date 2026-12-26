import { Check, Copy } from 'lucide-react';
import { isValidElement, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';

function extractText(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [copied, setCopied] = useState(false);

  let language = 'text';
  if (isValidElement<{ className?: string }>(children)) {
    const className = children.props.className ?? '';
    const match = /language-([a-zA-Z0-9_+-]+)/.exec(className);
    if (match) {
      language = match[1];
    }
  }

  const handleCopy = async () => {
    const codeText = extractText(children).replace(/\n$/, '');
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-[var(--sb-code-border)] bg-[var(--sb-code-bg)] text-[#E4F0F2]">
      <div className="flex items-center justify-between border-b border-[var(--sb-code-border)] bg-[var(--sb-code-header)] px-4 py-2 text-xs text-[#88A9B3]">
        <span className="font-mono">{language}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-[#BFD2D7] hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap shrink-0"
          aria-label="Copy code"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-[#5CC8C2]" /> : <Copy className="h-3.5 w-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <div className="code-block-body overflow-x-auto p-4 font-mono text-[13px] leading-relaxed">
        <pre className="m-0 bg-transparent p-0">{children}</pre>
      </div>
    </div>
  );
}

interface MarkdownMessageProps {
  content: string;
  isStreaming?: boolean;
}

export function MarkdownMessage({ content, isStreaming }: MarkdownMessageProps) {
  return (
    <div className="prose-stellabye">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
      {isStreaming ? <span className="streaming-cursor" aria-hidden="true" /> : null}
    </div>
  );
}
