import { NextRequest, NextResponse } from "next/server";
import { fetchUrlToMarkdown } from "@/lib/fetch-url";
import { detectTopics } from "@/lib/topics";
import type { ConvertedDoc } from "@/lib/types";

export const maxDuration = 60;

interface DocInput {
  title: string;
  source: string;
  content: string;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const docs: ConvertedDoc[] = [];

    // Documents already parsed client-side
    if (body.documents) {
      for (const doc of body.documents as DocInput[]) {
        docs.push({ title: doc.title, source: doc.source, content: doc.content });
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

    const topics = detectTopics(docs);

    return NextResponse.json({
      topics,
      documents: docs.map((d) => ({ title: d.title, source: d.source })),
    });
  } catch (e) {
    console.error("detect-topics error:", e);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}
