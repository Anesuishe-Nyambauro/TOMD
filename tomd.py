#!/usr/bin/env python3
"""TOMD — PDF/URL to Markdown converter for LLM consumption."""

import argparse
import os
import re
import sys
import tempfile
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Optional
from urllib.parse import urlparse

import requests
import pymupdf4llm


# Common SaaS / platform names to look for when scanning content.
# Users can also supply their own via --topics.
KNOWN_PLATFORMS = [
    "Intercom", "Zendesk", "HubSpot", "Salesforce", "Drift", "Freshdesk",
    "Slack", "Discord", "Notion", "Airtable", "Asana", "Jira", "Linear",
    "Stripe", "Shopify", "Twilio", "SendGrid", "Mailchimp", "Klaviyo",
    "Segment", "Amplitude", "Mixpanel", "PostHog", "Datadog", "Sentry",
    "Vercel", "Netlify", "AWS", "Azure", "GCP", "Cloudflare",
    "OpenAI", "Anthropic", "Cohere", "LangChain", "Pinecone",
    "MongoDB", "PostgreSQL", "Redis", "Supabase", "Firebase",
    "Webflow", "WordPress", "Squarespace", "Wix",
    "Figma", "Canva", "Miro", "Loom",
    "GitHub", "GitLab", "Bitbucket",
    "Zapier", "Make", "n8n",
    "ChatGPT", "Claude", "Gemini", "Copilot",
]


def slugify(text: str) -> str:
    """Convert text to a filesystem-safe slug."""
    text = text.lower().strip()
    text = re.sub(r"[^\w\s-]", "", text)
    text = re.sub(r"[\s_]+", "-", text)
    return text[:80].strip("-")


def fetch_pdf(url: str, tmp_dir: str) -> str:
    """Download a PDF from a URL and return the local path."""
    print(f"  Downloading: {url}")
    resp = requests.get(url, timeout=30, headers={
        "User-Agent": "Mozilla/5.0 (TOMD PDF Converter)"
    })
    resp.raise_for_status()

    parsed = urlparse(url)
    filename = os.path.basename(parsed.path) or "document.pdf"
    if not filename.endswith(".pdf"):
        filename += ".pdf"

    local_path = os.path.join(tmp_dir, filename)
    with open(local_path, "wb") as f:
        f.write(resp.content)
    print(f"  Saved to: {local_path}")
    return local_path


def pdf_to_markdown(pdf_path: str) -> tuple[str, str]:
    """Convert a PDF to markdown. Returns (title, markdown_content)."""
    md_text = pymupdf4llm.to_markdown(pdf_path)

    title = Path(pdf_path).stem.replace("-", " ").replace("_", " ").title()
    for line in md_text.split("\n"):
        line = line.strip()
        if line.startswith("# "):
            title = line.lstrip("# ").strip()
            break
        if line and not line.startswith("#"):
            title = line[:100]
            break

    # Clean markdown formatting from title
    title = re.sub(r"\*\*(.+?)\*\*", r"\1", title)
    title = re.sub(r"[*_`]", "", title)

    return title, md_text


def build_frontmatter(title: str, source: str) -> str:
    """Build YAML frontmatter block."""
    return (
        f"---\n"
        f"title: \"{title}\"\n"
        f"source: \"{source}\"\n"
        f"converted: \"{datetime.now().strftime('%Y-%m-%d')}\"\n"
        f"---\n\n"
    )


def process_sources(sources: list[str]) -> list[dict]:
    """Process a list of URLs and file paths into markdown documents."""
    results = []

    with tempfile.TemporaryDirectory() as tmp_dir:
        for source in sources:
            source = source.strip()
            if not source:
                continue

            print(f"\nProcessing: {source}")

            try:
                if source.startswith(("http://", "https://")):
                    pdf_path = fetch_pdf(source, tmp_dir)
                else:
                    pdf_path = os.path.expanduser(source)
                    if not os.path.exists(pdf_path):
                        print(f"  ERROR: File not found: {pdf_path}")
                        continue

                title, md_content = pdf_to_markdown(pdf_path)

                results.append({
                    "title": title,
                    "source": source,
                    "content": md_content,
                })
                print(f"  Done: {title}")

            except Exception as e:
                print(f"  ERROR: {e}")

    return results


# ---------------------------------------------------------------------------
# Content splitting: break markdown into chunks (by paragraph / section)
# ---------------------------------------------------------------------------

def split_into_chunks(md_text: str) -> list[str]:
    """Split markdown into meaningful chunks (sections or paragraph groups).

    A chunk boundary is a blank line that is followed by a heading, or two+
    consecutive blank lines.  This keeps related paragraphs together while
    still producing granular-enough pieces for topic matching.
    """
    chunks: list[str] = []
    current: list[str] = []

    for line in md_text.split("\n"):
        # Start a new chunk on headings
        if re.match(r"^#{1,6}\s", line) and current:
            chunks.append("\n".join(current))
            current = []
        current.append(line)

    if current:
        chunks.append("\n".join(current))

    return chunks


# ---------------------------------------------------------------------------
# Topic detection
# ---------------------------------------------------------------------------

def detect_topics(results: list[dict], extra_topics: Optional[list[str]] = None) -> list[str]:
    """Scan all documents and return topic names that appear 2+ times across chunks."""
    all_text = " ".join(doc["content"] for doc in results)

    candidates = list(KNOWN_PLATFORMS)
    if extra_topics:
        candidates.extend(extra_topics)

    # Also detect capitalized multi-word proper nouns that appear frequently
    # (catches platforms not in KNOWN_PLATFORMS)
    proper_nouns = re.findall(r"\b([A-Z][a-z]+(?:\s[A-Z][a-z]+)*)\b", all_text)
    noun_counts = Counter(proper_nouns)
    for noun, count in noun_counts.items():
        if count >= 5 and noun not in candidates and len(noun) > 3:
            candidates.append(noun)

    # Filter to topics actually mentioned in the content
    found: list[str] = []
    for topic in candidates:
        pattern = re.compile(r"\b" + re.escape(topic) + r"\b", re.IGNORECASE)
        if pattern.search(all_text):
            found.append(topic)

    return sorted(set(found))


def ask_topics(auto_detected: list[str]) -> list[str]:
    """Show detected topics, let user confirm/edit."""
    print("\n--- Detected topics across your documents ---")
    for i, t in enumerate(auto_detected, 1):
        print(f"  {i}. {t}")

    print("\nOptions:")
    print("  [enter]  Use all detected topics")
    print("  [1,3,5]  Use only those numbered topics")
    print("  [+Name]  Add extra topics (comma-separated, prefix with +)")
    print("  [custom] Type your own comma-separated list to replace all")

    raw = input("\nYour choice: ").strip()

    if not raw:
        return auto_detected

    # Numbered selection like "1,3,5"
    if all(part.strip().isdigit() for part in raw.split(",")):
        indices = [int(x.strip()) - 1 for x in raw.split(",")]
        return [auto_detected[i] for i in indices if 0 <= i < len(auto_detected)]

    # Add extras like "+Notion, +Loom"
    if raw.startswith("+"):
        extras = [t.strip().lstrip("+") for t in raw.split(",")]
        return auto_detected + extras

    # Full custom list
    return [t.strip() for t in raw.split(",") if t.strip()]


def write_by_topic(results: list[dict], topics: list[str], output_dir: str):
    """For each topic, gather all relevant chunks from all docs into {topic}.md."""
    os.makedirs(output_dir, exist_ok=True)

    for topic in topics:
        pattern = re.compile(r"\b" + re.escape(topic) + r"\b", re.IGNORECASE)
        sections: list[dict] = []  # {source, title, chunk}

        for doc in results:
            chunks = split_into_chunks(doc["content"])
            matching = [c for c in chunks if pattern.search(c)]
            if matching:
                sections.append({
                    "title": doc["title"],
                    "source": doc["source"],
                    "chunks": matching,
                })

        if not sections:
            continue

        filename = slugify(topic) + ".md"
        filepath = os.path.join(output_dir, filename)
        total_sources = len(sections)

        with open(filepath, "w") as f:
            f.write(f"---\n")
            f.write(f"topic: \"{topic}\"\n")
            f.write(f"sources: {total_sources}\n")
            f.write(f"converted: \"{datetime.now().strftime('%Y-%m-%d')}\"\n")
            f.write(f"---\n\n")
            f.write(f"# {topic}\n\n")
            f.write(f"Information about **{topic}** gathered from {total_sources} source(s).\n\n")

            for sec in sections:
                f.write(f"\n---\n\n")
                f.write(f"## From: {sec['title']}\n\n")
                f.write(f"> Source: {sec['source']}\n\n")
                for chunk in sec["chunks"]:
                    f.write(chunk.strip() + "\n\n")

        print(f"  Written: {filepath} ({total_sources} source(s))")


# ---------------------------------------------------------------------------
# Separate file output (unchanged)
# ---------------------------------------------------------------------------

def write_separate(results: list[dict], output_dir: str):
    """Write each document as a separate markdown file."""
    os.makedirs(output_dir, exist_ok=True)
    for doc in results:
        filename = slugify(doc["title"]) + ".md"
        filepath = os.path.join(output_dir, filename)
        with open(filepath, "w") as f:
            f.write(build_frontmatter(doc["title"], doc["source"]))
            f.write(doc["content"])
        print(f"  Written: {filepath}")


# ---------------------------------------------------------------------------
# Interactive prompt
# ---------------------------------------------------------------------------

def ask_output_mode() -> str:
    """Prompt user for output mode."""
    print("\nHow would you like the output?")
    print("  [1] Separate files — one .md per PDF")
    print("  [2] By topic — groups content mentioning the same platform/topic into one .md")
    while True:
        choice = input("\nChoice (1 or 2): ").strip()
        if choice in ("1", "2"):
            return "separate" if choice == "1" else "topic"
        print("Please enter 1 or 2.")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(
        description="TOMD — Convert PDFs and URLs to LLM-ready Markdown",
        epilog="Examples:\n"
               "  python tomd.py report.pdf\n"
               "  python tomd.py https://example.com/paper.pdf ./local.pdf\n"
               "  python tomd.py -f sources.txt -o ./output\n"
               "  python tomd.py --mode separate report.pdf\n"
               "  python tomd.py --mode topic --topics Intercom,Zendesk *.pdf\n",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("sources", nargs="*", help="PDF file paths or URLs")
    parser.add_argument("-f", "--file", help="Text file with one source per line")
    parser.add_argument("-o", "--output", default="./output", help="Output directory (default: ./output)")
    parser.add_argument("--mode", choices=["separate", "topic", "ask"],
                        default="ask", help="Output mode (default: ask)")
    parser.add_argument("--topics", help="Comma-separated topic names for topic mode (skips auto-detect prompt)")

    args = parser.parse_args()

    # Collect sources
    sources = list(args.sources) if args.sources else []
    if args.file:
        with open(args.file) as f:
            sources.extend(line.strip() for line in f if line.strip() and not line.startswith("#"))

    if not sources:
        parser.print_help()
        print("\nError: No sources provided. Pass PDF paths/URLs as arguments or use -f.")
        sys.exit(1)

    print(f"TOMD — Processing {len(sources)} source(s)...")

    # Process all sources
    results = process_sources(sources)

    if not results:
        print("\nNo documents were successfully converted.")
        sys.exit(1)

    print(f"\nSuccessfully converted {len(results)} document(s).")

    # Determine output mode
    mode = args.mode
    if mode == "ask":
        mode = ask_output_mode()

    # Write output
    print(f"\nWriting output ({mode})...")
    if mode == "separate":
        write_separate(results, args.output)
    else:
        # Topic mode — detect or use provided topics
        extra = [t.strip() for t in args.topics.split(",")] if args.topics else None
        if extra:
            topics = extra
            print(f"  Using provided topics: {', '.join(topics)}")
        else:
            auto = detect_topics(results, extra)
            if not auto:
                print("  No topics detected. Falling back to separate mode.")
                write_separate(results, args.output)
                return
            topics = ask_topics(auto)

        write_by_topic(results, topics, args.output)

    print(f"\nDone! Files in: {os.path.abspath(args.output)}")


if __name__ == "__main__":
    main()
