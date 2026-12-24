export interface User {
  id: string;  // API returns 'id' not '_id' after JSON serialization
  email: string;
  firstName?: string;
  isEmailVerified: boolean;
  createdAt: string;
  updatedAt: string;
}





