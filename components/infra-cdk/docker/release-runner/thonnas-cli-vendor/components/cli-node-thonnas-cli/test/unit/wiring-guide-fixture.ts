/**
 * Minimal valid module-wiring-guide.md bodies for parser / validator tests.
 * @intent Avoid depending on monorepo components shipping docs/module-wiring-guide.md
 */

export interface WiringGuideFixtureOptions {
  language: string;
  framework: string;
  symbol: string;
}

// @intent Match WiringGuideParser section headers and #### Input/Output blocks
export function makeModuleWiringGuideMarkdown(opts: WiringGuideFixtureOptions): string {
  const { language, framework, symbol } = opts;
  return `# Fixture Module Wiring Guide

**Language**: ${language}
**Framework**: ${framework}

## Wiring Examples

### Basic module

#### Input

\`\`\`txt
plain base app
\`\`\`

#### Output

\`\`\`txt
app with ${symbol}
\`\`\`

#### Symbols

- ${symbol}

#### What Changed

Added ${symbol}

## Unwiring Examples

### Basic module

#### Input

\`\`\`txt
app with ${symbol}
\`\`\`

#### Output

\`\`\`txt
plain base app
\`\`\`

#### Symbols

- ${symbol}

#### What Changed

Removed ${symbol}
`;
}

