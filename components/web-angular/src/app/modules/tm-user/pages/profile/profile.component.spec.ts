import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RouterTestingModule } from '@angular/router/testing';
import { BehaviorSubject, of } from 'rxjs';

import { AuthService } from '../../auth';
import { UserService } from '../../entities/user/api/user.service';
import { User } from '../../entities/user/model/user.model';
import { createNotificationTestingProvider } from '../../testing/notification.testing';
import { ProfileComponent } from './profile.component';

describe('ProfileComponent', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let component: ProfileComponent;
  let currentUser$: BehaviorSubject<User | null>;
  let userService: jasmine.SpyObj<UserService>;
  let authService: jasmine.SpyObj<AuthService>;

  const user: User = {
    id: 'user-1',
    email: 'profile@example.com',
    firstName: 'Profile',
    isEmailVerified: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  };

  beforeEach(async () => {
    currentUser$ = new BehaviorSubject<User | null>(user);
    userService = jasmine.createSpyObj<UserService>('UserService', ['updateProfile']);
    userService.updateProfile.and.returnValue(of(user));
    authService = jasmine.createSpyObj<AuthService>('AuthService', [
      'getCurrentUserId',
      'changePassword',
      'logout'
    ]);
    authService.getCurrentUserId.and.returnValue(user.id);
    authService.changePassword.and.returnValue(of({ message: 'Password changed' }));
    authService.logout.and.returnValue(of({ success: true, message: 'Logged out' }));
    Object.defineProperty(authService, 'currentUser$', { value: currentUser$.asObservable() });
    Object.defineProperty(authService, 'isUserLoading$', {
      value: new BehaviorSubject(false).asObservable()
    });
    const notificationTesting = createNotificationTestingProvider();

    await TestBed.configureTestingModule({
      imports: [
        ProfileComponent,
        RouterTestingModule
      ],
      providers: [
        { provide: AuthService, useValue: authService },
        { provide: UserService, useValue: userService },
        notificationTesting.provider
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should render the current user profile', () => {
    const element = fixture.nativeElement as HTMLElement;

    expect(element.textContent).toContain('My Profile');
    expect(component.profileForm.get('firstName')?.value).toBe('Profile');
    expect(component.profileForm.get('email')?.value).toBe('profile@example.com');
  });

  it('should track unsaved changes and save profile updates', () => {
    component.profileForm.get('firstName')?.setValue('Updated');
    component.profileForm.markAsDirty();
    component.hasUnsavedChanges = true;
    fixture.detectChanges();

    expect(component.hasUnsavedChanges).toBeTrue();

    component.onSubmit();

    expect(userService.updateProfile).toHaveBeenCalledWith('user-1', { firstName: 'Updated' });
    expect(component.successMessage).toBe('Profile updated successfully!');
    expect(component.hasUnsavedChanges).toBeFalse();
  });

  it('should render logout control and call AuthService.logout', () => {
    const element = fixture.nativeElement as HTMLElement;
    const logoutButton = element.querySelector('.logout-button') as HTMLButtonElement;

    expect(logoutButton).withContext('logout button').not.toBeNull();
    expect(logoutButton.textContent?.trim()).toBe('Logout');

    logoutButton.click();

    expect(authService.logout).toHaveBeenCalled();
  });
});

