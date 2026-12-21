/**
 * Ollama availability probes for opt-in live E2E tests.
 * Does not implement legacy AIProvider patch analysis.
 */

/** @intent Probe whether Ollama HTTP API is reachable */
export async function isOllamaAvailable(host: string = 'http://localhost:11434'): Promise<boolean> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(`${host}/api/tags`, {
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

/** @intent Probe whether a specific Ollama model tag is installed */
export async function isModelAvailable(
  model: string,
  host: string = 'http://localhost:11434',
): Promise<boolean> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(`${host}/api/tags`, {
      signal: controller.signal,
    });
    if (!response.ok) {
      return false;
    }
    const data = (await response.json()) as { models?: Array<{ name: string }> };
    const models = data.models || [];
    return models.some((m) => m.name === model || m.name === `${model}:latest`);
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

/** @intent List installed Ollama model tags for diagnostics */
export async function listAvailableModels(host: string = 'http://localhost:11434'): Promise<string[]> {
  try {
    const response = await fetch(`${host}/api/tags`);

    if (!response.ok) {
      return [];
    }

    const data = (await response.json()) as { models?: Array<{ name: string }> };
    const models = data.models || [];

    return models.map((m) => m.name);
  } catch {
    return [];
  }
}

