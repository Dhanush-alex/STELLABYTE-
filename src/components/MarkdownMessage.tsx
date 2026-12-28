import 'katex/dist/katex.min.css';
import { Check, Copy } from 'lucide-react';
import { isValidElement, useMemo, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';

/**
 * Normalizes LaTeX delimiters (\( ... \) and \[ ... \]) to $...$ and $$...$$
 * outside of fenced and inline code blocks so math formulas always render cleanly.
 */
function normalizeMathDelimiters(input: string): string {
  if (!input.includes('\\(') && !input.includes('\\[')) {
    return input;
  }

  // Split by fenced code blocks and inline code spans so code stays untouched
  const segments = input.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((segment, index) => {
      if (index % 2 === 1) return segment;
      return segment
        .replace(/\\\[([\s\S]*?)\\\]/g, (_match, expr: string) => `$$${expr}$$`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_match, expr: string) => `$${expr}$`);
    })
    .join('');
}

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
  const normalizedContent = useMemo(() => normalizeMathDelimiters(content), [content]);

  return (
    <div className="prose-stellabye">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          [rehypeKatex, { strict: false, throwOnError: false, errorColor: 'currentColor' }],
          [rehypeHighlight, { detect: true, ignoreMissing: true }],
        ]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {normalizedContent}
      </ReactMarkdown>
      {isStreaming ? <span className="streaming-cursor" aria-hidden="true" /> : null}
    </div>
  );
}
