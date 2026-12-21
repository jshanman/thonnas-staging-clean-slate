export interface ForgotPasswordRequest {
  email: string;
  locale?: string;
}

export interface ForgotPasswordResponse {
  success: boolean;
  message: string;
}


