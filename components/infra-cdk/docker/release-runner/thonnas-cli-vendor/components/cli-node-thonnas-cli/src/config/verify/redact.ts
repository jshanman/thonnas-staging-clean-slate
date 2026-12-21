// @intent Remove secret values (and their base64 / URL-encoded forms) from text before it is shown or logged

const MIN_REDACT_LENGTH = 1;

// @intent Every textual form of a value that could leak through a script's output
function forms(value: string): string[] {
  const out = new Set<string>([value]);
  const b64 = Buffer.from(value, 'utf8').toString('base64');
  out.add(b64);
  out.add(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  out.add(Buffer.from(value, 'utf8').toString('hex'));
  const jsonEscaped = JSON.stringify(value).slice(1, -1);
  if (jsonEscaped !== value) out.add(jsonEscaped);
  // multi-line secrets (PEM, JSON keys): a script may print a single line of one
  for (const line of value.split(/\r?\n/)) {
    if (line.trim().length >= 8) out.add(line.trim());
  }
  const encoded = encodeURIComponent(value);
  if (encoded !== value) out.add(encoded);
  return [...out].filter((f) => f.length >= MIN_REDACT_LENGTH);
}

// @intent Replace each secret value with *** (longest first so a shorter prefix cannot leave a visible tail)
export function redactValues(text: string, values: readonly string[]): string {
  const all = values.filter((v) => typeof v === 'string' && v.length > 0).flatMap(forms);
  const unique = [...new Set(all)].sort((a, b) => b.length - a.length);
  let result = text;
  for (const needle of unique) {
    result = result.split(needle).join('***');
  }
  return result;
}

