export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  publishedAt?: string;
  source?: string;
}

const FETCH_TIMEOUT_MS = 2200;
const LIVE_CACHE_TTL_MS = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 120;
const liveCache = new Map<string, { expiresAt: number; results: WebSearchResult[] }>();

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

const WMO_WEATHER_LABELS: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',
  55: 'Dense drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  71: 'Slight snow',
  73: 'Moderate snow',
  75: 'Heavy snow',
  80: 'Slight rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with slight hail',
  99: 'Thunderstorm with heavy hail',
};

const CRYPTO_MAP: Record<string, { id: string; label: string }> = {
  bitcoin: { id: 'bitcoin', label: 'Bitcoin (BTC)' },
  btc: { id: 'bitcoin', label: 'Bitcoin (BTC)' },
  ethereum: { id: 'ethereum', label: 'Ethereum (ETH)' },
  eth: { id: 'ethereum', label: 'Ethereum (ETH)' },
  solana: { id: 'solana', label: 'Solana (SOL)' },
  sol: { id: 'solana', label: 'Solana (SOL)' },
  dogecoin: { id: 'dogecoin', label: 'Dogecoin (DOGE)' },
  doge: { id: 'dogecoin', label: 'Dogecoin (DOGE)' },
  xrp: { id: 'ripple', label: 'XRP' },
  ripple: { id: 'ripple', label: 'XRP' },
  cardano: { id: 'cardano', label: 'Cardano (ADA)' },
  ada: { id: 'cardano', label: 'Cardano (ADA)' },
  bnb: { id: 'binancecoin', label: 'BNB' },
  litecoin: { id: 'litecoin', label: 'Litecoin (LTC)' },
  ltc: { id: 'litecoin', label: 'Litecoin (LTC)' },
};

const STOCK_NAME_MAP: Record<string, string> = {
  apple: 'AAPL',
  aapl: 'AAPL',
  tesla: 'TSLA',
  tsla: 'TSLA',
  nvidia: 'NVDA',
  nvda: 'NVDA',
  microsoft: 'MSFT',
  msft: 'MSFT',
  amazon: 'AMZN',
  amzn: 'AMZN',
  alphabet: 'GOOGL',
  googl: 'GOOGL',
  goog: 'GOOG',
  meta: 'META',
  netflix: 'NFLX',
  nflx: 'NFLX',
  amd: 'AMD',
  intel: 'INTC',
  intc: 'INTC',
  reliance: 'RELIANCE.NS',
  tcs: 'TCS.NS',
  infosys: 'INFY.NS',
  infy: 'INFY.NS',
};

const CURRENCY_CODES = [
  'USD',
  'EUR',
  'GBP',
  'INR',
  'JPY',
  'CAD',
  'AUD',
  'SGD',
  'AED',
  'CNY',
  'CHF',
  'HKD',
  'KRW',
  'MXN',
  'BRL',
  'ZAR',
];

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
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
    .replace(/<[^>]+>/g, ' ')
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
    .replace(
      /\b(what are the|what is the|what's the|who is the|tell me about|can you|please|give me|right now|at the moment|today|latest|live updates|live news|news|breaking)\b/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, 140);
}

function extractTag(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match ? decodeHtmlEntities(match[1]) : '';
}

function formatPubDate(raw: string): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

export function shouldSearchWeb(prompt: string): boolean {
  const lower = prompt.toLowerCase().trim();
  if (!lower || lower.length < 5) return false;

  if (
    /^(hi|hello|hey|yo|thanks|thank you|bye|ok|okay|cool|nice|good morning|good evening|good night)[!. ]*$/.test(
      lower
    )
  ) {
    return false;
  }

  // Skip obvious pure coding / creative writing prompts unless they ask for live info
  if (
    /^(write a |create a |build a |debug |fix this |refactor |translate |summarize this )/.test(
      lower
    ) &&
    !/\b(today|latest|live|news|weather|price|stock|current)\b/.test(lower)
  ) {
    return false;
  }

  const livePatterns = [
    /\b(today|tonight|yesterday|tomorrow|this week|this month|this year|right now|currently|latest|recent|breaking|live|news|update|updates|trending|headline|headlines|happening)\b/,
    /\b(weather|forecast|temperature|rain|humidity|wind|storm|climate)\b/,
    /\b(price|rate|exchange|convert|usd|eur|gbp|inr|jpy|stock|stocks|share|shares|market|crypto|bitcoin|btc|eth|ethereum|solana|sol|doge|dogecoin|xrp|cardano|bnb|litecoin|gold|silver)\b/,
    /\b(score|scores|match|game|standings|tournament|election|poll|release date|launched|launch|announced)\b/,
    /\b(2025|2026|2027)\b/,
    /\b(search|look up|web|internet|online|source|sources|link|links|website|url)\b/,
    /\bwho is the (current|new|present)\b/,
    /\bwhat happened\b/,
    /\b(aapl|tsla|nvda|msft|amzn|googl|meta|nflx|amd|intc|reliance|tcs|infosys|infy)\b/,
  ];

  return livePatterns.some((re) => re.test(lower));
}

function isTopHeadlinesQuery(lower: string): boolean {
  return /\b(top news|latest news|breaking news|world news|today's news|todays news|news today|headlines|what happened today|live updates)\b/.test(
    lower
  ) && normalizeSearchQuery(lower).length < 4;
}

function isNewsFocused(lower: string): boolean {
  return /\b(news|headline|headlines|breaking|latest|update|updates|recent|happened|trending|today|tonight|announced|launched|launch|score|scores|match|election|2025|2026|2027)\b/.test(
    lower
  );
}

function extractWeatherCity(raw: string): string | null {
  const lower = raw.toLowerCase();
  if (!/\b(weather|forecast|temperature|raining|rain in|humidity|wind in)\b/.test(lower)) {
    return null;
  }

  const patterns = [
    /(?:weather|forecast|temperature|humidity|rain|wind)\s+(?:in|for|at|of)\s+([a-zA-Z\s.,-]{2,40})/i,
    /(?:in|for|at)\s+([a-zA-Z\s.,-]{2,40})\s+(?:weather|forecast|temperature|today|now)/i,
  ];
  for (const re of patterns) {
    const match = raw.match(re);
    if (match?.[1]) {
      const cleaned = match[1]
        .replace(/\b(today|tomorrow|right now|now|currently|this week|please)\b/gi, '')
        .replace(/[?!.,]+$/g, '')
        .trim();
      if (cleaned.length >= 2) return cleaned;
    }
  }
  return null;
}

async function fetchLiveWeather(city: string): Promise<WebSearchResult[]> {
  try {
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&format=json`,
      { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
    );
    if (!geoRes.ok) return [];
    const geoData = (await geoRes.json()) as {
      results?: {
        name: string;
        country?: string;
        admin1?: string;
        latitude: number;
        longitude: number;
      }[];
    };
    const loc = geoData.results?.[0];
    if (!loc) return [];

    const wxRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=3&timezone=auto`,
      { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
    );
    if (!wxRes.ok) return [];
    const wx = (await wxRes.json()) as {
      timezone?: string;
      current?: {
        time?: string;
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        wind_speed_10m?: number;
        weather_code?: number;
      };
      daily?: {
        time?: string[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
      };
    };

    const c = wx.current;
    if (!c || c.temperature_2m === undefined) return [];
    const cond = WMO_WEATHER_LABELS[c.weather_code ?? -1] ?? 'Live conditions';
    const tempF = Math.round((c.temperature_2m * 9) / 5 + 32);
    const feelsF =
      c.apparent_temperature !== undefined ? Math.round((c.apparent_temperature * 9) / 5 + 32) : tempF;
    const placeLabel = [loc.name, loc.admin1, loc.country].filter(Boolean).join(', ');

    const forecastLines =
      wx.daily?.time?.map((day, i) => {
        const hi = wx.daily?.temperature_2m_max?.[i];
        const lo = wx.daily?.temperature_2m_min?.[i];
        const rain = wx.daily?.precipitation_probability_max?.[i];
        return `${day}: ${lo ?? '?'}°C–${hi ?? '?'}°C${rain !== undefined ? ` (${rain}% rain)` : ''}`;
      }) ?? [];

    return [
      {
        title: `Live Weather — ${placeLabel}`,
        url: 'https://open-meteo.com/',
        source: 'Open-Meteo',
        publishedAt: c.time ? `${c.time} (${wx.timezone ?? 'local'})` : 'Live',
        snippet: `Current: ${c.temperature_2m}°C (${tempF}°F), ${cond}. Feels like ${c.apparent_temperature ?? c.temperature_2m}°C (${feelsF}°F). Humidity: ${c.relative_humidity_2m ?? '?'}%. Wind: ${c.wind_speed_10m ?? '?'} km/h.${
          forecastLines.length ? ` 3-day forecast: ${forecastLines.join(' | ')}` : ''
        }`,
      },
    ];
  } catch {
    return [];
  }
}

async function fetchLiveCrypto(raw: string): Promise<WebSearchResult[]> {
  const lower = raw.toLowerCase();
  const matched = new Map<string, string>();
  for (const [token, info] of Object.entries(CRYPTO_MAP)) {
    if (new RegExp(`\\b${token}\\b`, 'i').test(lower)) {
      matched.set(info.id, info.label);
    }
  }
  if (matched.size === 0 && /\bcrypto\b/.test(lower)) {
    matched.set('bitcoin', 'Bitcoin (BTC)');
    matched.set('ethereum', 'Ethereum (ETH)');
    matched.set('solana', 'Solana (SOL)');
  }
  if (matched.size === 0) return [];

  try {
    const ids = [...matched.keys()].join(',');
    const res = await fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(
        ids
      )}&vs_currencies=usd,inr&include_24hr_change=true`,
      { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as Record<
      string,
      { usd?: number; inr?: number; usd_24h_change?: number }
    >;

    const lines: string[] = [];
    for (const [id, label] of matched.entries()) {
      const entry = data[id];
      if (!entry?.usd) continue;
      const change =
        entry.usd_24h_change !== undefined
          ? ` (${entry.usd_24h_change >= 0 ? '+' : ''}${entry.usd_24h_change.toFixed(2)}% 24h)`
          : '';
      const inrText = entry.inr ? ` | ₹${entry.inr.toLocaleString('en-IN')}` : '';
      lines.push(`${label}: $${entry.usd.toLocaleString('en-US')}${inrText}${change}`);
    }
    if (lines.length === 0) return [];

    return [
      {
        title: 'Live Crypto Prices',
        url: 'https://www.coingecko.com/',
        source: 'CoinGecko',
        publishedAt: new Date().toISOString(),
        snippet: lines.join(' ; '),
      },
    ];
  } catch {
    return [];
  }
}

async function fetchLiveExchangeRate(raw: string): Promise<WebSearchResult[]> {
  const upper = raw.toUpperCase();
  const found = CURRENCY_CODES.filter((code) => new RegExp(`\\b${code}\\b`).test(upper));
  if (found.length < 2) return [];

  const fromMatch = raw.match(/(\d+(?:\.\d+)?)\s*([A-Za-z]{3})\s+(?:to|in|into)\s+([A-Za-z]{3})/i);
  const pairMatch = raw.match(/\b([A-Za-z]{3})\s+(?:to|in|vs|\/)\s+([A-Za-z]{3})\b/i);

  let amount = 1;
  let from = found[0];
  let to = found[1];

  if (fromMatch && CURRENCY_CODES.includes(fromMatch[2].toUpperCase()) && CURRENCY_CODES.includes(fromMatch[3].toUpperCase())) {
    amount = Number(fromMatch[1]) || 1;
    from = fromMatch[2].toUpperCase();
    to = fromMatch[3].toUpperCase();
  } else if (pairMatch && CURRENCY_CODES.includes(pairMatch[1].toUpperCase()) && CURRENCY_CODES.includes(pairMatch[2].toUpperCase())) {
    from = pairMatch[1].toUpperCase();
    to = pairMatch[2].toUpperCase();
  }

  try {
    const res = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      result?: string;
      time_last_update_utc?: string;
      rates?: Record<string, number>;
    };
    const rate = data.rates?.[to];
    if (!rate) return [];
    const converted = amount * rate;

    return [
      {
        title: `Live Exchange Rate — ${from} to ${to}`,
        url: 'https://www.exchangerate-api.com/',
        source: 'ExchangeRate-API',
        publishedAt: data.time_last_update_utc || 'Live',
        snippet: `1 ${from} = ${rate.toFixed(4)} ${to}${
          amount !== 1 ? ` | ${amount.toLocaleString()} ${from} = ${converted.toLocaleString(undefined, { maximumFractionDigits: 4 })} ${to}` : ''
        }`,
      },
    ];
  } catch {
    return [];
  }
}

async function fetchLiveStocks(raw: string): Promise<WebSearchResult[]> {
  const lower = raw.toLowerCase();
  if (!/\b(stock|stocks|share|shares|ticker|nasdaq|nyse|price)\b/.test(lower) && !/\$[A-Z]{1,5}\b/.test(raw)) {
    return [];
  }

  const symbols = new Set<string>();
  const dollarMatches = raw.match(/\$([A-Z]{1,5})\b/g);
  if (dollarMatches) {
    for (const m of dollarMatches) symbols.add(m.slice(1));
  }
  for (const [name, sym] of Object.entries(STOCK_NAME_MAP)) {
    if (new RegExp(`\\b${name}\\b`, 'i').test(lower)) {
      symbols.add(sym);
    }
  }
  if (symbols.size === 0) return [];

  const targetSymbols = [...symbols].slice(0, 3);
  const results = await Promise.all(
    targetSymbols.map(async (symbol): Promise<WebSearchResult | null> => {
      try {
        const res = await fetch(
          `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
            symbol
          )}?interval=1d&range=2d`,
          {
            headers: { 'User-Agent': BROWSER_UA },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          }
        );
        if (!res.ok) return null;
        const data = (await res.json()) as {
          chart?: {
            result?: {
              meta?: {
                symbol?: string;
                currency?: string;
                exchangeName?: string;
                regularMarketPrice?: number;
                chartPreviousClose?: number;
                regularMarketTime?: number;
              };
            }[];
          };
        };
        const meta = data.chart?.result?.[0]?.meta;
        if (!meta?.regularMarketPrice) return null;
        const price = meta.regularMarketPrice;
        const prev = meta.chartPreviousClose;
        const changeText =
          prev && prev > 0
            ? ` (${price - prev >= 0 ? '+' : ''}${(price - prev).toFixed(2)}, ${
                ((price - prev) / prev) * 100 >= 0 ? '+' : ''
              }${(((price - prev) / prev) * 100).toFixed(2)}% vs prev close)`
            : '';
        const when = meta.regularMarketTime
          ? new Date(meta.regularMarketTime * 1000).toLocaleString('en-US', {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
              timeZoneName: 'short',
            })
          : 'Live';

        return {
          title: `${meta.symbol ?? symbol} Live Stock Quote`,
          url: `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}`,
          source: meta.exchangeName || 'Market Data',
          publishedAt: when,
          snippet: `${meta.symbol ?? symbol}: ${price.toFixed(2)} ${meta.currency ?? 'USD'}${changeText}`,
        };
      } catch {
        return null;
      }
    })
  );

  return results.filter((r): r is WebSearchResult => r !== null);
}

async function fetchLiveNewsRss(query: string, topHeadlines = false, maxResults = 6): Promise<WebSearchResult[]> {
  try {
    const url = topHeadlines
      ? 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en'
      : `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`;

    const res = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA, Accept: 'application/rss+xml, application/xml, text/xml' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const xml = await res.text();

    const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];
    const results: WebSearchResult[] = [];
    const seen = new Set<string>();

    for (const item of items) {
      if (results.length >= maxResults) break;
      const rawTitle = extractTag(item, 'title');
      const link = extractTag(item, 'link');
      const pubDate = extractTag(item, 'pubDate');
      const source = extractTag(item, 'source');
      const desc = extractTag(item, 'description');

      if (!rawTitle || !link || !isSafeHttpUrl(link) || seen.has(link)) continue;
      seen.add(link);

      const cleanTitle = source && rawTitle.endsWith(` - ${source}`)
        ? rawTitle.slice(0, -(source.length + 3)).trim()
        : rawTitle;
      const formattedDate = formatPubDate(pubDate);

      results.push({
        title: cleanTitle.slice(0, 140),
        url: link,
        source: source || undefined,
        publishedAt: formattedDate || undefined,
        snippet: (desc || cleanTitle).slice(0, 260),
      });
    }

    return results;
  } catch {
    return [];
  }
}

async function fetchWikipediaSummary(query: string, maxResults = 2): Promise<WebSearchResult[]> {
  if (!query) return [];
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&format=json&srlimit=${maxResults}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'STELLABYTE-Y1/1.0' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return [];

    const data = (await res.json()) as {
      query?: { search?: { title?: string; snippet?: string }[] };
    };
    return (data.query?.search ?? [])
      .filter((item): item is { title: string; snippet?: string } => Boolean(item.title))
      .map((item) => ({
        title: item.title,
        url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`,
        source: 'Wikipedia',
        snippet: decodeHtmlEntities(item.snippet ?? '').slice(0, 260),
      }));
  } catch {
    return [];
  }
}

export async function searchWeb(rawQuery: string, maxResults = 6): Promise<WebSearchResult[]> {
  const trimmed = rawQuery.trim();
  if (!trimmed) return [];

  const cacheKey = `${trimmed.toLowerCase()}::${maxResults}`;
  const cached = liveCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.results;
  }

  const lower = trimmed.toLowerCase();
  const normalized = normalizeSearchQuery(trimmed);
  const weatherCity = extractWeatherCity(trimmed);
  const topHeadlines = isTopHeadlinesQuery(lower);
  const newsFocused = isNewsFocused(lower);

  const tasks: Promise<WebSearchResult[]>[] = [];

  if (weatherCity) {
    tasks.push(fetchLiveWeather(weatherCity));
  }
  tasks.push(fetchLiveCrypto(trimmed));
  tasks.push(fetchLiveExchangeRate(trimmed));
  tasks.push(fetchLiveStocks(trimmed));

  // Always fetch live news for current/breaking/news queries (or general web queries)
  if (topHeadlines) {
    tasks.push(fetchLiveNewsRss('', true, maxResults));
  } else if (normalized) {
    tasks.push(fetchLiveNewsRss(normalized, false, newsFocused ? maxResults : Math.min(4, maxResults)));
  }

  // Run Wikipedia background lookup in parallel only when not purely weather/top-headlines
  if (!weatherCity && !topHeadlines && normalized.length >= 2) {
    tasks.push(fetchWikipediaSummary(normalized, 2));
  }

  const settled = await Promise.allSettled(tasks);
  const combined: WebSearchResult[] = [];
  const seenUrls = new Set<string>();

  for (const outcome of settled) {
    if (outcome.status !== 'fulfilled') continue;
    for (const item of outcome.value) {
      if (combined.length >= maxResults + 2) break;
      if (seenUrls.has(item.url)) continue;
      seenUrls.add(item.url);
      combined.push(item);
    }
  }

  // Prioritize structured live feeds (weather, crypto, FX, stocks) and news before Wikipedia
  const ranked = [
    ...combined.filter((r) => r.source !== 'Wikipedia'),
    ...combined.filter((r) => r.source === 'Wikipedia'),
  ].slice(0, maxResults);

  if (ranked.length > 0) {
    if (liveCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = liveCache.keys().next().value;
      if (oldestKey) liveCache.delete(oldestKey);
    }
    liveCache.set(cacheKey, { expiresAt: Date.now() + LIVE_CACHE_TTL_MS, results: ranked });
  }

  return ranked;
}

export function formatSearchContext(results: WebSearchResult[], currentDate: string): string {
  if (results.length === 0) return '';
  const lines = results.map((r, idx) => {
    const meta = [r.source, r.publishedAt].filter(Boolean).join(' • ');
    return `[${idx + 1}] ${r.title}${meta ? ` (${meta})` : ''}\nURL: ${r.url}${
      r.snippet ? `\nDetails: ${r.snippet}` : ''
    }`;
  });
  return [
    `Live real-time internet data (fetched ${currentDate}):`,
    ...lines,
    '',
    'Use these live real-time results directly to answer accurately with up-to-date numbers, headlines, dates, and sources. Highlight key timestamps or percentages naturally where helpful. Never say you lack live internet access when these results are provided. Never mention Gemini or Google.',
  ].join('\n');
}
