import { describe, expect, it } from '@jest/globals';
import { redactValues } from '../redact';

describe('redactValues', () => {
  it('replaces every occurrence', () => {
    expect(redactValues('a s3cret b s3cret', ['s3cret'])).toBe('a *** b ***');
  });
  it('redacts the longer value first so no tail remains', () => {
    expect(redactValues('token abcdef', ['abc', 'abcdef'])).toBe('token ***');
  });
  it('redacts base64 and url-encoded forms', () => {
    const v = 'p@ss word';
    const b64 = Buffer.from(v).toString('base64');
    expect(redactValues(`x ${b64} y ${encodeURIComponent(v)}`, [v])).toBe('x *** y ***');
  });
  it('redacts hex, base64url and JSON-escaped forms and single lines of a multi-line secret', () => {
    const pem = '-----BEGIN KEY-----\nabcdefghijklmnop\n-----END KEY-----';
    expect(redactValues('line: abcdefghijklmnop', [pem])).toBe('line: ***');
    const v = 'a/b+c==?d';
    const b64url = Buffer.from(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(redactValues(`${b64url} ${Buffer.from(v).toString('hex')}`, [v])).toBe('*** ***');
    expect(redactValues('say \\"hi\\"', ['say "hi"'])).toBe('***');
  });
  it('ignores empty values and leaves clean text alone', () => {
    expect(redactValues('nothing here', ['', 'zzz'])).toBe('nothing here');
  });
});

