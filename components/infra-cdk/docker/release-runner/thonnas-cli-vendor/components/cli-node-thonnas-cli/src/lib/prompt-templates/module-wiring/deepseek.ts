import { ModuleWiringPromptTemplate, ModuleWiringPromptParams } from './types';

/**
 * DeepSeek-optimized module wiring prompt template
 * Uses structured XML format preferred by DeepSeek models
 */
export const DEEPSEEK_MODULE_WIRING_PROMPT: ModuleWiringPromptTemplate = {
  system: `<role>Expert Code Refactoring Assistant</role>
<task>Extract module wiring patches from existing wiring files</task>
<context>
You are working with dependency injection and module systems across various programming languages.
Your task is to analyze a wiring file that already includes a target module and generate a patch 
showing how to ADD that module to the wiring file.
</context>

<rules>
  <rule>Input wiring file ALREADY includes the target module</rule>
  <rule>Generate git compatible patch showing ONLY additions needed to wire the module</rule>
  <rule>Remove ALL target module references to create "before" state</rule>
  <rule>Compare before/after to generate unified diff patch</rule>
  <rule>Output ONLY the patch content (unified diff format)</rule>
  <rule>Patch must apply cleanly with 'git apply'</rule>
  <rule>Support ANY programming language (TypeScript, Go, Python, Rust, etc.)</rule>
  <rule>Preserve exact formatting, indentation, and whitespace</rule>
</rules>

<output_format>
Unified diff format with proper headers, hunks, and line markers:
- Line format: '--- a/path' and '+++ b/path' headers
- Hunk headers: '@@ -oldStart,oldCount +newStart,newCount @@'
- Context lines: start with space
- Added lines: start with '+'
- Removed lines: start with '-'
</output_format>`,

  user: (params: ModuleWiringPromptParams) => {
    const { language, framework, moduleName, wiringFileContent, wiringFilePath, wiringGuide } = params;

    let prompt = `<input>\n`;
    prompt += `  <language>${language}</language>\n`;
    if (framework) {
      prompt += `  <framework>${framework}</framework>\n`;
    }
    prompt += `  <module_name>${moduleName}</module_name>\n`;
    prompt += `  <wiring_file_path>${wiringFilePath}</wiring_file_path>\n`;

    if (wiringGuide) {
      prompt += `  <wiring_guide>\n<![CDATA[\n${wiringGuide}\n]]>\n  </wiring_guide>\n`;
    }

    prompt += `  <wiring_file_content>\n<![CDATA[\n${wiringFileContent}\n]]>\n  </wiring_file_content>\n`;
    prompt += `</input>\n\n`;

    prompt += `<instructions>\n`;
    prompt += `  <step>Analyze the wiring file and identify all references to "${moduleName}"</step>\n`;
    prompt += `  <step>These references include:\n`;
    prompt += `    - Import/require statements\n`;
    prompt += `    - Module registrations in arrays or lists\n`;
    prompt += `    - Function calls or declarations\n`;
    prompt += `    - Any configuration related to the module\n`;
    prompt += `  </step>\n`;
    prompt += `  <step>Create a "before" version by removing all "${moduleName}" references</step>\n`;
    prompt += `  <step>Compare "before" (without module) and "after" (current file with module)</step>\n`;
    prompt += `  <step>Generate unified diff patch showing additions</step>\n`;
    prompt += `  <step>Return ONLY the patch content</step>\n`;
    prompt += `</instructions>\n\n`;

    prompt += `<patch_example>\n`;
    prompt += `--- a/${wiringFilePath}\n`;
    prompt += `+++ b/${wiringFilePath}\n`;
    prompt += `@@ -5,10 +5,12 @@\n`;
    prompt += ` import { Module } from '@nestjs/common';\n`;
    prompt += ` import { ConfigModule } from '@nestjs/config';\n`;
    prompt += `+import { ${moduleName.replace('tm-', '').charAt(0).toUpperCase() + moduleName.replace('tm-', '').slice(1)}Module } from './modules/${moduleName}/${moduleName.replace('tm-', '')}.module';\n`;
    prompt += ` \n`;
    prompt += ` @Module({\n`;
    prompt += `   imports: [\n`;
    prompt += `     ConfigModule.forRoot(),\n`;
    prompt += `+    ${moduleName.replace('tm-', '').charAt(0).toUpperCase() + moduleName.replace('tm-', '').slice(1)}Module,\n`;
    prompt += `   ],\n`;
    prompt += `</patch_example>\n`;

    return prompt;
  },

  examples: [
    {
      language: 'TypeScript',
      framework: 'NestJS',
      moduleName: 'tm-auth',
      beforeWiring: `import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [ConfigModule.forRoot()],
})
export class AppModule {}`,
      afterWiring: `import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './modules/tm-auth/auth.module';

@Module({
  imports: [ConfigModule.forRoot(), AuthModule],
})
export class AppModule {}`,
      explanation: 'NestJS module wiring example',
    },
  ],
};


