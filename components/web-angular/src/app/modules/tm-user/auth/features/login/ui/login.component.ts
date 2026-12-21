import { Component, OnInit } from '@angular/core';
import { FormBuilder, FormGroup, Validators, ReactiveFormsModule } from '@angular/forms';
import { Router, ActivatedRoute, RouterModule } from '@angular/router';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../../services/auth.service';
import type { LoginRequest, AuthResponse } from '../model/login.types';
import { TranslatePipe } from '../../../../../../common/i18n';

// @intent Accept only a same-origin path as a post-login target (no open redirect): one leading
// '/', not '//', no scheme, no backslash or control characters; anything else falls back.
export function safeReturnUrl(raw: unknown, fallback = '/'): string {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return fallback;
  if (raw.includes('\\') || /[^\x20-\x7e]/.test(raw)) return fallback;
  return raw;
}

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterModule, TranslatePipe],
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.scss']
})
export class LoginComponent implements OnInit {
  loginForm: FormGroup;
  isLoading = false;
  hidePassword = true;

  constructor(
    private fb: FormBuilder,
    private authService: AuthService,
    private router: Router,
    private route: ActivatedRoute
  ) {
    this.loginForm = this.fb.group({
      email: ['', [Validators.required, Validators.email]],
      password: ['', [Validators.required]],
      rememberMe: [false]
    });
  }

  ngOnInit(): void {
    // If already authenticated, redirect to main page
    if (this.authService.isAuthenticated()) {
      this.router.navigate(['/']);
    }
  }

  onSubmit(): void {
    if (this.loginForm.valid) {
      this.isLoading = true;
      const { email, password } = this.loginForm.value;
      const loginData: LoginRequest = { email, password };

      this.authService.login(loginData).subscribe({
        next: (response: AuthResponse) => {
          // @intent Default successful login to the tm-user module entry.
          // @intent navigateByUrl keeps the query (?plan=...) that navigate([url]) would encode into the path.
          const returnUrl = safeReturnUrl(this.route.snapshot.queryParams['returnUrl'], '/tm-user');
          this.router.navigateByUrl(returnUrl);
        },
        error: (error: any) => {
          this.isLoading = false;
          // Clear password field for security
          this.loginForm.patchValue({ password: '' });
          // Error is handled by the auth service
        },
        complete: () => {
          this.isLoading = false;
        }
      });
    } else {
      this.markFormGroupTouched(this.loginForm);
    }
  }

  private markFormGroupTouched(formGroup: FormGroup): void {
    Object.keys(formGroup.controls).forEach(key => {
      const control = formGroup.get(key);
      control?.markAsTouched();
    });
  }
}





