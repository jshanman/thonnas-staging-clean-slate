import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { environment } from '../../../../../../environments/environment';
import { AuthService } from '../../../auth';
import { User } from '../model/user.model';
import type { UpdateProfileRequest } from '../../../auth';
import { User as UpdateProfileResponse } from '../model/user.model';

/**
 * User Service
 * 
 * Handles user-related API operations (profile management).
 * For auth-related operations (login, register, password changes), 
 * use AuthService directly to maintain proper module isolation.
 */
@Injectable({
  providedIn: 'root'
})
export class UserService {
  private http = inject(HttpClient);
  private authService = inject(AuthService);
  
  private usersApiUrl = `${environment.user.apiBaseUrl}/users`;

  /**
   * Update user profile
   * @param userId User ID
   * @param data Profile update data
   * @returns Observable of updated user
   */
  updateProfile(userId: string, data: UpdateProfileRequest): Observable<UpdateProfileResponse> {
    return this.http.put<UpdateProfileResponse>(`${this.usersApiUrl}/${userId}`, data)
      .pipe(
        tap(user => {
          // Sync updated user data with AuthService
          if (user) {
            this.authService.updateCurrentUser(user);
          }
        })
      );
  }
}



