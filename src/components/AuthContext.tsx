import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { apiFetch, isOfflineError } from '../lib/api.ts';
import { getOrCreateTerminalId } from '../lib/branch-storage.ts';
import {
  cacheOfflineProfile,
  getCachedOfflineProfile,
} from '../lib/offline-queue.ts';
import type { AppUser } from '../types.ts';

interface AuthContextValue {
  appUser: AppUser;
  branchPasscodeRequired: boolean;
  loading: boolean;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function buildDefaultTerminalUser(): AppUser {
  const uid = getOrCreateTerminalId();
  return {
    id: 0,
    uid,
    email: 'terminal@minarets.local',
    displayName: 'Branch Terminal',
    role: 'admin',
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [appUser, setAppUser] = useState<AppUser>(() => {
    const fallback = buildDefaultTerminalUser();
    const cached = getCachedOfflineProfile(fallback.uid);
    return cached?.user ?? fallback;
  });
  const [branchPasscodeRequired, setBranchPasscodeRequired] = useState<boolean>(() => {
    const uid = getOrCreateTerminalId();
    return getCachedOfflineProfile(uid)?.branchPasscodeRequired ?? false;
  });

  const loadBackendProfile = useCallback(async () => {
    const uid = getOrCreateTerminalId();
    try {
      const data = await apiFetch<{
        user: AppUser;
        branchPasscodeRequired: boolean;
      }>('/api/me');
      setAppUser(data.user);
      setBranchPasscodeRequired(data.branchPasscodeRequired);
      cacheOfflineProfile({
        uid,
        user: data.user,
        branchPasscodeRequired: data.branchPasscodeRequired,
      });
    } catch (err) {
      if (isOfflineError(err)) {
        const cached = getCachedOfflineProfile(uid);
        if (cached) {
          setAppUser(cached.user);
          setBranchPasscodeRequired(cached.branchPasscodeRequired);
        }
      }
    }
  }, []);

  useEffect(() => {
    void loadBackendProfile();
  }, [loadBackendProfile]);

  useEffect(() => {
    function handleOnline() {
      void loadBackendProfile();
    }
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [loadBackendProfile]);

  return (
    <AuthContext.Provider
      value={{
        appUser,
        branchPasscodeRequired,
        loading: false,
        refreshProfile: loadBackendProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
