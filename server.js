const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const REQUEST_TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 5 * 60 * 1000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'of', 'in', 'on', 'to', 'for', 'with', 'and', 'or', 'by', 'is', 'using', 'from',
]);

// Simple in-memory TTL cache for search queries
const searchCache = new Map();

function getCached(key) {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    searchCache.delete(key);
    return null;
  }
  return entry.data;
}

function setCached(key, data) {
  if (searchCache.size > 200) {
    const oldestKey = searchCache.keys().next().value;
    searchCache.delete(oldestKey);
  }
  searchCache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

function extractKeywords(query) {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

function scoreMatch(title, query) {
  const normTitle = (title || '').toLowerCase();
  const normQuery = query.toLowerCase().trim();
  if (!normTitle) return 0;
  if (normTitle === normQuery) return 1000;
  if (normTitle.startsWith(normQuery)) return 700;
  if (normTitle.includes(normQuery)) return 500;

  const keywords = extractKeywords(query);
  if (keywords.length === 0) return 0;

  let matched = 0;
  for (const kw of keywords) {
    if (normTitle.includes(kw)) matched += 1;
  }
  return Math.round((matched / keywords.length) * 300) - Math.abs(normTitle.length - normQuery.length) * 0.2;
}

async function fetchWithTimeout(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        ...(options.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function searchLeetCode(query) {
  const fallbackUrl = `https://leetcode.com/problemset/?search=${encodeURIComponent(query)}`;
  const graphqlQuery = `
    query problemsetQuestionList($filters: QuestionListFilterInput, $limit: Int) {
      problemsetQuestionList: questionList(categorySlug: "", limit: $limit, skip: 0, filters: $filters) {
        questions: data {
          title
          titleSlug
          difficulty
          acRate
          paidOnly: isPaidOnly
        }
      }
    }
  `;

  const response = await fetchWithTimeout('https://leetcode.com/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: graphqlQuery,
      variables: { filters: { searchKeywords: query }, limit: 8 },
    }),
  });

  if (!response.ok) {
    throw new Error(`LeetCode HTTP ${response.status}`);
  }

  const json = await response.json();
  const questions = json?.data?.problemsetQuestionList?.questions || [];

  const results = questions
    .map((q) => ({
      title: q.title,
      url: `https://leetcode.com/problems/${q.titleSlug}/`,
      difficulty: q.difficulty || 'Unknown',
      meta: typeof q.acRate === 'number' ? `${q.acRate.toFixed(1)}% acceptance` : '',
      paidOnly: Boolean(q.paidOnly),
      score: scoreMatch(q.title, query),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  return { fallbackUrl, results };
}

async function fetchGfgByTerm(term) {
  const url = `https://practiceapi.geeksforgeeks.org/api/vr/problems/?pageMode=explore&page=1&searchQuery=${encodeURIComponent(term)}`;
  const response = await fetchWithTimeout(url);
  if (!response.ok) {
    throw new Error(`GFG HTTP ${response.status}`);
  }
  const json = await response.json();
  return json?.results || [];
}

async function searchGeeksForGeeks(query) {
  const fallbackUrl = `https://www.geeksforgeeks.org/explore?page=1&sortBy=submissions&searchQuery=${encodeURIComponent(query)}`;
  let raw = await fetchGfgByTerm(query);

  // If the exact phrase returns nothing, try keyword queries to find close matches
  if (raw.length === 0) {
    const keywords = extractKeywords(query).sort((a, b) => b.length - a.length).slice(0, 2);
    const merged = new Map();
    const batches = await Promise.allSettled(keywords.map((kw) => fetchGfgByTerm(kw)));
    for (const batch of batches) {
      if (batch.status === 'fulfilled') {
        for (const item of batch.value) {
          if (item.slug && !merged.has(item.slug)) {
            merged.set(item.slug, item);
          }
        }
      }
    }
    raw = Array.from(merged.values());
  }

  const results = raw
    .filter((item) => item.slug && item.problem_name)
    .map((item) => ({
      title: item.problem_name,
      url: `https://www.geeksforgeeks.org/problems/${item.slug}/1`,
      difficulty: item.difficulty || 'Practice',
      meta: item.accuracy ? `${item.accuracy} accuracy` : '',
      score: scoreMatch(item.problem_name, query),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  return { fallbackUrl, results };
}

async function fetchCodeChefByTerm(term) {
  const url = `https://www.codechef.com/api/list/problems?limit=20&page=0&search=${encodeURIComponent(term)}`;
  const response = await fetchWithTimeout(url);
  if (!response.ok) {
    throw new Error(`CodeChef HTTP ${response.status}`);
  }
  const json = await response.json();
  return json?.data || [];
}

async function searchCodeChef(query) {
  const fallbackUrl = `https://www.codechef.com/practice?search=${encodeURIComponent(query)}`;
  let raw = await fetchCodeChefByTerm(query);

  // CodeChef's search endpoint matches contiguous substrings; fall back to keywords for multi-word queries
  if (raw.length === 0) {
    const keywords = extractKeywords(query).sort((a, b) => b.length - a.length).slice(0, 2);
    const merged = new Map();
    const batches = await Promise.allSettled(keywords.map((kw) => fetchCodeChefByTerm(kw)));
    for (const batch of batches) {
      if (batch.status === 'fulfilled') {
        for (const item of batch.value) {
          if (item.code && !merged.has(item.code)) {
            merged.set(item.code, item);
          }
        }
      }
    }
    raw = Array.from(merged.values());
  }

  const results = raw
    .filter((item) => item.code && item.name)
    .map((item) => {
      const rating = Number(item.difficulty_rating);
      const difficulty = Number.isFinite(rating) && rating > 0 ? `Rating ${rating}` : 'Practice';
      const solved = Number(item.successful_submissions);
      return {
        title: item.name,
        code: item.code,
        url: `https://www.codechef.com/problems/${encodeURIComponent(item.code)}`,
        difficulty,
        meta: Number.isFinite(solved) && solved > 0 ? `${solved.toLocaleString()} solved` : `Code: ${item.code}`,
        score: scoreMatch(`${item.name} ${item.code}`, query),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);

  return { fallbackUrl, results };
}

async function handleSearch(query) {
  const startedAt = Date.now();
  const cacheKey = query.toLowerCase();
  const cached = getCached(cacheKey);
  if (cached) {
    return { ...cached, cached: true, elapsedMs: Date.now() - startedAt };
  }

  const [lcRes, gfgRes, ccRes] = await Promise.allSettled([
    searchLeetCode(query),
    searchGeeksForGeeks(query),
    searchCodeChef(query),
  ]);

  const formatResult = (settled, fallbackUrl) => {
    if (settled.status === 'fulfilled') {
      return { ok: true, ...settled.value };
    }
    return {
      ok: false,
      error: settled.reason?.message || 'Failed to fetch results',
      fallbackUrl,
      results: [],
    };
  };

  const payload = {
    query,
    cached: false,
    elapsedMs: Date.now() - startedAt,
    platforms: {
      leetcode: formatResult(lcRes, `https://leetcode.com/problemset/?search=${encodeURIComponent(query)}`),
      gfg: formatResult(gfgRes, `https://www.geeksforgeeks.org/explore?page=1&sortBy=submissions&searchQuery=${encodeURIComponent(query)}`),
      codechef: formatResult(ccRes, `https://www.codechef.com/practice?search=${encodeURIComponent(query)}`),
    },
  };

  setCached(cacheKey, payload);
  return payload;
}

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function serveStaticFile(res, reqPath) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const fullPath = path.normalize(path.join(PUBLIC_DIR, cleanPath));

  // Prevent path traversal outside PUBLIC_DIR
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://localhost:${PORT}`);

  if (req.method === 'GET' && parsedUrl.pathname === '/api/health') {
    sendJson(res, 200, { status: 'ok' });
    return;
  }

  if (req.method === 'GET' && parsedUrl.pathname === '/api/search') {
    const query = (parsedUrl.searchParams.get('q') || '').trim();
    if (!query) {
      sendJson(res, 400, { error: 'Please enter a problem name (q parameter is required).' });
      return;
    }
    if (query.length > 120) {
      sendJson(res, 400, { error: 'Query is too long (max 120 characters).' });
      return;
    }

    try {
      const data = await handleSearch(query);
      sendJson(res, 200, data);
    } catch (err) {
      sendJson(res, 500, { error: 'Unexpected search error', detail: err.message });
    }
    return;
  }

  if (req.method === 'GET') {
    serveStaticFile(res, parsedUrl.pathname);
    return;
  }

  res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Method Not Allowed');
});

server.listen(PORT, () => {
  console.log(`TriSolve running at http://localhost:${PORT}`);
});
