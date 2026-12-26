export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

const SEARCH_TIMEOUT_MS = 4500;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizeSearchQuery(raw: string): string {
  const cleaned = raw
    .replace(/[^\w\s'.,:-]/g, ' ')
    .replace(/\b(what are the|what is the|what's the|who is the|tell me about|can you|please|give me|right now|at the moment)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || raw.trim()).slice(0, 180);
}

export function shouldSearchWeb(prompt: string): boolean {
  const lower = prompt.toLowerCase().trim();
  if (!lower || lower.length < 6) return false;

  if (/^(hi|hello|hey|yo|thanks|thank you|bye|good morning|good evening|good night)[!. ]*$/.test(lower)) {
    return false;
  }

  const realtimePatterns = [
    /\b(today|tonight|yesterday|tomorrow|this week|this month|this year|right now|currently|latest|recent|breaking|live|news|update|updates|current|trending|headline|headlines)\b/,
    /\b(weather|forecast|temperature|rain|humidity|storm)\b/,
    /\b(price|cost|stock|share price|market cap|exchange rate|crypto|bitcoin|btc|eth|ethereum|gold price|silver price)\b/,
    /\b(score|scores|match|game result|winner|won|championship|standings|tournament|election|poll|release date|released|launched|launch)\b/,
    /\b(2025|2026|2027)\b/,
    /\b(search|look up|web|internet|online|source|sources|link|links|website|url)\b/,
    /\bwho is the (current|new|present)\b/,
    /\bwhat happened\b/,
    /\bhow much is\b/,
    /\bwhen (is|does|did|will)\b/,
  ];

  return realtimePatterns.some((re) => re.test(lower));
}

async function searchDuckDuckGoLite(query: string, maxResults = 5): Promise<WebSearchResult[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);

  try {
    const response = await fetch('https://lite.duckduckgo.com/lite/', {
      method: 'POST',
      headers: {
        'User-Agent': USER_AGENT,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'text/html',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      body: `q=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });

    if (!response.ok) return [];
    const html = await response.text();

    const linkRegex = /<a[^>]*href="([^"]+)"[^>]*class='result-link'[^>]*>([\s\S]*?)<\/a>/g;
    const snippetRegex = /<td class='result-snippet'>([\s\S]*?)<\/td>/g;

    const links: { url: string; title: string }[] = [];
    let lm: RegExpExecArray | null;
    while ((lm = linkRegex.exec(html)) !== null && links.length < maxResults + 3) {
      let href = lm[1].trim();
      if (href.startsWith('//')) href = `https:${href}`;
      const uddg = href.match(/[?&]uddg=([^&]+)/);
      if (uddg) {
        try {
          href = decodeURIComponent(uddg[1]);
        } catch {
          // keep original
        }
      }
      if (!isSafeHttpUrl(href)) continue;
      if (href.includes('duckduckgo.com/y.js')) continue;
      const title = decodeHtmlEntities(lm[2]).slice(0, 140);
      if (!title) continue;
      links.push({ url: href, title });
    }

    const snippets: string[] = [];
    let sm: RegExpExecArray | null;
    while ((sm = snippetRegex.exec(html)) !== null && snippets.length < links.length) {
      snippets.push(decodeHtmlEntities(sm[1]).slice(0, 320));
    }

    const results: WebSearchResult[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < links.length && results.length < maxResults; i++) {
      if (seen.has(links[i].url)) continue;
      seen.add(links[i].url);
      results.push({
        title: links[i].title,
        url: links[i].url,
        snippet: snippets[i] ?? '',
      });
    }

    return results;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function searchWikipedia(query: string, maxResults = 3): Promise<WebSearchResult[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);

  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&format=json&srlimit=${maxResults}`;
    const response = await fetch(url, {
      headers: { 'User-Agent': 'STELLABYTE-Y1/1.0' },
      signal: controller.signal,
    });
    if (!response.ok) return [];

    const data = (await response.json()) as {
      query?: { search?: { title?: string; snippet?: string }[] };
    };
    const items = data.query?.search ?? [];
    return items
      .filter((item): item is { title: string; snippet?: string } => Boolean(item.title))
      .map((item) => ({
        title: item.title,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`,
        snippet: decodeHtmlEntities(item.snippet ?? '').slice(0, 280),
      }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function searchWeb(rawQuery: string, maxResults = 5): Promise<WebSearchResult[]> {
  const query = normalizeSearchQuery(rawQuery);
  if (!query) return [];

  const liteResults = await searchDuckDuckGoLite(query, maxResults);
  if (liteResults.length > 0) {
    return liteResults;
  }

  return searchWikipedia(query, Math.min(3, maxResults));
}

export function formatSearchContext(results: WebSearchResult[], currentDate: string): string {
  if (results.length === 0) return '';
  const lines = results.map(
    (r, idx) =>
      `[${idx + 1}] ${r.title}\nURL: ${r.url}${r.snippet ? `\nSnippet: ${r.snippet}` : ''}`
  );
  return [
    `Live internet search results (retrieved ${currentDate}):`,
    ...lines,
    '',
    'Synthesize these live search results directly to answer the user accurately with up-to-date details. Do not say you lack internet access when these results are provided.',
  ].join('\n');
}
