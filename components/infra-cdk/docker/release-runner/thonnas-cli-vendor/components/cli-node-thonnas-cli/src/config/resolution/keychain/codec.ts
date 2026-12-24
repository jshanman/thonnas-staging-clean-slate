import { KeychainError } from './types';

// @intent Uniform value encoding and namespacing so adapters never see characters that need quoting (FEAT-018 phase 3)

const PREFIX = 'v1:';
// Every secret value is stored as v1:<base64 of UTF-8>; adapters only handle [A-Za-z0-9+/=:]
export function encodeValue(value: string): string {
  return PREFIX + Buffer.from(value, 'utf8').toString('base64');
}

export function decodeValue(encoded: string): string {
  if (!encoded.startsWith(PREFIX)) {
    throw new KeychainError('failed', 'Keychain entry is not in the expected thonnas format (v1:).');
  }
  return Buffer.from(encoded.slice(PREFIX.length), 'base64').toString('utf8');
}

// Characters that would need quoting or break the tools' argument and target syntax
// eslint-disable-next-line no-control-regex
const UNSAFE = /["\\|\u0000-\u001f\u007f]/;

// @intent Show a name in an error without letting control characters through
function printable(text: string): string {
  return [...text].map((ch) => (ch < ' ' || ch === '\u007f' ? '?' : ch)).join('');
}

function assertSafe(label: string, text: string): string {
  if (!text || UNSAFE.test(text)) {
    throw new KeychainError(
      'failed',
      `${label} "${printable(text)}" contains a character the keychain adapters do not accept (double quote, backslash, pipe or control character). Rename it.`,
    );
  }
  return text;
}

// @intent Service = thonnas/<project>/<env>; keeps projects and environments apart (AC-6.2)
export function serviceName(project: string, env: string): string {
  return `thonnas/${assertSafe('Project name', project)}/${assertSafe('Environment', env)}`;
}

// @intent Account = <componentInstanceKey>:<SECRET_NAME>; instance key (not component key) so two instances never collide
export function accountName(instanceKey: string, secretName: string): string {
  return `${assertSafe('Component', instanceKey)}:${assertSafe('Secret name', secretName)}`;
}

