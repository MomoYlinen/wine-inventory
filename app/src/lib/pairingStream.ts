export interface SseEvent { event: string; data: string }

/**
 * Reads a `text/event-stream` body chunk by chunk. An event ends at a blank line; it may arrive
 * split over any number of chunks, even in the middle of a multi-byte character.
 */
export function createSseParser(): { push(chunk: Uint8Array): SseEvent[] } {
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let carry = '';

  function parseBlock(block: string): SseEvent | null {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line === '' || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
      // other fields (id, retry, unknown) carry nothing we use
    }
    return data.length === 0 ? null : { event, data: data.join('\n') };
  }

  return {
    push(chunk) {
      let text = carry + decoder.decode(chunk, { stream: true });
      // A "\r" at the very end may be the first half of "\r\n": keep it for the next chunk.
      carry = text.endsWith('\r') ? '\r' : '';
      if (carry) text = text.slice(0, -1);
      buffer += text.replace(/\r\n?/g, '\n');
      const out: SseEvent[] = [];
      for (let end = buffer.indexOf('\n\n'); end !== -1; end = buffer.indexOf('\n\n')) {
        const parsed = parseBlock(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
        if (parsed) out.push(parsed);
      }
      return out;
    },
  };
}
