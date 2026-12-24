import { User } from '../../../../';

export interface ResetPasswordRequest {
  token: string;
  password: string;
  confirmPassword: string;
}

export interface ResetPasswordResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: User;
}


