/**
 * Authentication Provider
 * Manages user authentication state, login, logout, and token refresh
 */

import type { ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { SignOutDialog } from '../components/SignOutDialog';
import type { User } from '../lib/api-client';
import {
    authApi,
    clearTokens,
    getAccessToken,
    getRefreshToken,
    getStoredUser,
    isSessionRejected,
    setTokens,
    updateStoredUser,
} from '../lib/api-client';
import { describeServiceError } from '../lib/api-error';
import { forgetEditsOf, saveEditsOf, unsavedEdits } from '../lib/job-savers';
import { forgetVerdictsOf, retryVerdictsOf, saveVerdictsOf, unsavedVerdicts } from '../lib/verdict-savers';
import { AuthContext } from './AuthContext';

/** Work that could not be saved, while the user is asked whether to sign out all the same. */
interface SignOutQuestion {
  /** Changes to annotations. */
  edits: number;
  verdicts: number;
  reason: string;
  answer: (signOut: boolean) => void;
}

/** The user of the session kept in this browser, if there is one. */
const readSession = (): User | null => (getAccessToken() ? getStoredUser() : null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // The stored session is used right away, so guards and greetings know the user on the first
  // render. The server confirms it below, and every API call is checked by the server anyway.
  const [user, setUser] = useState<User | null>(readSession);
  const [hasExpired, setHasExpired] = useState(false);
  const [question, setQuestion] = useState<SignOutQuestion | null>(null);
  const isLeaving = useRef(false);
  const queryClient = useQueryClient();
  const isLoading = false;
  const isAuthenticated = !!user;

  const refreshUser = useCallback(
    () =>
      authApi.getMe().then(
        (currentUser) => {
          updateStoredUser(currentUser);
          setUser(currentUser);
        },
        (error: unknown) => {
          // Only a refusal ends the session. With the API unreachable or failing, the pages say so.
          if (isSessionRejected(error)) {
            clearTokens();
            setUser(null);
          }
        }
      ),
    []
  );

  useEffect(() => {
    if (readSession()) void refreshUser();
  }, [refreshUser]);

  // The server ended the session. The route guards then ask to sign in, without loading the page anew: work that is not saved yet is still in memory, and goes on when the same user is back.
  useEffect(() => {
    const onTokenChanged = () => {
      if (getAccessToken()) return;
      setUser(null);
      setHasExpired(true);
    };
    window.addEventListener('auth-token-changed', onTokenChanged);
    return () => window.removeEventListener('auth-token-changed', onTokenChanged);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const response = await authApi.login(email, password);
    // What the last user looked at is not for this one
    queryClient.clear();
    setTokens(response.access_token, response.refresh_token, response.user, response.expires_in);
    setUser(response.user);
    setHasExpired(false);
    retryVerdictsOf(response.user.id);
  }, [queryClient]);

  const register = useCallback(async (data: {
    email: string;
    username: string;
    password: string;
    confirm_password: string;
    full_name: string;
    role?: string;
  }) => {
    const response = await authApi.register(data);
    // An account that still waits for approval is not signed in.
    if (!response.user.is_active) return response.user;
    queryClient.clear();
    setTokens(response.access_token, response.refresh_token, response.user, response.expires_in);
    setUser(response.user);
    setHasExpired(false);
    return response.user;
  }, [queryClient]);

  /** Saves the user's annotations and verdicts as long as there is a session to do it with. Resolves to false when that fails and the user would rather stay. */
  const finishWork = useCallback(async (userId: string): Promise<boolean> => {
    if (unsavedEdits(userId) + unsavedVerdicts(userId) === 0) return true;
    const notice = toast.loading(`Saving your ${unsavedEdits(userId) > 0 ? 'annotations' : 'verdicts'} before signing out...`);
    try {
      // Both get their chance, so that the question counts only what is really left.
      const results = await Promise.allSettled([saveEditsOf(userId), saveVerdictsOf(userId)]);
      const failure = results.find((result) => result.status === 'rejected');
      if (failure) throw failure.reason;
      return true;
    } catch (error) {
      toast.dismiss(notice);
      return await new Promise<boolean>((resolve) => {
        setQuestion({
          edits: unsavedEdits(userId),
          verdicts: unsavedVerdicts(userId),
          reason: describeServiceError(error),
          answer: (signOut) => {
            setQuestion(null);
            resolve(signOut);
          },
        });
      });
    } finally {
      toast.dismiss(notice);
    }
  }, []);

  const userId = user?.id;
  const logout = useCallback(async () => {
    if (isLeaving.current) return false;
    isLeaving.current = true;
    try {
      if (userId && !(await finishWork(userId))) return false;
    } finally {
      isLeaving.current = false;
    }
    if (userId) {
      forgetEditsOf(userId);
      forgetVerdictsOf(userId);
    }
    const refreshToken = getRefreshToken();
    if (refreshToken) {
      try {
        await authApi.logout(refreshToken);
      } catch {
        // Ignore logout errors
      }
    }
    clearTokens();
    setUser(null);
    setHasExpired(false);
    return true;
  }, [userId, finishWork]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated,
        hasExpired,
        login,
        register,
        logout,
        refreshUser,
      }}
    >
      {children}
      {question && <SignOutDialog edits={question.edits} verdicts={question.verdicts} reason={question.reason} onStay={() => question.answer(false)} onSignOut={() => question.answer(true)} />}
    </AuthContext.Provider>
  );
}
