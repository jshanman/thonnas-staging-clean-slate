import { Component, OnInit } from '@angular/core';
import { FormBuilder, FormGroup, Validators, AbstractControl, ValidationErrors, ReactiveFormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { Router, ActivatedRoute, RouterModule } from '@angular/router';
import { TranslatePipe } from '../../../../../../common/i18n';
import { AuthService } from '../../../services/auth.service';
import type { ResetPasswordRequest } from '../model/reset-password.types';

@Component({
  selector: 'app-reset-password',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule, TranslatePipe],
  templateUrl: './reset-password.component.html',
  styleUrls: ['./reset-password.component.scss']
})
export class ResetPasswordComponent implements OnInit {
  resetPasswordForm: FormGroup;
  isLoading = false;
  showPassword = false;
  showConfirmPassword = false;
  token: string | null = null;
  tokenError: string | null = null;

  constructor(
    private fb: FormBuilder,
    private authService: AuthService,
    private router: Router,
    private route: ActivatedRoute
  ) {
    this.resetPasswordForm = this.fb.group({
      password: ['', [
        Validators.required, 
        Validators.minLength(8),
        Validators.maxLength(128),
        this.passwordStrengthValidator
      ]],
      confirmPassword: ['', [Validators.required]]
    }, { validators: this.passwordMatchValidator });
  }

  ngOnInit(): void {
    // Redirect if already authenticated
    if (this.authService.isAuthenticated()) {
      this.router.navigate(['/']);
      return;
    }

    // Get token from query params
    this.route.queryParams.subscribe(params => {
      this.token = params['token'];
      
      if (!this.token) {
        this.tokenError = 'Invalid reset link. Please request a new password reset.';
      }
    });
  }

  onSubmit(): void {
    if (this.resetPasswordForm.valid && this.token) {
      this.isLoading = true;
      const { password, confirmPassword } = this.resetPasswordForm.value;

      const resetData: ResetPasswordRequest = {
        token: this.token,
        password,
        confirmPassword
      };

      this.authService.resetPassword(resetData).subscribe({
        next: (response) => {
          this.isLoading = false;
          // User is automatically logged in by AuthService
          // Navigate to main page
          this.router.navigate(['/']);
        },
        error: (error) => {
          this.isLoading = false;
          // Check for specific token errors
          const errorMessage = error.error?.error?.message || '';
          if (errorMessage.includes('expired')) {
            this.tokenError = 'This reset link has expired. Please request a new password reset.';
          } else if (errorMessage.includes('used')) {
            this.tokenError = 'This reset link has already been used. Please request a new password reset.';
          } else if (errorMessage.includes('Invalid')) {
            this.tokenError = 'Invalid reset link. Please request a new password reset.';
          }
          // General errors handled by notification service
        }
      });
    } else {
      this.markFormGroupTouched(this.resetPasswordForm);
    }
  }

  togglePasswordVisibility(): void {
    this.showPassword = !this.showPassword;
  }

  toggleConfirmPasswordVisibility(): void {
    this.showConfirmPassword = !this.showConfirmPassword;
  }

  getPasswordStrength(): { level: string; width: string; color: string } {
    const password = this.resetPasswordForm.get('password')?.value || '';
    if (!password) return { level: '', width: '0%', color: '#e2e8f0' };

    let strength = 0;
    if (password.length >= 8) strength++;
    if (password.length >= 12) strength++;
    if (/[a-z]/.test(password)) strength++;
    if (/[A-Z]/.test(password)) strength++;
    if (/\d/.test(password)) strength++;
    if (/[@$!%*?&]/.test(password)) strength++;

    if (strength <= 2) return { level: 'Weak', width: '33%', color: '#e53e3e' };
    if (strength <= 4) return { level: 'Medium', width: '66%', color: '#ed8936' };
    return { level: 'Strong', width: '100%', color: '#48bb78' };
  }

  get passwordRequirements() {
    const password = this.resetPasswordForm.get('password')?.value || '';
    return {
      minLength: password.length >= 8,
      maxLength: password.length <= 128,
      hasUppercase: /[A-Z]/.test(password),
      hasLowercase: /[a-z]/.test(password),
      hasNumber: /\d/.test(password),
      hasSpecialChar: /[@$!%*?&]/.test(password)
    };
  }

  private passwordStrengthValidator(control: AbstractControl): ValidationErrors | null {
    const value = control.value;
    if (!value) return null;

    const hasUpperCase = /[A-Z]/.test(value);
    const hasLowerCase = /[a-z]/.test(value);
    const hasNumeric = /\d/.test(value);
    const hasSpecialChar = /[@$!%*?&]/.test(value);

    const valid = hasUpperCase && hasLowerCase && hasNumeric && hasSpecialChar;
    return valid ? null : { passwordStrength: true };
  }

  private passwordMatchValidator(form: AbstractControl): ValidationErrors | null {
    const password = form.get('password');
    const confirmPassword = form.get('confirmPassword');
    
    if (password && confirmPassword && password.value !== confirmPassword.value) {
      return { passwordMismatch: true };
    }
    return null;
  }

  private markFormGroupTouched(formGroup: FormGroup): void {
    Object.keys(formGroup.controls).forEach(key => {
      const control = formGroup.get(key);
      control?.markAsTouched();
    });
  }
}





