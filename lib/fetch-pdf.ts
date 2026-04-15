export async function fetchPdf(url: string): Promise<Buffer> {
  const resp = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (TOMD PDF Converter)" },
  });

  if (!resp.ok) {
    throw new Error(`Failed to fetch ${url}: ${resp.status} ${resp.statusText}`);
  }

  const arrayBuffer = await resp.arrayBuffer();
  return Buffer.from(arrayBuffer);
}
