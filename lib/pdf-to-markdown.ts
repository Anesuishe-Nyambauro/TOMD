import pdf from "pdf-parse";

function cleanTitle(raw: string): string {
  return raw
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/[*_`]/g, "")
    .trim();
}

export async function pdfToMarkdown(
  buffer: Buffer,
  fallbackName: string
): Promise<{ title: string; content: string }> {
  const data = await pdf(buffer);
  const text = data.text || "";

  // Convert plain text to basic markdown
  const lines = text.split("\n");
  const mdLines: string[] = [];
  let title = fallbackName.replace(/\.pdf$/i, "").replace(/[-_]/g, " ");

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      mdLines.push("");
      continue;
    }
    mdLines.push(trimmed);
  }

  // Try to extract title from first non-empty line
  for (const line of mdLines) {
    if (line.trim()) {
      title = cleanTitle(line.trim().slice(0, 120));
      break;
    }
  }

  const content = mdLines.join("\n");
  return { title, content };
}
