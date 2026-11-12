/** One Server-Sent Events frame with the wire format stripped. */
export interface SseFrame {
  /** Value of the `event:` field, or `message` when the frame omits it. */
  event: string;
  /** Every `data:` line of the frame, joined with newlines. */
  data: string;
}

export interface SseParseResult {
  frames: SseFrame[];
  /**
   * Text after the last blank line: an incomplete frame (possibly empty) that
   * the caller must feed back as `buffer` with the next chunk.
   */
  rest: string;
}

const DEFAULT_EVENT = 'message';
const COMMENT_PREFIX = ':';

/**
 * Parses SSE frames out of one chunk of a byte stream.
 *
 * Deliberately pure: `fetch` hands us arbitrary chunk boundaries, so the caller
 * threads `rest` from one read to the next instead of this function holding
 * state. Frames are blank-line delimited, `:` lines are comments (Stalwart's
 * `ping` keep-alive), and a field without a colon has an empty value — exactly
 * what the SSE grammar requires.
 */
export function parseSseChunk(buffer: string, chunk: string): SseParseResult {
  const blocks = `${buffer}${chunk}`.replace(/\r\n/g, '\n').split('\n\n');
  const rest = blocks.pop() ?? '';
  const frames: SseFrame[] = [];

  for (const block of blocks) {
    const frame = parseBlock(block);
    if (frame) frames.push(frame);
  }

  return { frames, rest };
}

/** Returns `null` for a block that carries no frame (comments, stray blank lines). */
function parseBlock(block: string): SseFrame | null {
  let event: string | undefined;
  const data: string[] = [];

  for (const rawLine of block.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line.length === 0 || line.startsWith(COMMENT_PREFIX)) continue;

    const separator = line.indexOf(':');
    const field = separator === -1 ? line : line.slice(0, separator);
    const rawValue = separator === -1 ? '' : line.slice(separator + 1);
    const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue;

    if (field === 'event') {
      event = value;
    } else if (field === 'data') {
      data.push(value);
    }
  }

  if (event === undefined && data.length === 0) return null;
  return { event: event ?? DEFAULT_EVENT, data: data.join('\n') };
}
