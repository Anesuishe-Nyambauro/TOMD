"use client";

import { useState, useRef, useCallback } from "react";

type Step = "input" | "parsing" | "review" | "mode" | "topics" | "processing" | "done";

interface ParsedDoc {
  title: string;
  source: string;
  content: string;
  published: string;
  updated: string;
}

export default function Home() {
  const [step, setStep] = useState<Step>("input");
  const [urls, setUrls] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [pastedTexts, setPastedTexts] = useState<Array<{ title: string; text: string }>>([]);
  const [parsedDocs, setParsedDocs] = useState<ParsedDoc[]>([]);
  const [detectedTopics, setDetectedTopics] = useState<string[]>([]);
  const [selectedTopics, setSelectedTopics] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [markdownOutput, setMarkdownOutput] = useState("");
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const hasInput = urls.trim().length > 0 || files.length > 0 || pastedTexts.some((p) => p.text.trim());

  const urlList = useCallback(() => {
    return urls
      .split("\n")
      .map((u) => u.trim())
      .filter(Boolean);
  }, [urls]);

  const parseFiles = async (): Promise<ParsedDoc[]> => {
    if (files.length === 0) return [];
    const { extractText } = await import("@/lib/client-parsers");
    const docs: ParsedDoc[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      setStatus(`Parsing file ${i + 1}/${files.length}: ${file.name}`);
      try {
        const text = await extractText(file);
        const title = file.name.replace(/\.[^.]+$/, "").replace(/[-_]/g, " ");
        docs.push({ title, source: file.name, content: text, published: "", updated: "" });
      } catch (e) {
        console.error(`Failed to parse ${file.name}:`, e);
      }
    }
    return docs;
  };

  const updateDoc = (index: number, field: keyof ParsedDoc, value: string) => {
    setParsedDocs((prev) =>
      prev.map((doc, i) => (i === index ? { ...doc, [field]: value } : doc))
    );
  };

  const handleConvert = async () => {
    setError("");
    setStep("parsing");
    setStatus("Reading files...");
    try {
      const docs = await parseFiles();
      const urlEntries: ParsedDoc[] = urlList().map((url) => {
        const name = decodeURIComponent(url.split("/").pop() || url)
          .replace(/\.[^.]+$/, "")
          .replace(/[-_]/g, " ");
        return { title: name || url, source: url, content: "", published: "", updated: "" };
      });
      const pastedEntries: ParsedDoc[] = pastedTexts
        .filter((p) => p.text.trim())
        .map((p) => ({
          title: p.title || "Pasted text",
          source: "pasted",
          content: p.text,
          published: "",
          updated: "",
        }));
      setParsedDocs([...docs, ...urlEntries, ...pastedEntries]);
      setStep("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to read PDFs");
      setStep("input");
    }
  };

  const handleModeSelect = async (selected: "separate" | "topic") => {
    if (selected === "separate") {
      await doConvert(selected, []);
    } else {
      setStep("processing");
      setStatus("Scanning documents for topics...");
      try {
        const fileDocs = parsedDocs.filter((d) => d.content);
        const urlDocs = parsedDocs.filter((d) => !d.content);
        const resp = await fetch("/api/detect-topics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            documents: fileDocs,
            urls: urlDocs.map((d) => d.source),
            urlMeta: urlDocs.map((d) => ({ source: d.source, title: d.title, published: d.published, updated: d.updated })),
          }),
        });
        if (!resp.ok) {
          const data = await resp.json().catch(() => ({}));
          throw new Error(data.error || "Failed to detect topics");
        }
        const data = await resp.json();
        if (data.topics.length === 0) {
          setError("No topics detected. Try separate mode instead.");
          setStep("mode");
          return;
        }
        setDetectedTopics(data.topics);
        setSelectedTopics(new Set(data.topics));
        setStep("topics");
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong");
        setStep("mode");
      }
    }
  };

  const doConvert = async (m: string, topics: string[]) => {
    setStep("processing");
    setStatus("Generating Markdown files...");
    try {
      const fileDocs = parsedDocs.filter((d) => d.content);
      const urlDocs = parsedDocs.filter((d) => !d.content);
      const resp = await fetch("/api/convert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          documents: fileDocs,
          urls: urlDocs.map((d) => d.source),
          urlMeta: urlDocs.map((d) => ({ source: d.source, title: d.title, published: d.published, updated: d.updated })),
          mode: m,
          topics,
        }),
      });
      if (!resp.ok) {
        const data = await resp.json().catch(() => ({}));
        throw new Error(data.error || "Conversion failed");
      }
      const blob = await resp.blob();

      // Extract markdown from ZIP for copy functionality
      const JSZip = (await import("jszip")).default;
      const zip = await JSZip.loadAsync(blob);
      const mdParts: string[] = [];
      for (const [filename, file] of Object.entries(zip.files)) {
        if (!file.dir) {
          const content = await file.async("string");
          if (Object.keys(zip.files).length > 1) {
            mdParts.push(`<!-- ${filename} -->\n${content}`);
          } else {
            mdParts.push(content);
          }
        }
      }
      setMarkdownOutput(mdParts.join("\n\n---\n\n"));

      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setStep("input");
    }
  };

  const toggleTopic = (topic: string) => {
    setSelectedTopics((prev) => {
      const next = new Set(prev);
      if (next.has(topic)) next.delete(topic);
      else next.add(topic);
      return next;
    });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const dropped = Array.from(e.dataTransfer.files);
    setFiles((prev) => [...prev, ...dropped]);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      setFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
    }
  };

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const reset = () => {
    setStep("input");
    setUrls("");
    setFiles([]);
    setPastedTexts([]);
    setParsedDocs([]);
    setDetectedTopics([]);
    setSelectedTopics(new Set());
    setStatus("");
    setError("");
    setMarkdownOutput("");
    setCopied(false);
  };

  return (
    <main className="max-w-2xl mx-auto px-6 py-16">
      <div className="mb-12">
        <h1 className="text-3xl font-bold tracking-tight text-zinc-900">TOMD</h1>
        <p className="text-zinc-500 mt-2">
          Convert anything to LLM-ready Markdown. PDFs, web pages, Word, PowerPoint, CSV.
        </p>
      </div>

      {error && (
        <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
          {error}
          <button onClick={() => setError("")} className="ml-3 underline">
            dismiss
          </button>
        </div>
      )}

      {/* STEP: Input */}
      {step === "input" && (
        <div className="space-y-6">
          <div>
            <label className="block text-sm font-medium text-zinc-700 mb-2">
              URLs <span className="text-zinc-400">(one per line — web pages or direct file links)</span>
            </label>
            <textarea
              value={urls}
              onChange={(e) => setUrls(e.target.value)}
              placeholder={
                "https://example.com/blog-post\nhttps://another.com/report.pdf"
              }
              rows={4}
              className="w-full bg-zinc-50 border border-zinc-200 rounded-lg px-4 py-3 text-sm font-mono text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-400 resize-none"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-zinc-700 mb-2">
              Upload files
            </label>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors ${
                dragActive
                  ? "border-zinc-400 bg-zinc-50"
                  : "border-zinc-200 hover:border-zinc-300"
              }`}
            >
              <p className="text-zinc-500 text-sm">
                Drop files here or{" "}
                <span className="text-zinc-700 underline">browse</span>
              </p>
              <p className="text-zinc-400 text-xs mt-1">
                PDF, DOCX, PPTX, CSV, TXT, HTML
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.docx,.doc,.pptx,.ppt,.csv,.tsv,.txt,.html,.htm"
                multiple
                onChange={handleFileSelect}
                className="hidden"
              />
            </div>

            {files.length > 0 && (
              <div className="mt-3 space-y-2">
                {files.map((f, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between bg-zinc-50 border border-zinc-200 rounded px-3 py-2 text-sm"
                  >
                    <span className="text-zinc-700 truncate">{f.name}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        removeFile(i);
                      }}
                      className="text-zinc-400 hover:text-zinc-600 ml-3"
                    >
                      x
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Paste text */}
          <div>
            <label className="block text-sm font-medium text-zinc-700 mb-2">
              Paste text
            </label>
            {pastedTexts.map((p, i) => (
              <div key={i} className="mb-3 bg-zinc-50 border border-zinc-200 rounded-lg p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={p.title}
                    onChange={(e) => {
                      const next = [...pastedTexts];
                      next[i] = { ...next[i], title: e.target.value };
                      setPastedTexts(next);
                    }}
                    placeholder="Title (optional)"
                    className="flex-1 bg-white border border-zinc-200 rounded px-3 py-1.5 text-sm text-zinc-900 focus:outline-none focus:border-zinc-400"
                  />
                  <button
                    onClick={() => setPastedTexts((prev) => prev.filter((_, j) => j !== i))}
                    className="text-zinc-400 hover:text-zinc-600 text-sm px-2"
                  >
                    x
                  </button>
                </div>
                <textarea
                  value={p.text}
                  onChange={(e) => {
                    const next = [...pastedTexts];
                    next[i] = { ...next[i], text: e.target.value };
                    setPastedTexts(next);
                  }}
                  placeholder="Paste your content here..."
                  rows={4}
                  className="w-full bg-white border border-zinc-200 rounded px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-400 resize-y"
                />
              </div>
            ))}
            <button
              onClick={() => setPastedTexts((prev) => [...prev, { title: "", text: "" }])}
              className="text-sm text-zinc-500 hover:text-zinc-700 border border-dashed border-zinc-200 hover:border-zinc-300 rounded-lg w-full py-2 transition-colors"
            >
              + Add text
            </button>
          </div>

          <button
            onClick={handleConvert}
            disabled={!hasInput}
            className="w-full py-3 bg-zinc-900 text-white font-medium rounded-lg hover:bg-zinc-800 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
          >
            Convert
          </button>
        </div>
      )}

      {/* STEP: Parsing PDFs client-side */}
      {step === "parsing" && (
        <div className="text-center py-16">
          <div className="inline-block w-8 h-8 border-2 border-zinc-200 border-t-zinc-900 rounded-full animate-spin mb-4" />
          <p className="text-zinc-500">{status}</p>
        </div>
      )}

      {/* STEP: Review documents */}
      {step === "review" && (
        <div className="space-y-6">
          <div>
            <p className="text-zinc-700 font-medium">Review documents</p>
            <p className="text-sm text-zinc-500 mt-1">
              Edit titles and add dates for each document. Dates are optional.
            </p>
          </div>
          <div className="space-y-4">
            {parsedDocs.map((doc, i) => (
              <div
                key={i}
                className="bg-zinc-50 border border-zinc-200 rounded-lg p-4 space-y-3"
              >
                <input
                  type="text"
                  value={doc.title}
                  onChange={(e) => updateDoc(i, "title", e.target.value)}
                  className="w-full bg-white border border-zinc-200 rounded px-3 py-2 text-sm text-zinc-900 focus:outline-none focus:border-zinc-400"
                  placeholder="Document title"
                />
                <div className="flex gap-3">
                  <div className="flex-1">
                    <label className="block text-xs text-zinc-500 mb-1">Published</label>
                    <input
                      type="date"
                      value={doc.published}
                      onChange={(e) => updateDoc(i, "published", e.target.value)}
                      className="w-full bg-white border border-zinc-200 rounded px-3 py-1.5 text-sm text-zinc-900 focus:outline-none focus:border-zinc-400"
                    />
                  </div>
                  <div className="flex-1">
                    <label className="block text-xs text-zinc-500 mb-1">Updated</label>
                    <input
                      type="date"
                      value={doc.updated}
                      onChange={(e) => updateDoc(i, "updated", e.target.value)}
                      className="w-full bg-white border border-zinc-200 rounded px-3 py-1.5 text-sm text-zinc-900 focus:outline-none focus:border-zinc-400"
                    />
                  </div>
                </div>
                <p className="text-xs text-zinc-400 truncate">{doc.source}</p>
              </div>
            ))}
          </div>
          <button
            onClick={() => setStep("mode")}
            className="w-full py-3 bg-zinc-900 text-white font-medium rounded-lg hover:bg-zinc-800 transition-colors"
          >
            Continue
          </button>
        </div>
      )}

      {/* STEP: Mode selection */}
      {step === "mode" && (
        <div className="space-y-4">
          <p className="text-zinc-700 font-medium">
            How should the output be organized?
          </p>
          <button
            onClick={() => handleModeSelect("separate")}
            className="w-full text-left p-4 bg-zinc-50 border border-zinc-200 rounded-lg hover:border-zinc-400 transition-colors"
          >
            <span className="font-medium text-zinc-900">Separate files</span>
            <p className="text-sm text-zinc-500 mt-1">
              One .md per PDF — straightforward, no grouping
            </p>
          </button>
          <button
            onClick={() => handleModeSelect("topic")}
            className="w-full text-left p-4 bg-zinc-50 border border-zinc-200 rounded-lg hover:border-zinc-400 transition-colors"
          >
            <span className="font-medium text-zinc-900">Group by topic</span>
            <p className="text-sm text-zinc-500 mt-1">
              Scans all docs and groups content by mentioned platforms/tools
              (e.g. intercom.md, zendesk.md)
            </p>
          </button>
          <button
            onClick={() => setStep("input")}
            className="text-sm text-zinc-400 hover:text-zinc-600 mt-2"
          >
            Back
          </button>
        </div>
      )}

      {/* STEP: Topic selection */}
      {step === "topics" && (
        <div className="space-y-6">
          <div>
            <p className="text-zinc-700 font-medium">Detected topics</p>
            <p className="text-sm text-zinc-500 mt-1">
              Toggle which topics to include. Each selected topic becomes its own
              .md file.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {detectedTopics.map((topic) => (
              <button
                key={topic}
                onClick={() => toggleTopic(topic)}
                className={`px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
                  selectedTopics.has(topic)
                    ? "bg-zinc-900 text-white"
                    : "bg-zinc-100 text-zinc-500 hover:text-zinc-700"
                }`}
              >
                {topic}
              </button>
            ))}
          </div>
          <div className="flex gap-3">
            <button
              onClick={() => doConvert("topic", Array.from(selectedTopics))}
              disabled={selectedTopics.size === 0}
              className="flex-1 py-3 bg-zinc-900 text-white font-medium rounded-lg hover:bg-zinc-800 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            >
              Download ({selectedTopics.size} topic
              {selectedTopics.size !== 1 ? "s" : ""})
            </button>
            <button
              onClick={() => setStep("mode")}
              className="px-4 py-3 bg-zinc-100 text-zinc-700 rounded-lg hover:bg-zinc-200 transition-colors"
            >
              Back
            </button>
          </div>
        </div>
      )}

      {/* STEP: Processing */}
      {step === "processing" && (
        <div className="text-center py-16">
          <div className="inline-block w-8 h-8 border-2 border-zinc-200 border-t-zinc-900 rounded-full animate-spin mb-4" />
          <p className="text-zinc-500">{status}</p>
        </div>
      )}

      {/* STEP: Done */}
      {step === "done" && (
        <div className="text-center py-16">
          <p className="text-2xl mb-2 text-zinc-900">Done</p>
          <p className="text-zinc-500 mb-6">
            Your markdown is ready.
          </p>
          {markdownOutput && (
            <div className="mb-6">
              <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-4 text-left max-h-64 overflow-y-auto">
                <pre className="text-xs text-zinc-700 font-mono whitespace-pre-wrap break-words">{markdownOutput}</pre>
              </div>
              <button
                onClick={async () => {
                  await navigator.clipboard.writeText(markdownOutput);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
                className="mt-3 px-6 py-3 bg-zinc-900 text-white font-medium rounded-lg hover:bg-zinc-800 transition-colors"
              >
                {copied ? "Copied!" : "Copy Markdown"}
              </button>
            </div>
          )}
          <div className="flex gap-3 justify-center">
            <button
              onClick={() => {
                if (!markdownOutput) return;
                const blob = new Blob([markdownOutput], { type: "text/markdown" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "tomd-output.md";
                a.click();
                URL.revokeObjectURL(url);
              }}
              className="px-6 py-3 bg-zinc-100 text-zinc-700 font-medium rounded-lg hover:bg-zinc-200 transition-colors"
            >
              Download .md
            </button>
            <button
              onClick={reset}
              className="px-6 py-3 bg-zinc-100 text-zinc-700 font-medium rounded-lg hover:bg-zinc-200 transition-colors"
            >
              Convert more
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
