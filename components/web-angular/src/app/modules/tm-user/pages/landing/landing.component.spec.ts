import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { BehaviorSubject } from 'rxjs';

import { AuthService } from '../../auth';
import { User } from '../../entities/user/model/user.model';
import { LandingComponent } from './landing.component';

describe('LandingComponent', () => {
  let fixture: ComponentFixture<LandingComponent>;
  let currentUserSubject: BehaviorSubject<User | null>;
  let isUserLoadingSubject: BehaviorSubject<boolean>;

  const user: User = {
    id: 'user-1',
    email: 'user@example.com',
    firstName: 'User',
    isEmailVerified: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  beforeEach(async () => {
    currentUserSubject = new BehaviorSubject<User | null>(null);
    isUserLoadingSubject = new BehaviorSubject<boolean>(false);

    await TestBed.configureTestingModule({
      imports: [LandingComponent, RouterTestingModule],
      providers: [
        {
          provide: AuthService,
          useValue: {
            currentUser$: currentUserSubject.asObservable(),
            isUserLoading$: isUserLoadingSubject.asObservable(),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(LandingComponent);
    fixture.detectChanges();
  });

  it('should render anonymous links', () => {
    const text = (fixture.nativeElement as HTMLElement).textContent || '';

    expect(text).toContain('Back to module list');
    expect(text).toContain('Sign in');
    expect(text).toContain('Register');
  });

  it('should render authenticated links', () => {
    currentUserSubject.next(user);
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent || '';

    expect(text).toContain('Edit profile');
  });
});

