/**
 * Turn raw terminal bytes (raw mode) into the typed text: stops at Enter, Backspace removes
 * one whole character, and UTF-8 letters such as ä/ö/å are decoded correctly.
 */
export function typedText(bytes: Uint8Array): string {
  const chars: string[] = [];
  let pending: number[] = [];
  const decoder = new TextDecoder("utf-8", { fatal: false });
  const flush = () => {
    if (pending.length) chars.push(...decoder.decode(new Uint8Array(pending)));
    pending = [];
  };
  for (const b of bytes) {
    if (b === 13 || b === 10) break;
    if (b === 127 || b === 8) {
      flush();
      chars.pop();
      continue;
    }
    pending.push(b);
  }
  flush();
  return chars.join("");
}
