import { Component, Inject, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AbstractControl, FormBuilder, FormGroup, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';

import { ModuleListLinkComponent } from '../../../../common/components/module-list-link/module-list-link.component';
import {
  THONNAS_CONTRACTS_UI_NOTIFICATIONS_IMPL,
  type ThonnasUiNotifications
} from '../../../../common/thonnas/ui-notifications';
import { AuthService } from '../../auth';
import { UserService } from '../../entities/user/api/user.service';
import { User } from '../../entities/user/model/user.model';

@Component({
  selector: 'app-profile',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule, ModuleListLinkComponent],
  templateUrl: './profile.component.html',
  styleUrls: ['./profile.component.scss']
})
export class ProfileComponent implements OnInit, OnDestroy {
  profileForm!: FormGroup;
  passwordForm!: FormGroup;
  currentUser: User | null = null;
  isLoadingUser = false;
  isSaving = false;
  isChangingPassword = false;
  showPasswordSection = false;
  errorMessage = '';
  successMessage = '';
  passwordErrorMessage = '';
  passwordSuccessMessage = '';
  hasUnsavedChanges = false;
  showCurrentPassword = false;
  showNewPassword = false;
  showConfirmPassword = false;
  isLoggingOut = false;

  private readonly destroy$ = new Subject<void>();

  constructor(
    private fb: FormBuilder,
    private authService: AuthService,
    private userService: UserService,
    @Inject(THONNAS_CONTRACTS_UI_NOTIFICATIONS_IMPL)
    private notifications: ThonnasUiNotifications
  ) {
    this.initializeForm();
    this.initializePasswordForm();
  }

  ngOnInit(): void {
    this.authService.currentUser$
      .pipe(takeUntil(this.destroy$))
      .subscribe((user: User | null) => {
        this.currentUser = user;
        if (user) {
          this.patchFormValues(user);
        }
      });

    this.authService.isUserLoading$
      .pipe(takeUntil(this.destroy$))
      .subscribe((loading: boolean) => {
        this.isLoadingUser = loading;
      });

    this.profileForm.valueChanges
      .pipe(takeUntil(this.destroy$))
      .subscribe(() => {
        this.hasUnsavedChanges = this.profileForm.dirty;
      });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  onSubmit(): void {
    if (this.profileForm.invalid || !this.currentUser) {
      return;
    }

    const userId = this.authService.getCurrentUserId();
    if (!userId) {
      this.errorMessage = 'User not authenticated';
      return;
    }

    this.isSaving = true;
    this.errorMessage = '';
    this.successMessage = '';

    this.userService.updateProfile(userId, { firstName: this.profileForm.value.firstName })
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.isSaving = false;
          this.successMessage = 'Profile updated successfully!';
          this.profileForm.markAsPristine();
          this.hasUnsavedChanges = false;
        },
        error: (error: unknown) => {
          this.isSaving = false;
          const message = (error as { error?: { message?: string } })?.error?.message;
          this.errorMessage = message || 'Failed to update profile';
        }
      });
  }

  onCancel(): void {
    if (this.currentUser) {
      this.patchFormValues(this.currentUser);
      this.errorMessage = '';
      this.successMessage = '';
    }
  }

  togglePasswordSection(): void {
    this.showPasswordSection = !this.showPasswordSection;
    if (!this.showPasswordSection) {
      this.resetPasswordForm();
    }
  }

  onChangePassword(): void {
    if (this.passwordForm.invalid) {
      Object.keys(this.passwordForm.controls).forEach((key) => {
        this.passwordForm.get(key)?.markAsTouched();
      });
      return;
    }

    this.isChangingPassword = true;
    this.passwordErrorMessage = '';
    this.passwordSuccessMessage = '';

    this.authService.changePassword({
      currentPassword: this.passwordForm.value.currentPassword,
      newPassword: this.passwordForm.value.newPassword
    })
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.isChangingPassword = false;
          this.passwordSuccessMessage = 'Password changed successfully!';
          this.notifications.showSuccess('Your password has been changed successfully!');
          this.resetPasswordForm();
          this.showPasswordSection = false;
        },
        error: (error: unknown) => {
          this.isChangingPassword = false;
          const message = (error as { error?: { message?: string } })?.error?.message;
          this.passwordErrorMessage = message || 'Failed to change password';
        }
      });
  }

  onCancelPasswordChange(): void {
    this.resetPasswordForm();
    this.showPasswordSection = false;
  }

  // @intent Wire profile page logout to AuthService session teardown
  onLogout(): void {
    this.isLoggingOut = true;
    this.authService.logout()
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.isLoggingOut = false;
        },
        error: () => {
          this.isLoggingOut = false;
        }
      });
  }

  togglePasswordVisibility(field: 'current' | 'new' | 'confirm'): void {
    if (field === 'current') {
      this.showCurrentPassword = !this.showCurrentPassword;
    } else if (field === 'new') {
      this.showNewPassword = !this.showNewPassword;
    } else {
      this.showConfirmPassword = !this.showConfirmPassword;
    }
  }

  canDeactivate(): boolean {
    return !this.hasUnsavedChanges;
  }

  private initializeForm(): void {
    this.profileForm = this.fb.group({
      firstName: ['', [Validators.required, Validators.minLength(2)]],
      email: [{ value: '', disabled: true }]
    });
  }

  private initializePasswordForm(): void {
    this.passwordForm = this.fb.group({
      currentPassword: ['', [Validators.required]],
      newPassword: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(128), this.passwordStrengthValidator]],
      confirmPassword: ['', [Validators.required]]
    }, { validators: this.passwordMatchValidator });
  }

  private patchFormValues(user: User): void {
    this.profileForm.patchValue({
      firstName: user.firstName || '',
      email: user.email || ''
    }, { emitEvent: false });
    this.profileForm.markAsPristine();
  }

  private resetPasswordForm(): void {
    this.passwordForm.reset();
    this.passwordErrorMessage = '';
    this.passwordSuccessMessage = '';
    this.showCurrentPassword = false;
    this.showNewPassword = false;
    this.showConfirmPassword = false;
  }

  private passwordStrengthValidator(control: AbstractControl): ValidationErrors | null {
    const value = control.value;
    if (!value) {
      return null;
    }

    const passwordValid = /[A-Z]/.test(value) &&
      /[a-z]/.test(value) &&
      /[0-9]/.test(value) &&
      /[!@#$%^&*(),.?":{}|<>]/.test(value);

    return passwordValid ? null : { passwordStrength: true };
  }

  private passwordMatchValidator(control: AbstractControl): ValidationErrors | null {
    const newPassword = control.get('newPassword');
    const confirmPassword = control.get('confirmPassword');

    if (!newPassword || !confirmPassword) {
      return null;
    }

    return newPassword.value === confirmPassword.value ? null : { passwordMismatch: true };
  }
}

