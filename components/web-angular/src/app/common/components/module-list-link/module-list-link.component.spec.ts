import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';

import { ModuleListLinkComponent } from './module-list-link.component';

describe('ModuleListLinkComponent', () => {
  let fixture: ComponentFixture<ModuleListLinkComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ModuleListLinkComponent, RouterTestingModule]
    }).compileComponents();

    fixture = TestBed.createComponent(ModuleListLinkComponent);
    fixture.detectChanges();
  });

  it('should link back to the module list', () => {
    const link = (fixture.nativeElement as HTMLElement).querySelector('a');

    expect(link?.textContent).toContain('Back to module list');
    expect(link?.getAttribute('href')).toBe('/');
  });
});

