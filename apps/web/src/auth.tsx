import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import type { User } from '@anthem/shared';
import { api, ApiError } from './api';

// The last signed-in user, so the app can open offline (server unreachable) with work saved on
// this device. Cleared on sign-out and whenever the server says the session is gone.
const LAST_USER = 'anthem.lastUser';
function rememberUser(user: User | null) {
  try {
    if (user) localStorage.setItem(LAST_USER, JSON.stringify(user));
    else localStorage.removeItem(LAST_USER);
  } catch {
    // Storage disabled: offline opening just isn't available.
  }
}
function lastUser(): User | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(LAST_USER) ?? 'null') as User | null;
    return parsed && typeof parsed.id === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  /** Signed in from this device's memory because the server can't be reached. */
  offline: boolean;
  login: (email: string, password: string, code?: string, remember?: boolean) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const data = await api<{ user: User }>('/api/auth/me');
      setUser(data.user);
      setOffline(false);
      rememberUser(data.user);
    } catch (error) {
      // No answer at all (not a 401): the server is unreachable, so keep working as the last user.
      const remembered = error instanceof ApiError ? null : lastUser();
      if (!remembered) rememberUser(null);
      setUser(remembered);
      setOffline(Boolean(remembered));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onUnauthorized = () => {
      rememberUser(null);
      setUser(null);
    };
    window.addEventListener('anthem:unauthorized', onUnauthorized);
    return () => window.removeEventListener('anthem:unauthorized', onUnauthorized);
  }, [refresh]);

  const login = useCallback(async (email: string, password: string, code?: string, remember = true) => {
    const data = await api<{ user: User }>('/api/auth/login', {
      method: 'POST',
      body: { email, password, remember, ...(code ? { code } : {}) },
    });
    setUser(data.user);
    setOffline(false);
    rememberUser(data.user);
  }, []);

  const logout = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    rememberUser(null);
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, loading, offline, login, logout, refresh }), [user, loading, offline, login, logout, refresh]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="boot-screen">
        <div className="anthem-mark small">A</div>
        <p>Preparing Anthem…</p>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  // Musicians use the band tablet view (and the stage view); the planning pages are for the team.
  if (user.role === 'musician' && location.pathname !== '/band' && location.pathname !== '/stage') {
    return <Navigate to="/band" replace />;
  }
  return <>{children}</>;
}
