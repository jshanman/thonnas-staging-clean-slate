import { ModuleWiringPromptTemplate, ModuleWiringPromptParams } from './types';

/**
 * Default module wiring prompt template
 * Works across most AI models and programming languages
 */
export const DEFAULT_MODULE_WIRING_PROMPT: ModuleWiringPromptTemplate = {
  system: `You are an expert code refactoring assistant specializing in module wiring for dependency injection systems.

Your task is to EXTRACT a patch that shows how a specific module is wired into a component's module system.

CRITICAL RULES:
1. You will be given a wiring file that ALREADY includes the target module
2. You must generate a git compatible patch that shows ONLY the changes needed to ADD this module
3. The patch should show what lines would be ADDED to wire this module
4. Remove ALL references to the target module to show the "before" state
5. Compare with the original to create a unified diff patch
6. Output ONLY the patch in unified diff format (no explanations)
7. Be precise - the patch must apply cleanly with 'git apply'

You must handle ANY programming language: TypeScript, Go, Python, Rust, Java, etc.`,

  user: (params: ModuleWiringPromptParams) => {
    const { language, framework, moduleName, wiringFileContent, wiringFilePath, wiringGuide } = params;

    let prompt = `Programming Language: ${language}\n`;
    if (framework) {
      prompt += `Framework: ${framework}\n`;
    }
    prompt += `Module to Extract: ${moduleName}\n`;
    prompt += `Wiring File Path: ${wiringFilePath}\n\n`;

    if (wiringGuide) {
      prompt += `=== Component Module Wiring Guide ===\n${wiringGuide}\n\n`;
    }

    prompt += `=== Current Wiring File (WITH module already included) ===\n`;
    prompt += `${wiringFileContent}\n\n`;

    prompt += `=== Your Task ===\n`;
    prompt += `1. Identify all lines that reference "${moduleName}"\n`;
    prompt += `2. Generate a "before" version by removing those lines\n`;
    prompt += `3. Create a unified diff patch showing the additions\n`;
    prompt += `4. Output ONLY the patch in unified diff format\n\n`;

    prompt += `Expected output format:\n`;
    prompt += `--- a/${wiringFilePath}\n`;
    prompt += `+++ b/${wiringFilePath}\n`;
    prompt += `@@ -X,Y +X,Y @@\n`;
    prompt += ` context line\n`;
    prompt += ` context line\n`;
    prompt += `+added line for module\n`;
    prompt += ` context line\n`;

    return prompt;
  },

  examples: [
    {
      language: 'TypeScript',
      framework: 'NestJS',
      moduleName: 'tm-health',
      beforeWiring: `import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

@Module({
  imports: [
    ConfigModule.forRoot(),
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}`,
      afterWiring: `import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { HealthModule } from './modules/tm-health/health.module';

@Module({
  imports: [
    ConfigModule.forRoot(),
    HealthModule,
  ],
  controllers: [],
  providers: [],
})
export class AppModule {}`,
      explanation: 'Added import statement and module reference in imports array',
    },
    {
      language: 'Go',
      framework: 'Gin',
      moduleName: 'tm-health',
      beforeWiring: `package app

import (
\t"api/internal/modules/config"
)

func GetModules() []*ModuleMetadata {
\treturn []*ModuleMetadata{
\t\t{
\t\t\tName:      "config",
\t\t\tBuildFunc: config.Build,
\t\t},
\t}
}`,
      afterWiring: `package app

import (
\t"api/internal/modules/config"
\t"api/internal/modules/tm-health"
)

func GetModules() []*ModuleMetadata {
\treturn []*ModuleMetadata{
\t\t{
\t\t\tName:      "config",
\t\t\tBuildFunc: config.Build,
\t\t},
\t\t{
\t\t\tName:      "health",
\t\t\tBuildFunc: tmhealth.Build,
\t\t},
\t}
}`,
      explanation: 'Added import and module metadata entry',
    },
  ],
};


