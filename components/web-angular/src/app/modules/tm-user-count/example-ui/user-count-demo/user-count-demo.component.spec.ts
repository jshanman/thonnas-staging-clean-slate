import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';

import { UserCountService } from '../../entities/user-count/api/user-count.service';
import { UserCountDemoComponent } from './user-count-demo.component';

describe('UserCountDemoComponent', () => {
  let fixture: ComponentFixture<UserCountDemoComponent>;
  let userCountService: jasmine.SpyObj<UserCountService>;
  let userCount$: BehaviorSubject<number>;
  let connectionState$: BehaviorSubject<string>;

  beforeEach(async () => {
    userCount$ = new BehaviorSubject(7);
    connectionState$ = new BehaviorSubject('connected');
    userCountService = jasmine.createSpyObj<UserCountService>(
      'UserCountService',
      ['getEventLog', 'getProcessingStats', 'refreshUserCount'],
      {
        userCount$: userCount$.asObservable(),
        connectionState$: connectionState$.asObservable() as any,
        loading$: new BehaviorSubject(false).asObservable()
      }
    );
    userCountService.getEventLog.and.returnValue([
      { timestamp: '2026-05-26T00:00:00.000Z', topic: 'users/count', payload: { count: 7 }, processed: true }
    ]);
    userCountService.getProcessingStats.and.returnValue({ total: 1, processed: 1, failed: 0 });

    await TestBed.configureTestingModule({
      imports: [UserCountDemoComponent],
      providers: [
        { provide: UserCountService, useValue: userCountService }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(UserCountDemoComponent);
    fixture.detectChanges();
  });

  it('should render count and connection state', () => {
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('[data-testid="count"]')?.textContent).toContain('7');
    expect(element.querySelector('[data-testid="connection"]')?.textContent).toContain('connected');
  });

  it('should call refresh on button click', () => {
    fixture.nativeElement.querySelector('[data-testid="refresh"]').click();

    expect(userCountService.refreshUserCount).toHaveBeenCalled();
  });
});

