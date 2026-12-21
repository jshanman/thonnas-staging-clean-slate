import { APP_INITIALIZER, Injector, Provider } from '@angular/core';

export interface ModuleGlobalOutletConfig {
  id: string;
  attach: (injector: Injector) => void | (() => void);
}

// @intent Let modules attach global UI without shell component imports.
export class ModuleGlobalOutletRegistryService {
  private static readonly outlets = new Map<string, ModuleGlobalOutletConfig>();
  private static readonly attached = new Set<string>();
  private static readonly cleanups = new Map<string, () => void>();

  static registerOutlet(config: ModuleGlobalOutletConfig): void {
    if (ModuleGlobalOutletRegistryService.outlets.has(config.id)) {
      return;
    }

    ModuleGlobalOutletRegistryService.outlets.set(config.id, config);
  }

  static attachAll(injector: Injector): void {
    for (const config of ModuleGlobalOutletRegistryService.outlets.values()) {
      if (ModuleGlobalOutletRegistryService.attached.has(config.id)) {
        continue;
      }

      const cleanup = config.attach(injector);
      ModuleGlobalOutletRegistryService.attached.add(config.id);

      if (cleanup) {
        ModuleGlobalOutletRegistryService.cleanups.set(config.id, cleanup);
      }
    }
  }

  static clearForTests(): void {
    for (const cleanup of ModuleGlobalOutletRegistryService.cleanups.values()) {
      cleanup();
    }

    ModuleGlobalOutletRegistryService.outlets.clear();
    ModuleGlobalOutletRegistryService.attached.clear();
    ModuleGlobalOutletRegistryService.cleanups.clear();
  }
}

// @intent Run registered module outlets once Angular DI is ready.
export function provideModuleGlobalOutlets(): Provider[] {
  return [
    {
      provide: APP_INITIALIZER,
      multi: true,
      deps: [Injector],
      useFactory: (injector: Injector) => () => {
        ModuleGlobalOutletRegistryService.attachAll(injector);
      }
    }
  ];
}

