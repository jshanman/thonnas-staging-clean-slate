import { ErrorHandler, Injectable, Injector, Type } from '@angular/core';

export interface ModuleErrorHandlerConfig {
  id: string;
  handler: Type<ErrorHandler>;
}

// @intent Let modules contribute global error handlers without shell imports.
@Injectable({
  providedIn: 'root'
})
export class ModuleErrorHandlerRegistryService {
  private static readonly handlers = new Map<string, ModuleErrorHandlerConfig>();

  static registerHandler(config: ModuleErrorHandlerConfig): void {
    if (ModuleErrorHandlerRegistryService.handlers.has(config.id)) {
      return;
    }

    ModuleErrorHandlerRegistryService.handlers.set(config.id, config);
  }

  static getHandlers(): ReadonlyArray<ModuleErrorHandlerConfig> {
    return Object.freeze(Array.from(ModuleErrorHandlerRegistryService.handlers.values()));
  }

  static clearForTests(): void {
    ModuleErrorHandlerRegistryService.handlers.clear();
  }
}

// @intent Dispatch Angular global errors to registered module handlers.
@Injectable()
export class ModuleErrorHandlerBridge implements ErrorHandler {
  constructor(private readonly injector: Injector) {}

  handleError(error: unknown): void {
    const handlers = ModuleErrorHandlerRegistryService.getHandlers();

    if (handlers.length === 0) {
      console.error(error);
      return;
    }

    for (const config of handlers) {
      this.injector.get(config.handler).handleError(error);
    }
  }
}

