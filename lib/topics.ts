import type { ConvertedDoc, TopicGroup } from "./types";

const KNOWN_PLATFORMS = [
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
];

export function detectTopics(docs: ConvertedDoc[]): string[] {
  const allText = docs.map((d) => d.content).join(" ");

  const candidates = [...KNOWN_PLATFORMS];

  // Detect frequently-mentioned proper nouns not in the known list
  const matches = allText.match(/\b[A-Z][a-z]+(?:\s[A-Z][a-z]+)*\b/g) || [];
  const counts: Record<string, number> = {};
  for (const m of matches) {
    if (m.length > 3) {
      counts[m] = (counts[m] || 0) + 1;
    }
  }
  for (const [noun, count] of Object.entries(counts)) {
    if (count >= 5 && !candidates.includes(noun)) {
      candidates.push(noun);
    }
  }

  // Filter to topics actually present
  const found: string[] = [];
  for (const topic of candidates) {
    const regex = new RegExp(`\\b${escapeRegex(topic)}\\b`, "i");
    if (regex.test(allText)) {
      found.push(topic);
    }
  }

  return [...new Set(found)].sort();
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function splitIntoChunks(md: string): string[] {
  const chunks: string[] = [];
  let current: string[] = [];

  for (const line of md.split("\n")) {
    if (/^#{1,6}\s/.test(line) && current.length > 0) {
      chunks.push(current.join("\n"));
      current = [];
    }
    current.push(line);
  }
  if (current.length > 0) {
    chunks.push(current.join("\n"));
  }
  return chunks;
}

export function groupByTopics(
  docs: ConvertedDoc[],
  topics: string[]
): TopicGroup[] {
  const groups: TopicGroup[] = [];

  for (const topic of topics) {
    const regex = new RegExp(`\\b${escapeRegex(topic)}\\b`, "i");
    const sections: Array<{ title: string; source: string; published?: string; updated?: string; chunks: string[] }> = [];

    for (const doc of docs) {
      const chunks = splitIntoChunks(doc.content);
      const matching = chunks.filter((c) => regex.test(c));
      if (matching.length > 0) {
        sections.push({
          title: doc.title,
          source: doc.source,
          published: doc.published,
          updated: doc.updated,
          chunks: matching,
        });
      }
    }

    if (sections.length === 0) continue;

    let md = `---\ntopic: "${topic}"\nsources: ${sections.length}\n---\n\n`;
    md += `# ${topic}\n\nInformation about **${topic}** gathered from ${sections.length} source(s).\n\n`;

    for (const sec of sections) {
      md += `\n---\n\n## From: ${sec.title}\n\n> Source: ${sec.source}\n`;
      if (sec.published) md += `> Published: ${sec.published}\n`;
      if (sec.updated) md += `> Updated: ${sec.updated}\n`;
      md += `\n`;
      for (const chunk of sec.chunks) {
        md += chunk.trim() + "\n\n";
      }
    }

    groups.push({ topic, sources: sections.length, content: md });
  }

  return groups;
}
