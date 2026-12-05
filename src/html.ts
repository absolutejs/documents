import { normalizeWhitespace } from "./text";

const HTML_ENTITY_REPLACEMENTS = [
  [/&nbsp;/gi, " "],
  [/&amp;/gi, "&"],
  [/&lt;/gi, "<"],
  [/&gt;/gi, ">"],
  [/&quot;/gi, '"'],
  [/&#39;/gi, "'"],
  [/&#x27;/gi, "'"],
  [/&#x2f;/gi, "/"],
] as const;

export const decodeHtmlEntities = (value: string) => {
  let output = value;
  for (const [pattern, replacement] of HTML_ENTITY_REPLACEMENTS) {
    output = output.replace(pattern, replacement);
  }

  output = output.replace(/&#(\d+);/g, (_, code) =>
    String.fromCodePoint(Number(code)),
  );

  return output.replace(/&#x([0-9a-f]+);/gi, (_, code) =>
    String.fromCodePoint(parseInt(code, 16)),
  );
};

const formatHtmlLinkContext = (href: string) => {
  const decoded = decodeHtmlEntities(href.trim());
  if (!decoded) {
    return undefined;
  }

  if (decoded.startsWith("#")) {
    return decoded;
  }

  if (/^[a-z]+:/i.test(decoded)) {
    try {
      const url = new URL(decoded);
      const path = url.pathname === "/" ? "" : url.pathname;
      return `${url.hostname}${path}`;
    } catch {
      return decoded;
    }
  }

  return decoded;
};

export const stripHtmlTags = (value: string) => {
  const withoutTags = value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(
      /<a\b[^>]*href=(['"])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
      (_match, _quote: string, href: string, inner: string) => {
        const label = normalizeWhitespace(stripHtmlTags(inner));
        const context = formatHtmlLinkContext(href);
        if (!label) {
          return context ?? " ";
        }
        if (!context || context === label) {
          return label;
        }

        return `${label} (${context})`;
      },
    )
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|article|li|ul|ol|h[1-6]|table|tr)>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, " ");

  return decodeHtmlEntities(withoutTags);
};

const stripHtmlNoiseBlocks = (value: string) =>
  value
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(
      /<([a-z0-9:_-]+)\b[^>]*\b(hidden|aria-hidden=(['"])true\3)[^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    )
    .replace(
      /<(nav|footer|header|aside|form|dialog)\b[^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    )
    .replace(
      /<([a-z0-9:_-]+)\b[^>]*\b(?:id|class)=(['"])[^'"]*(nav|menu|footer|header|sidebar|promo|banner|cookie|breadcrumb|share|social|subscribe|newsletter|modal)[^'"]*\2[^>]*>[\s\S]*?<\/\1>/gi,
      " ",
    );

const collectHtmlContentCandidates = (value: string) => {
  const patterns: Array<{
    contentGroup: number;
    pattern: RegExp;
  }> = [
    {
      contentGroup: 1,
      pattern: /<main\b[^>]*>([\s\S]*?)<\/main>/gi,
    },
    {
      contentGroup: 1,
      pattern: /<article\b[^>]*>([\s\S]*?)<\/article>/gi,
    },
    {
      contentGroup: 3,
      pattern:
        /<([a-z0-9:_-]+)\b[^>]*\brole=(['"])main\2[^>]*>([\s\S]*?)<\/\1>/gi,
    },
    {
      contentGroup: 4,
      pattern:
        /<([a-z0-9:_-]+)\b[^>]*\b(?:id|class)=(['"])[^'"]*(content|article|main|post|body)[^'"]*\2[^>]*>([\s\S]*?)<\/\1>/gi,
    },
  ];
  const candidates: string[] = [];

  for (const entry of patterns) {
    for (const match of value.matchAll(entry.pattern)) {
      const rawCandidate = match[entry.contentGroup];
      const candidate = typeof rawCandidate === "string" ? rawCandidate : "";
      if (candidate.trim()) {
        candidates.push(candidate.trim());
      }
    }
  }

  return candidates;
};

export const extractMainHtmlContent = (value: string) => {
  const trimmed = value.trim();
  if (!/<html\b|<body\b|<main\b|<article\b/i.test(trimmed)) {
    return value;
  }

  const stripped = stripHtmlNoiseBlocks(trimmed);
  const candidates = collectHtmlContentCandidates(stripped);

  if (candidates.length > 0) {
    const bestCandidate = candidates
      .map((candidate) => ({
        candidate,
        score: stripHtmlTags(candidate).replace(/\s+/g, " ").trim().length,
      }))
      .sort((left, right) => right.score - left.score)[0]?.candidate;
    if (bestCandidate) {
      return bestCandidate;
    }
  }

  const bodyMatch = stripped.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  if (bodyMatch?.[1]) {
    return bodyMatch[1];
  }

  return stripped;
};

export const stripHtml = (value: string) => {
  const focused = extractMainHtmlContent(value);

  return normalizeWhitespace(stripHtmlTags(focused));
};
