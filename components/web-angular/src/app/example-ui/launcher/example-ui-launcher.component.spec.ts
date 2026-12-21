import { Location } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';

import { ExampleUiCatalogService } from '../example-ui-catalog.service';
import { ExampleUiLauncherComponent } from './example-ui-launcher.component';

describe('ExampleUiLauncherComponent', () => {
  let fixture: ComponentFixture<ExampleUiLauncherComponent>;
  let catalog: ExampleUiCatalogService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        ExampleUiLauncherComponent,
        RouterTestingModule.withRoutes([
          { path: 'alpha', component: ExampleUiLauncherComponent },
          { path: 'beta', component: ExampleUiLauncherComponent }
        ])
      ]
    }).compileComponents();

    catalog = TestBed.inject(ExampleUiCatalogService);
    catalog.clear();
  });

  afterEach(() => {
    catalog.clear();
  });

  it('should render an empty state when no entries are registered', () => {
    fixture = TestBed.createComponent(ExampleUiLauncherComponent);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('No modules installed.');
  });

  it('should render one card per catalog entry in priority order', () => {
    catalog.register({
      id: 'mod-b',
      label: 'Module B',
      description: 'Second module',
      landingPath: '/beta',
      priority: 20
    });
    catalog.register({
      id: 'mod-a',
      label: 'Module A',
      description: 'First module',
      landingPath: '/alpha',
      priority: 10
    });

    fixture = TestBed.createComponent(ExampleUiLauncherComponent);
    fixture.detectChanges();

    const cards = Array.from(fixture.nativeElement.querySelectorAll('.launcher-card')) as HTMLElement[];
    expect(cards.length).toBe(2);
    expect(cards.map((card) => card.getAttribute('data-entry-id'))).toEqual(['mod-a', 'mod-b']);
  });

  it('should navigate to the entry landing path when a card is clicked', async () => {
    catalog.register({
      id: 'mod-a',
      label: 'Module A',
      description: 'First module',
      landingPath: '/alpha',
      priority: 10
    });

    fixture = TestBed.createComponent(ExampleUiLauncherComponent);
    fixture.detectChanges();
    TestBed.inject(Router).initialNavigation();

    fixture.nativeElement.querySelector('.launcher-card').click();
    await fixture.whenStable();

    expect(TestBed.inject(Location).path()).toBe('/alpha');
  });
});

