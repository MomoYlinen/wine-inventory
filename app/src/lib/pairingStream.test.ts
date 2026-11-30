import { describe, expect, it } from 'vitest';
import { createSseParser } from './pairingStream';

const enc = (s: string) => new TextEncoder().encode(s);

describe('createSseParser', () => {
  it('reads two events from one chunk', () => {
    const p = createSseParser();
    expect(p.push(enc('event: text\ndata: {"delta":"a"}\n\nevent: done\ndata: {"conversation_id":"c"}\n\n'))).toEqual([
      { event: 'text', data: '{"delta":"a"}' }, { event: 'done', data: '{"conversation_id":"c"}' },
    ]);
  });
  it('reads one event delivered over three chunks', () => {
    const p = createSseParser();
    expect(p.push(enc('event: te'))).toEqual([]);
    expect(p.push(enc('xt\ndata: {"delta"'))).toEqual([]);
    expect(p.push(enc(':"a"}\n\n'))).toEqual([{ event: 'text', data: '{"delta":"a"}' }]);
  });
  it('decodes a multi-byte character split between two chunks', () => {
    const bytes = enc('event: text\ndata: ä\n\n');
    const cut = bytes.indexOf(0xc3) + 1; // between the two bytes of "ä"
    const p = createSseParser();
    expect(p.push(bytes.slice(0, cut))).toEqual([]);
    expect(p.push(bytes.slice(cut))).toEqual([{ event: 'text', data: 'ä' }]);
  });
  it('ignores comment lines and unknown fields', () => {
    const p = createSseParser();
    expect(p.push(enc(': keep-alive\n\n'))).toEqual([]);
    expect(p.push(enc(': hi\nid: 7\nretry: 5\nevent: text\ndata: x\n\n'))).toEqual([{ event: 'text', data: 'x' }]);
  });
  it('keeps a colon inside the data whole', () => {
    const p = createSseParser();
    expect(p.push(enc('event: text\ndata: {"delta":"a: b"}\n\n'))).toEqual([{ event: 'text', data: '{"delta":"a: b"}' }]);
  });
  it('accepts CRLF line endings, even when the pair is split between chunks', () => {
    const p = createSseParser();
    expect(p.push(enc('event: text\r\ndata: x\r'))).toEqual([]);
    expect(p.push(enc('\n\r\n'))).toEqual([{ event: 'text', data: 'x' }]);
  });
});
