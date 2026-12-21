import * as fs from 'fs-extra';
import * as path from 'path';

async function debug() {
  const guidePath = path.join(__dirname, '../../api-nest/docs/module-wiring-guide.md');
  const content = await fs.readFile(guidePath, 'utf8');
  
  console.log('=== Testing Framework Extraction ===\n');
  
  // Test framework regex options
  const frameworkRegex1 = /\*\*Framework\*\*:\s*(.+?)(?:\n|$)/i;
  const frameworkRegex2 = /\*\*Framework\*\*:\s*(.+)/i;
  const frameworkRegex3 = /Framework\*\*:\s*(.+)/i;
  const frameworkRegex4 = /\*{2}Framework\*{2}:\s*(.+)/i;
  
  const match1 = content.match(frameworkRegex1);
  const match2 = content.match(frameworkRegex2);
  const match3 = content.match(frameworkRegex3);
  const match4 = content.match(frameworkRegex4);
  
  console.log('Regex 1: /\\*\\*Framework\\*\\*:\\s*(.+?)(?:\\n|$)/i - Match:', match1 ? `YES: "${match1[1]}"` : 'NO');
  console.log('Regex 2: /\\*\\*Framework\\*\\*:\\s*(.+)/i - Match:', match2 ? `YES: "${match2[1]}"` : 'NO');
  console.log('Regex 3: /Framework\\*\\*:\\s*(.+)/i - Match:', match3 ? `YES: "${match3[1]}"` : 'NO');
  console.log('Regex 4: /\\*{2}Framework\\*{2}:\\s*(.+)/i - Match:', match4 ? `YES: "${match4[1]}"` : 'NO');
  
  // Show the line
  const lines = content.split('\n');
  const frameworkLine = lines.find(l => l.includes('**Framework**'));
  console.log('\nActual line:', frameworkLine);
  
  // Character-by-character inspection
  if (frameworkLine) {
    console.log('\nCharacter inspection:');
    const frameworkPart = frameworkLine.substring(frameworkLine.indexOf('**Framework**'));
    for (let i = 0; i < Math.min(20, frameworkPart.length); i++) {
      console.log(`  [${i}]: ${frameworkPart[i]} (charCode: ${frameworkPart.charCodeAt(i)})`);
    }
  }
}

debug().catch(console.error);


