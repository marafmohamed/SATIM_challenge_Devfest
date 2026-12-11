"use client";

import * as React from "react";
import {
  DEMO_ACCOUNTS,
  createDemoSession,
  readDemoSession,
  resolveDemoLogin,
  revokeDemoSession,
  type DemoAccount,
} from "@/lib/demo-accounts";

interface DemoSessionContextValue {
  account: DemoAccount;
  token: string | null;
  apiConnected: boolean;
  isReady: boolean;
  isSignedIn: boolean;
  signIn: (email: string, password: string) => Promise<DemoAccount | null>;
  signOut: () => Promise<void>;
}

const DemoSessionContext = React.createContext<DemoSessionContextValue | null>(
  null
);

const STORAGE_KEY = "satim_demo_session";

interface DemoSession {
  account: DemoAccount;
  token: string;
  expiresAt: number;
}

export function DemoSessionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [session, setSession] = React.useState<DemoSession | null>(null);
  const [isReady, setIsReady] = React.useState(false);
  const revision = React.useRef(0);

  const clearSession = React.useCallback(() => {
    revision.current += 1;
    try {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Browser storage is optional for the demo session.
    }
    setSession(null);
    setIsReady(true);
  }, []);

  React.useEffect(() => {
    let active = true;
    async function restoreSession() {
      const attempt = ++revision.current;
      setIsReady(false);
      try {
        const saved = window.sessionStorage.getItem(STORAGE_KEY);
        const { email, token } = saved
          ? JSON.parse(saved) as { email?: unknown; token?: unknown }
          : {};
        const account = DEMO_ACCOUNTS.find((item) => item.email === email);
        if (!account || typeof token !== "string" || !token) {
          clearSession();
          return;
        }
        const record = await readDemoSession(token, AbortSignal.timeout(10000));
        if (!active || revision.current !== attempt) return;
        const expiresAt = record ? Date.parse(record.expiresAt) : 0;
        if (!record || !(expiresAt > Date.now())
            || record.user.role !== account.role || record.user.bankId !== account.bankId) {
          clearSession();
          return;
        }
        setSession({ account, token, expiresAt });
        setIsReady(true);
      } catch {
        if (active && revision.current === attempt) {
          setSession(null);
          setIsReady(true);
        }
      }
    }
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) void restoreSession();
    }
    void restoreSession();
    window.addEventListener("pageshow", onPageShow);
    return () => {
      active = false;
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [clearSession]);

  React.useEffect(() => {
    if (!session) return;
    const timeout = window.setTimeout(clearSession, Math.max(0, session.expiresAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [session, clearSession]);

  const signIn = React.useCallback(async (email: string, password: string) => {
    const { account, identifier } = resolveDemoLogin(email);
    if (!account || !password) return null;
    const { token, user, expiresAt: expiry } = await createDemoSession(
      identifier, password, AbortSignal.timeout(10000),
    );
    const expiresAt = Date.parse(expiry);
    if (user.role !== account.role || user.bankId !== account.bankId || !(expiresAt > Date.now())) return null;
    revision.current += 1;

    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ email: account.email, token }));
    } catch {
      // Keep the session active in memory when the browser blocks storage.
    }
    setSession({ account, token, expiresAt });
    setIsReady(true);
    return account;
  }, []);

  const signOut = React.useCallback(async () => {
    if (session) await revokeDemoSession(session.token);
    clearSession();
  }, [session, clearSession]);

  const value = React.useMemo(
    () => ({
      account: session?.account ?? DEMO_ACCOUNTS[0],
      token: session?.token ?? null,
      apiConnected: Boolean(session?.token),
      isReady,
      isSignedIn: session !== null,
      signIn,
      signOut,
    }),
    [session, isReady, signIn, signOut]
  );

  return (
    <DemoSessionContext.Provider value={value}>
      {children}
    </DemoSessionContext.Provider>
  );
}

export function useDemoSession(): DemoSessionContextValue {
  const ctx = React.useContext(DemoSessionContext);
  if (!ctx) {
    throw new Error("useDemoSession must be used inside DemoSessionProvider");
  }
  return ctx;
}
