import { pdfToMarkdown } from "./pdf-to-markdown";
import TurndownService from "turndown";

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
});

function isPdfUrl(url: string, contentType: string): boolean {
  if (contentType.includes("application/pdf")) return true;
  if (url.toLowerCase().endsWith(".pdf")) return true;
  return false;
}

export async function fetchUrlToMarkdown(
  url: string
): Promise<{ title: string; content: string }> {
  const resp = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (TOMD Converter)" },
  });

  if (!resp.ok) {
    throw new Error(`Failed to fetch ${url}: ${resp.status} ${resp.statusText}`);
  }

  const contentType = resp.headers.get("content-type") || "";

  if (isPdfUrl(url, contentType)) {
    const buffer = Buffer.from(await resp.arrayBuffer());
    return pdfToMarkdown(buffer, url);
  }

  // Treat as HTML web page
  const html = await resp.text();

  // Extract <title>
  const titleMatch = html.match(/<title[^>]*>(.*?)<\/title>/is);
  const title = titleMatch
    ? titleMatch[1].replace(/\s+/g, " ").trim()
    : new URL(url).hostname;

  // Strip script/style/nav/footer before converting
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<nav[\s\S]*?<\/nav>/gi, "")
    .replace(/<footer[\s\S]*?<\/footer>/gi, "")
    .replace(/<header[\s\S]*?<\/header>/gi, "");

  // Try to extract just the main/article content
  const articleMatch = cleaned.match(
    /<(?:article|main)[^>]*>([\s\S]*?)<\/(?:article|main)>/i
  );
  const bodyMatch = cleaned.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const contentHtml = articleMatch?.[1] || bodyMatch?.[1] || cleaned;

  const markdown = turndown.turndown(contentHtml);

  return { title, content: markdown };
}
