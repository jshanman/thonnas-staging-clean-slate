import { Injectable } from '@angular/core';
import { BehaviorSubject, Observable } from 'rxjs';

import { ExampleUiCatalogEntry } from './example-ui-catalog.types';

// @intent Register starter example UI entries without shell module knowledge.
@Injectable({
  providedIn: 'root'
})
export class ExampleUiCatalogService {
  private static readonly entries = new Map<string, ExampleUiCatalogEntry>();
  private static readonly entriesSubject = new BehaviorSubject<ReadonlyArray<ExampleUiCatalogEntry>>([]);

  static getInstance(): ExampleUiCatalogService {
    return new ExampleUiCatalogService();
  }

  register(entry: ExampleUiCatalogEntry): void {
    if (ExampleUiCatalogService.entries.has(entry.id)) {
      return;
    }

    ExampleUiCatalogService.entries.set(entry.id, { ...entry });
    ExampleUiCatalogService.entriesSubject.next(this.getEntries());
  }

  getEntries(): ReadonlyArray<ExampleUiCatalogEntry> {
    const sortedEntries = Array.from(ExampleUiCatalogService.entries.values())
      .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100) || a.id.localeCompare(b.id))
      .map((entry) => Object.freeze({ ...entry }));

    return Object.freeze(sortedEntries);
  }

  getEntriesObservable(): Observable<ReadonlyArray<ExampleUiCatalogEntry>> {
    return ExampleUiCatalogService.entriesSubject.asObservable();
  }

  clear(): void {
    ExampleUiCatalogService.entries.clear();
    ExampleUiCatalogService.entriesSubject.next([]);
  }
}

