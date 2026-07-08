const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = process.env.PORT || 4173;
const PUBLIC_DIR = path.join(__dirname, "public");
const CACHE_TTL_MS = 10 * 60 * 1000;

let cache = {
  updatedAt: 0,
  payload: null
};

const sources = [
  {
    name: "Google News: Алматы LiXiang",
    query: "\"LiXiang\" OR \"Li Auto\" OR \"Лисян\" Алматы"
  },
  {
    name: "Google News: Казахстан LiXiang",
    query: "\"LiXiang\" OR \"Li Auto\" OR \"Лисян\" Казахстан"
  },
  {
    name: "Google News: электромобили Алматы",
    query: "\"электромобили\" Алматы \"LiXiang\" OR \"Li Auto\""
  },
  {
    name: "Google News: зарядки Алматы",
    query: "\"зарядка электромобилей\" Алматы OR \"электрозарядки\" Алматы"
  }
];

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

function googleNewsUrl(query) {
  const url = new URL("https://news.google.com/rss/search");
  url.searchParams.set("q", query);
  url.searchParams.set("hl", "ru");
  url.searchParams.set("gl", "KZ");
  url.searchParams.set("ceid", "KZ:ru");
  return url.toString();
}

function fetchText(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (compatible; LixiangAlmatyNews/1.0; +https://localhost)"
        },
        timeout: 12000
      },
      (response) => {
        if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
          resolve(fetchText(response.headers.location));
          return;
        }

        if (response.statusCode !== 200) {
          reject(new Error(`HTTP ${response.statusCode}`));
          response.resume();
          return;
        }

        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () => resolve(body));
      }
    );

    request.on("timeout", () => {
      request.destroy(new Error("Request timed out"));
    });
    request.on("error", reject);
  });
}

function decodeEntities(value = "") {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function stripHtml(value = "") {
  return decodeEntities(value)
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(item, tag) {
  const match = item.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? decodeEntities(match[1]).trim() : "";
}

function normalizeLink(rawLink) {
  try {
    const url = new URL(rawLink);
    const target = url.searchParams.get("url");
    return target || rawLink;
  } catch {
    return rawLink;
  }
}

function relevanceScore(article) {
  const text = `${article.title} ${article.summary}`.toLowerCase();
  const terms = [
    "lixiang",
    "li auto",
    "лисян",
    "ли сян",
    "ideal",
    "алматы",
    "казахстан",
    "электромоб",
    "заряд"
  ];

  return terms.reduce((score, term) => score + (text.includes(term) ? 1 : 0), 0);
}

function isClassifiedListing(article) {
  return /№\s*\d+/i.test(`${article.title} ${article.summary}`);
}

function parseRss(xml, sourceName) {
  const items = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];

  return items.map((item) => {
    const title = stripHtml(extractTag(item, "title"));
    const rawDescription = extractTag(item, "description");
    const summary = stripHtml(rawDescription);
    const link = normalizeLink(stripHtml(extractTag(item, "link")));
    const publishedAt = stripHtml(extractTag(item, "pubDate"));
    const source = stripHtml(extractTag(item, "source")) || sourceName;
    const timestamp = publishedAt ? Date.parse(publishedAt) : 0;

    return {
      id: `${title}-${link}`,
      title,
      summary,
      link,
      source,
      sourceQuery: sourceName,
      publishedAt,
      timestamp: Number.isNaN(timestamp) ? 0 : timestamp,
      relevance: 0
    };
  });
}

async function collectNews(force = false) {
  const now = Date.now();
  if (!force && cache.payload && now - cache.updatedAt < CACHE_TTL_MS) {
    return cache.payload;
  }

  const settled = await Promise.allSettled(
    sources.map(async (source) => {
      const xml = await fetchText(googleNewsUrl(source.query));
      return parseRss(xml, source.name);
    })
  );

  const errors = [];
  const seen = new Set();
  const articles = [];

  settled.forEach((result, index) => {
    if (result.status === "rejected") {
      errors.push(`${sources[index].name}: ${result.reason.message}`);
      return;
    }

    result.value.forEach((article) => {
      const key = article.link || article.title;
      if (!key || seen.has(key) || isClassifiedListing(article)) return;
      seen.add(key);
      article.relevance = relevanceScore(article);
      articles.push(article);
    });
  });

  articles.sort((a, b) => {
    if (b.relevance !== a.relevance) return b.relevance - a.relevance;
    return b.timestamp - a.timestamp;
  });

  const payload = {
    updatedAt: new Date().toISOString(),
    articles,
    errors,
    sourceCount: sources.length
  };

  cache = {
    updatedAt: now,
    payload
  };

  return payload;
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(payload));
}

function serveStatic(request, response) {
  const requestUrl = new URL(request.url, `http://${request.headers.host}`);
  const pathname = decodeURIComponent(requestUrl.pathname);
  const safePath =
    pathname === "/"
      ? "index.html"
      : path.normalize(pathname.replace(/^\/+/, "")).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }

    const ext = path.extname(filePath);
    response.writeHead(200, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream"
    });
    response.end(data);
  });
}

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url, `http://${request.headers.host}`);

  if (requestUrl.pathname === "/api/news") {
    try {
      const news = await collectNews(requestUrl.searchParams.get("refresh") === "1");
      sendJson(response, 200, news);
    } catch (error) {
      sendJson(response, 500, {
        updatedAt: new Date().toISOString(),
        articles: [],
        errors: [error.message],
        sourceCount: sources.length
      });
    }
    return;
  }

  serveStatic(request, response);
});

server.listen(PORT, () => {
  console.log(`LiXiang Almaty News is running at http://localhost:${PORT}`);
});
