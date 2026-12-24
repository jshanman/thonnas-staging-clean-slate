import { User } from '../../../../';

export interface RegisterRequest {
  email: string;
  firstName?: string;
  password: string;
  confirmPassword: string;
  termsAccepted: boolean;
}

export interface RegisterResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: User;
}


