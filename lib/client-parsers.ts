import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import mammoth from "mammoth";
import JSZip from "jszip";

// pdf.js worker
GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

export type FileType = "pdf" | "docx" | "pptx" | "csv" | "txt" | "html" | "unknown";

export function detectFileType(file: File): FileType {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  const typeMap: Record<string, FileType> = {
    pdf: "pdf",
    docx: "docx",
    doc: "docx",
    pptx: "pptx",
    ppt: "pptx",
    csv: "csv",
    tsv: "csv",
    txt: "txt",
    html: "html",
    htm: "html",
  };
  return typeMap[ext] || "unknown";
}

export async function extractText(file: File): Promise<string> {
  const type = detectFileType(file);
  switch (type) {
    case "pdf":
      return extractPdf(file);
    case "docx":
      return extractDocx(file);
    case "pptx":
      return extractPptx(file);
    case "csv":
      return extractCsv(file);
    case "txt":
      return extractPlainText(file);
    case "html":
      return extractHtml(file);
    default:
      // Try as plain text
      return extractPlainText(file);
  }
}

async function extractPdf(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await getDocument({ data: arrayBuffer }).promise;
  const pages: string[] = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ");
    pages.push(text);
  }

  return pages.join("\n\n");
}

async function extractDocx(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.convertToHtml({ arrayBuffer });
  // Convert the HTML to simple markdown-ish text
  return htmlToSimpleMarkdown(result.value);
}

async function extractPptx(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(arrayBuffer);
  const slides: string[] = [];

  // PPTX files contain slide XML in ppt/slides/slide{n}.xml
  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => {
      const numA = parseInt(a.match(/slide(\d+)/)?.[1] || "0");
      const numB = parseInt(b.match(/slide(\d+)/)?.[1] || "0");
      return numA - numB;
    });

  for (const slidePath of slideFiles) {
    const xml = await zip.files[slidePath].async("text");
    // Extract text content from XML tags
    const texts: string[] = [];
    const matches = xml.matchAll(/<a:t[^>]*>([^<]*)<\/a:t>/g);
    for (const match of matches) {
      if (match[1].trim()) {
        texts.push(match[1]);
      }
    }
    if (texts.length > 0) {
      const slideNum = slidePath.match(/slide(\d+)/)?.[1];
      slides.push(`## Slide ${slideNum}\n\n${texts.join("\n")}`);
    }
  }

  return slides.join("\n\n---\n\n");
}

async function extractCsv(file: File): Promise<string> {
  const text = await file.text();
  const lines = text.trim().split("\n");
  if (lines.length === 0) return "";

  // Detect delimiter
  const firstLine = lines[0];
  const delimiter = firstLine.includes("\t") ? "\t" : ",";

  const rows = lines.map((line) => {
    // Simple CSV parsing (handles quoted fields)
    const cells: string[] = [];
    let current = "";
    let inQuotes = false;
    for (const char of line) {
      if (char === '"') {
        inQuotes = !inQuotes;
      } else if (char === delimiter && !inQuotes) {
        cells.push(current.trim());
        current = "";
      } else {
        current += char;
      }
    }
    cells.push(current.trim());
    return cells;
  });

  if (rows.length === 0) return text;

  // Build markdown table
  const header = rows[0];
  const mdLines = [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.slice(1).map((row) => `| ${row.join(" | ")} |`),
  ];

  return mdLines.join("\n");
}

async function extractPlainText(file: File): Promise<string> {
  return file.text();
}

async function extractHtml(file: File): Promise<string> {
  const html = await file.text();
  return htmlToSimpleMarkdown(html);
}

function htmlToSimpleMarkdown(html: string): string {
  let md = html;

  // Headings
  md = md.replace(/<h1[^>]*>(.*?)<\/h1>/gi, "# $1\n\n");
  md = md.replace(/<h2[^>]*>(.*?)<\/h2>/gi, "## $1\n\n");
  md = md.replace(/<h3[^>]*>(.*?)<\/h3>/gi, "### $1\n\n");
  md = md.replace(/<h4[^>]*>(.*?)<\/h4>/gi, "#### $1\n\n");
  md = md.replace(/<h5[^>]*>(.*?)<\/h5>/gi, "##### $1\n\n");
  md = md.replace(/<h6[^>]*>(.*?)<\/h6>/gi, "###### $1\n\n");

  // Bold / italic
  md = md.replace(/<strong[^>]*>(.*?)<\/strong>/gi, "**$1**");
  md = md.replace(/<b[^>]*>(.*?)<\/b>/gi, "**$1**");
  md = md.replace(/<em[^>]*>(.*?)<\/em>/gi, "*$1*");
  md = md.replace(/<i[^>]*>(.*?)<\/i>/gi, "*$1*");

  // Links
  md = md.replace(/<a[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gi, "[$2]($1)");

  // Lists
  md = md.replace(/<li[^>]*>(.*?)<\/li>/gi, "- $1\n");
  md = md.replace(/<\/?[uo]l[^>]*>/gi, "\n");

  // Paragraphs and breaks
  md = md.replace(/<p[^>]*>(.*?)<\/p>/gi, "$1\n\n");
  md = md.replace(/<br\s*\/?>/gi, "\n");

  // Tables
  md = md.replace(/<table[^>]*>(.*?)<\/table>/gis, (_, tableContent) => {
    const rows: string[][] = [];
    const rowMatches = tableContent.matchAll(/<tr[^>]*>(.*?)<\/tr>/gis);
    for (const rowMatch of rowMatches) {
      const cells: string[] = [];
      const cellMatches = rowMatch[1].matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/gis);
      for (const cellMatch of cellMatches) {
        cells.push(cellMatch[1].replace(/<[^>]*>/g, "").trim());
      }
      rows.push(cells);
    }
    if (rows.length === 0) return "";
    const header = `| ${rows[0].join(" | ")} |`;
    const sep = `| ${rows[0].map(() => "---").join(" | ")} |`;
    const body = rows.slice(1).map((r) => `| ${r.join(" | ")} |`).join("\n");
    return `${header}\n${sep}\n${body}\n\n`;
  });

  // Strip remaining HTML tags
  md = md.replace(/<[^>]*>/g, "");

  // Decode common entities
  md = md.replace(/&amp;/g, "&");
  md = md.replace(/&lt;/g, "<");
  md = md.replace(/&gt;/g, ">");
  md = md.replace(/&quot;/g, '"');
  md = md.replace(/&#39;/g, "'");
  md = md.replace(/&nbsp;/g, " ");

  // Clean up whitespace
  md = md.replace(/\n{3,}/g, "\n\n");

  return md.trim();
}
