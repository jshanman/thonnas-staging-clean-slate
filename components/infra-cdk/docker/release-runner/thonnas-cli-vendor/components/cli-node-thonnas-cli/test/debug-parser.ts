import * as fs from 'fs-extra';
import * as path from 'path';

async function debug() {
  const guidePath = path.join(__dirname, '../../api-nest/docs/module-wiring-guide.md');
  const content = await fs.readFile(guidePath, 'utf8');
  
  console.log('=== Testing Section Extraction ===');
  console.log(`File size: ${content.length} chars\n`);
  
  // Find index of "## Wiring Examples"
  const wiringIndex = content.indexOf('## Wiring Examples');
  const unwiringIndex = content.indexOf('## Unwiring Examples');
  
  console.log(`"## Wiring Examples" found at index: ${wiringIndex}`);
  console.log(`"## Unwiring Examples" found at index: ${unwiringIndex}`);
  console.log(`Expected section size: ${unwiringIndex - wiringIndex} chars\n`);
  
  // Test finding "## Wiring Examples" section
  const sectionHeader = '## Wiring Examples';
  const escapedHeader = sectionHeader.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  
  // Try different regex patterns
  console.log('Testing regex pattern 1: `${escapedHeader}\\s*\\n([\\s\\S]*?)(?=\\n##|$)`');
  const regex1 = new RegExp(`${escapedHeader}\\s*\\n([\\s\\S]*?)(?=\\n##|$)`, 'i');
  const match1 = content.match(regex1);
  console.log(`  Match: ${match1 ? 'YES' : 'NO'}`);
  if (match1) {
    console.log(`  Captured: ${match1[1].length} chars\n`);
  }
  
  console.log('Testing regex pattern 2: `${escapedHeader}\\n([\\s\\S]*?)(?=\\n## )`');
  const regex2 = new RegExp(`${escapedHeader}\\n([\\s\\S]*?)(?=\\n## )`, 'i');
  const match2 = content.match(regex2);
  console.log(`  Match: ${match2 ? 'YES' : 'NO'}`);
  if (match2) {
    console.log(`  Captured: ${match2[1].length} chars\n`);
  }
  
  console.log('Testing regex pattern 3: `${escapedHeader}([\\s\\S]*?)## Unwiring`');
  const regex3 = new RegExp(`${escapedHeader}([\\s\\S]*?)## Unwiring`, 'i');
  const match3 = content.match(regex3);
  console.log(`  Match: ${match3 ? 'YES' : 'NO'}`);
  if (match3) {
    console.log(`  Captured: ${match3[1].length} chars\n`);
  }
  
  console.log('Testing regex pattern 4: `${escapedHeader}([\\s\\S]*?)(?=## [A-Z]|$)`');
  const regex4 = new RegExp(`${escapedHeader}([\\s\\S]*?)(?=## [A-Z]|$)`, 'i');
  const match4 = content.match(regex4);
  console.log(`  Match: ${match4 ? 'YES' : 'NO'}`);
  if (match4) {
    console.log(`  Captured: ${match4[1].length} chars`);
  }
  
  console.log('\nTesting regex pattern 5: `${escapedHeader}([\\s\\S]*?)(?=\\n## (?!#)[A-Z]|$)`');
  const regex5 = new RegExp(`${escapedHeader}([\\s\\S]*?)(?=\\n## (?!#)[A-Z]|$)`, 'i');
  const match5 = content.match(regex5);
  console.log(`  Match: ${match5 ? 'YES' : 'NO'}`);
  if (match5) {
    console.log(`  Captured: ${match5[1].length} chars`);
    console.log('First 200 chars:', match5[1].substring(0, 200));
    
    // Test extracting code block from this match
    const inputHeader = '#### Input';
    const escapedInputHeader = inputHeader.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    
    console.log('\nLooking for "#### Input" in section...');
    console.log('Section contains "#### Input":', match5[1].includes('#### Input'));
    console.log('Section contains "```typescript":', match5[1].includes('```typescript'));
    
    // Show the area around "#### Input"
    const inputIndex = match5[1].indexOf('#### Input');
    if (inputIndex !== -1) {
      console.log('Found "#### Input" at index:', inputIndex);
      console.log('Context around it:', match5[1].substring(inputIndex, inputIndex + 300));
    }
    
    const codeRegex = new RegExp(`${escapedInputHeader}[\\s\\S]*?\`\`\`[\\w]*\\n([\\s\\S]*?)\\n\`\`\``, 'i');
    const codeMatch = match5[1].match(codeRegex);
    
    if (codeMatch) {
      console.log('\n✅ Found Input code block!');
      console.log('Code length:', codeMatch[1].trim().length);
      console.log('First line:', codeMatch[1].trim().split('\n')[0]);
    } else {
      console.log('\n❌ Could not find Input code block with regex');
      
      // Try simpler regex
      const simpleRegex = /```typescript\n([\s\S]*?)\n```/i;
      const simpleMatch = match5[1].match(simpleRegex);
      if (simpleMatch) {
        console.log('But found with simple regex!');
        console.log('First 100 chars:', simpleMatch[1].substring(0, 100));
      }
    }
  }
}

debug().catch(console.error);


