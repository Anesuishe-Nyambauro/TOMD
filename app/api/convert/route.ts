import { NextRequest, NextResponse } from "next/server";
import JSZip from "jszip";
import { fetchUrlToMarkdown } from "@/lib/fetch-url";
import { groupByTopics } from "@/lib/topics";
import type { ConvertedDoc } from "@/lib/types";

export const maxDuration = 60;

function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_]+/g, "-")
    .slice(0, 80)
    .replace(/-+$/, "");
}

interface DocInput {
  title: string;
  source: string;
  content: string;
  published?: string;
  updated?: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const mode: string = body.mode || "separate";
    const selectedTopics: string[] = body.topics || [];
    const docs: ConvertedDoc[] = [];

    // Documents already parsed client-side
    if (body.documents) {
      for (const doc of body.documents as DocInput[]) {
        docs.push({
          title: doc.title,
          source: doc.source,
          content: doc.content,
          published: doc.published,
          updated: doc.updated,
        });
      }
    }

    // URLs still need server-side fetching — merge with user-provided metadata
    const urlMeta: Record<string, { title?: string; published?: string; updated?: string }> = {};
    if (body.urlMeta) {
      for (const meta of body.urlMeta as Array<{ source: string; title?: string; published?: string; updated?: string }>) {
        urlMeta[meta.source] = meta;
      }
    }

    if (body.urls) {
      for (const url of body.urls as string[]) {
        try {
          const { title: extractedTitle, content } = await fetchUrlToMarkdown(url);
          const meta = urlMeta[url] || {};
          docs.push({
            title: meta.title || extractedTitle,
            source: url,
            content,
            published: meta.published,
            updated: meta.updated,
          });
        } catch (e) {
          console.error(`Failed to fetch ${url}:`, e);
        }
      }
    }

    if (docs.length === 0) {
      return NextResponse.json({ error: "No documents could be processed" }, { status: 400 });
    }

    const zip = new JSZip();

    if (mode === "topic" && selectedTopics.length > 0) {
      const groups = groupByTopics(docs, selectedTopics);
      for (const group of groups) {
        zip.file(`${slugify(group.topic)}.md`, group.content);
      }
    } else {
      for (const doc of docs) {
        let frontmatter = `---\ntitle: "${doc.title}"\nsource: "${doc.source}"\n`;
        if (doc.published) frontmatter += `published: "${doc.published}"\n`;
        if (doc.updated) frontmatter += `updated: "${doc.updated}"\n`;
        frontmatter += `---\n\n`;
        zip.file(`${slugify(doc.title)}.md`, frontmatter + doc.content);
      }
    }

    const zipBase64 = await zip.generateAsync({ type: "base64" });
    const zipBytes = Uint8Array.from(atob(zipBase64), (c) => c.charCodeAt(0));

    return new NextResponse(zipBytes as unknown as BodyInit, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="tomd-output.zip"`,
      },
    });
  } catch (e) {
    console.error("convert error:", e);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}
