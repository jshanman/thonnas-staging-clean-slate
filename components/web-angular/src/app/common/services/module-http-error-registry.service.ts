import { HttpErrorResponse } from '@angular/common/http';
import { Injector } from '@angular/core';

export interface ModuleHttpErrorNotificationSink {
  id: string;
  notify: (injector: Injector, message: string) => void;
}

export interface ModuleHttpErrorReporter {
  id: string;
  report: (injector: Injector, error: Error, context: Record<string, unknown>) => void;
}

// @intent Let modules handle HTTP error side effects without common imports.
export class ModuleHttpErrorRegistryService {
  private static readonly notificationSinks = new Map<string, ModuleHttpErrorNotificationSink>();
  private static readonly reporters = new Map<string, ModuleHttpErrorReporter>();

  static registerNotificationSink(config: ModuleHttpErrorNotificationSink): void {
    if (ModuleHttpErrorRegistryService.notificationSinks.has(config.id)) {
      return;
    }

    ModuleHttpErrorRegistryService.notificationSinks.set(config.id, config);
  }

  static registerReporter(config: ModuleHttpErrorReporter): void {
    if (ModuleHttpErrorRegistryService.reporters.has(config.id)) {
      return;
    }

    ModuleHttpErrorRegistryService.reporters.set(config.id, config);
  }

  static notify(injector: Injector, message: string): void {
    for (const sink of ModuleHttpErrorRegistryService.notificationSinks.values()) {
      sink.notify(injector, message);
    }
  }

  static reportServerError(injector: Injector, error: HttpErrorResponse, context: Record<string, unknown>): void {
    const report = new Error(`HTTP ${error.status}: ${error.statusText}`);

    for (const reporter of ModuleHttpErrorRegistryService.reporters.values()) {
      reporter.report(injector, report, context);
    }
  }

  static clearForTests(): void {
    ModuleHttpErrorRegistryService.notificationSinks.clear();
    ModuleHttpErrorRegistryService.reporters.clear();
  }
}

