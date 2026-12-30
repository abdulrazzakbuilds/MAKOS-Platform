/**
 * MAKOS Venus (knowledge plane) — text chunking + lexical analysis.
 * Chunks are ~700 chars on paragraph boundaries with ~100 char overlap.
 * The workspace pipeline (ingestion.ts) uses the RecursiveCharacter-style
 * splitter below (config-driven chunkSize/chunkOverlap + metadata headers).
 */

export const CHUNK_SIZE = 700;
export const CHUNK_OVERLAP = 100;

/** Lowercase + split on non-alphanumeric runs. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0);
}

export interface ChunkData {
  text: string;
  tokens: number;
  tf: Record<string, number>;
}

/** Term frequency map for a chunk. */
export function termFrequencies(text: string): Record<string, number> {
  const tf: Record<string, number> = {};
  for (const token of tokenize(text)) tf[token] = (tf[token] ?? 0) + 1;
  return tf;
}

function tailOverlap(text: string, size: number): string {
  if (text.length <= size) return text;
  const tail = text.slice(-size);
  const spaceIdx = tail.indexOf(' ');
  return spaceIdx > 0 ? tail.slice(spaceIdx + 1) : tail;
}

/**
 * Split text into chunks near `size` chars, breaking on paragraph (or line)
 * boundaries, carrying ~`overlap` chars of trailing context forward.
 */
export function chunkText(
  text: string,
  size: number = CHUNK_SIZE,
  overlap: number = CHUNK_OVERLAP
): ChunkData[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  // Fallback for single long paragraphs: split on sentences.
  const units: string[] = [];
  for (const p of paragraphs) {
    if (p.length <= size) {
      units.push(p);
    } else {
      const sentences = p.split(/(?<=[.!?])\s+/);
      let current = '';
      for (const s of sentences) {
        if (current && (current + ' ' + s).length > size) {
          units.push(current);
          current = s;
        } else {
          current = current ? `${current} ${s}` : s;
        }
      }
      if (current) units.push(current);
    }
  }

  const chunks: string[] = [];
  let current = '';
  for (const unit of units) {
    if (current && (current + '\n\n' + unit).length > size) {
      chunks.push(current);
      const overlapText = tailOverlap(current, overlap);
      current = overlapText ? `${overlapText} ${unit}` : unit;
    } else {
      current = current ? `${current}\n\n${unit}` : unit;
    }
  }
  if (current) chunks.push(current);

  return chunks.map((text) => ({
    text,
    tokens: tokenize(text).length,
    tf: termFrequencies(text),
  }));
}

// ═════════════════════════════════════════════════════════════════════════════
// Workspace document chunker (the knowledge-plane TextSplitter port).
// Recursive character splitting with overlap + injected <document_metadata>
// headers, plus the semantic strategy (topical paragraph clustering).
// ═════════════════════════════════════════════════════════════════════════════

/** Workspace chunker configuration (from the workspace RAG settings). */
export interface ChunkerConfig {
  chunkSize: number;
  chunkOverlap: number;
}

/** One split chunk as persisted into DocumentChunk. */
export interface SplitChunk {
  ordinal: number;
  /** Header metadata + body — the stored DocumentChunk.content. */
  content: string;
  /** chars/4 estimate, matching the token accounting used across MAKOS. */
  tokenCountEstimate: number;
}

/**
 * Clamp a configured chunk size into a sane operating range. Falls back to
 * `fallback` when the configured value is missing or non-positive.
 */
export function determineMaxChunkSize(
  configured: number | null | undefined,
  fallback: number
): number {
  const raw =
    typeof configured === 'number' && Number.isFinite(configured) && configured > 0
      ? Math.round(configured)
      : fallback;
  return Math.max(100, Math.min(4000, raw));
}

/**
 * Build the `<document_metadata>` header injected at the head of every chunk
 * (the knowledge-plane metadata-header convention). The trailing blank line
 * matches `stripChunkHeader`'s expectations exactly.
 */
export function buildHeaderMeta(args: {
  title: string;
  published?: string;
  chunkSource?: string;
}): string {
  const lines = ['<document_metadata>', `title: ${args.title}`];
  if (args.published) lines.push(`published: ${args.published}`);
  if (args.chunkSource) lines.push(`chunk_source: ${args.chunkSource}`);
  lines.push('</document_metadata>', '');
  return `${lines.join('\n')}\n`;
}

const SPLIT_SEPARATORS: readonly string[] = ['\n\n', '\n', '. ', ' '];

/** Recursive separator-aware splitting (RecursiveCharacterTextSplitter port). */
function splitBySeparators(
  text: string,
  size: number,
  separators: readonly string[]
): string[] {
  if (text.length <= size) return [text];
  if (separators.length === 0) {
    // No separator left — hard slice.
    const out: string[] = [];
    for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
    return out;
  }
  const sep = separators[0];
  const rest = separators.slice(1);
  if (!text.includes(sep)) return splitBySeparators(text, size, rest);
  const parts = text.split(sep);
  const segments: string[] = [];
  let current = '';
  for (const part of parts) {
    const candidate = current === '' ? part : current + sep + part;
    if (candidate.length > size) {
      if (current !== '') segments.push(current);
      current = part;
    } else {
      current = candidate;
    }
  }
  if (current !== '') segments.push(current);
  return segments.flatMap((segment) =>
    segment.length > size ? splitBySeparators(segment, size, rest) : [segment]
  );
}

/**
 * Carry the tail of chunk N into the head of chunk N+1 (word-boundary
 * aligned, no trailing whitespace) so `reconstructTextFromChunks` can dedup
 * the overlap losslessly.
 */
function applyOverlap(segments: string[], overlap: number): string[] {
  if (overlap <= 0 || segments.length === 0) return segments;
  const bodies: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    let body = segments[i];
    if (i > 0) {
      const tail = bodies[i - 1].slice(-overlap);
      const spaceIdx = tail.indexOf(' ');
      const carried = spaceIdx > 0 ? tail.slice(spaceIdx + 1) : tail;
      if (carried.length >= 12) body = `${carried} ${body}`;
    }
    bodies.push(body);
  }
  return bodies;
}

function toSplitChunks(bodies: string[], headerMeta: string): SplitChunk[] {
  return bodies.map((body, ordinal) => {
    const content = headerMeta ? `${headerMeta}${body}` : body;
    return {
      ordinal,
      content,
      tokenCountEstimate: Math.ceil(content.length / 4),
    };
  });
}

/**
 * Recursive character splitter (default strategy): paragraphs → lines →
 * sentences → words → hard slices, then overlap carry + header injection.
 */
export function splitDocument(
  text: string,
  config: ChunkerConfig,
  headerMeta = ''
): SplitChunk[] {
  const size = Math.max(50, Math.round(config.chunkSize));
  const overlap = Math.max(0, Math.min(Math.round(config.chunkOverlap), Math.floor(size / 4)));
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const segments = splitBySeparators(normalized, size, SPLIT_SEPARATORS)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (segments.length === 0) return [];
  return toSplitChunks(applyOverlap(segments, overlap), headerMeta);
}

/**
 * Semantic strategy: cluster adjacent paragraphs while they share topical
 * vocabulary (Jaccard overlap) and fit the chunk budget; long paragraphs
 * fall back to sentence grouping. Overlap + headers as in the default lane.
 */
export function splitDocumentSemantic(
  text: string,
  config: ChunkerConfig,
  headerMeta = ''
): SplitChunk[] {
  const size = Math.max(50, Math.round(config.chunkSize));
  const overlap = Math.max(0, Math.min(Math.round(config.chunkOverlap), Math.floor(size / 4)));
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (paragraphs.length === 0) return [];

  // Sentence-group any oversized paragraph first.
  const units = paragraphs.map((p) =>
    p.length <= size
      ? [p]
      : splitBySeparators(p, size, ['. ', ' ']).map((s) => s.trim()).filter(Boolean)
  );

  const clusters: string[] = [];
  let current = '';
  let currentTokens = new Set<string>();
  for (const unit of units) {
    for (const piece of unit) {
      const tokens = new Set(tokenize(piece));
      let overlapCount = 0;
      for (const t of tokens) if (currentTokens.has(t)) overlapCount++;
      const similarity =
        tokens.size > 0 && currentTokens.size > 0
          ? overlapCount / Math.min(tokens.size, currentTokens.size)
          : 0;
      const fits = current === '' || (current + '\n\n' + piece).length <= size;
      const cohesive = current === '' || similarity >= 0.08;
      if (fits && cohesive) {
        current = current === '' ? piece : `${current}\n\n${piece}`;
        for (const t of tokens) currentTokens.add(t);
      } else {
        if (current !== '') clusters.push(current);
        current = piece;
        currentTokens = tokens;
      }
    }
  }
  if (current !== '') clusters.push(current);

  return toSplitChunks(applyOverlap(clusters, overlap), headerMeta);
}
