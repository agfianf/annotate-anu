/** Who is signed in, for the components below AuthProvider. */

import { createContext, useContext } from 'react';
import type { User } from '../lib/api-client';

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  /** The server ended the session, rather than the user. */
  hasExpired: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (data: {
    email: string;
    username: string;
    password: string;
    confirm_password: string;
    full_name: string;
    role?: string;
  }) => Promise<User>;
  /** False when the user decided to stay, because of work that could not be saved. */
  logout: () => Promise<boolean>;
  refreshUser: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function useAuth(): AuthContextType {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
