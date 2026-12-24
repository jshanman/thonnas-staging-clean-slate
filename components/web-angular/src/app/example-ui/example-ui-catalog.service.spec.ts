import { TestBed } from '@angular/core/testing';

import { ExampleUiCatalogService } from './example-ui-catalog.service';

describe('ExampleUiCatalogService', () => {
  let service: ExampleUiCatalogService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [ExampleUiCatalogService],
    });
    service = TestBed.inject(ExampleUiCatalogService);
    service.clear();
  });

  afterEach(() => {
    service.clear();
  });

  it('should register and return entries', () => {
    service.register({
      id: 'mod-a',
      label: 'Module A',
      description: 'A test module',
      landingPath: '/a',
    });

    expect(service.getEntries()).toEqual([
      jasmine.objectContaining({
        id: 'mod-a',
        label: 'Module A',
        landingPath: '/a',
      }),
    ]);
  });

  it('should ignore duplicate ids', () => {
    service.register({
      id: 'mod-a',
      label: 'Module A',
      description: 'A test module',
      landingPath: '/a',
    });
    service.register({
      id: 'mod-a',
      label: 'Duplicate Module A',
      description: 'Duplicate entry',
      landingPath: '/duplicate',
    });

    expect(service.getEntries()).toEqual([
      jasmine.objectContaining({
        id: 'mod-a',
        label: 'Module A',
        landingPath: '/a',
      }),
    ]);
  });

  it('should sort by priority then id', () => {
    service.register({
      id: 'mod-c',
      label: 'Module C',
      description: 'Third',
      landingPath: '/c',
      priority: 50,
    });
    service.register({
      id: 'mod-b',
      label: 'Module B',
      description: 'Second',
      landingPath: '/b',
      priority: 10,
    });
    service.register({
      id: 'mod-a',
      label: 'Module A',
      description: 'First',
      landingPath: '/a',
      priority: 50,
    });

    expect(service.getEntries().map((entry) => entry.id)).toEqual(['mod-b', 'mod-a', 'mod-c']);
  });

  it('should return a frozen copy', () => {
    service.register({
      id: 'mod-a',
      label: 'Module A',
      description: 'A test module',
      landingPath: '/a',
    });

    const entries = service.getEntries();

    expect(Object.isFrozen(entries)).toBeTrue();
    expect(Object.isFrozen(entries[0])).toBeTrue();
  });

  it('should clear entries for tests', () => {
    service.register({
      id: 'mod-a',
      label: 'Module A',
      description: 'A test module',
      landingPath: '/a',
    });

    service.clear();

    expect(service.getEntries()).toEqual([]);
  });

  it('should emit sorted entries from getEntriesObservable', (done) => {
    const emissions: Array<ReadonlyArray<{ id: string }>> = [];
    const subscription = service.getEntriesObservable().subscribe((entries) => {
      emissions.push(entries);

      if (entries.length === 2) {
        expect(entries.map((entry) => entry.id)).toEqual(['mod-b', 'mod-a']);
        subscription.unsubscribe();
        done();
      }
    });

    service.register({
      id: 'mod-a',
      label: 'Module A',
      description: 'A test module',
      landingPath: '/a',
      priority: 20,
    });
    service.register({
      id: 'mod-b',
      label: 'Module B',
      description: 'Another test module',
      landingPath: '/b',
      priority: 10,
    });

    expect(emissions[0]).toEqual([]);
  });
});

