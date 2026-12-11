"use client";

import * as React from "react";
import {
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
  requestDemoToken,
  type DemoAccount,
} from "@/lib/demo-accounts";

interface DemoSessionContextValue {
  account: DemoAccount;
  token: string | null;
  apiConnected: boolean;
  isReady: boolean;
  isSignedIn: boolean;
  signIn: (email: string, password: string) => Promise<DemoAccount | null>;
}

const DemoSessionContext = React.createContext<DemoSessionContextValue | null>(
  null
);

const STORAGE_KEY = "satim_demo_session";
const USE_API = process.env.NEXT_PUBLIC_DATA_SOURCE === "api";

interface DemoSession {
  account: DemoAccount;
  token: string | null;
}

export function DemoSessionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [session, setSession] = React.useState<DemoSession | null>(null);
  const [isReady, setIsReady] = React.useState(false);

  React.useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(STORAGE_KEY);
      if (!saved) return;
      const { email, token } = JSON.parse(saved) as { email?: unknown; token?: unknown };
      const account = DEMO_ACCOUNTS.find((item) => item.email === email);
      const apiToken = typeof token === "string" && token ? token : null;
      if (account && (!USE_API || apiToken)) {
        setSession({ account, token: USE_API ? apiToken : null });
      }
    } catch {
      // Browser storage is optional for the demo session.
    } finally {
      setIsReady(true);
    }
  }, []);

  const signIn = React.useCallback(async (email: string, password: string) => {
    const account = DEMO_ACCOUNTS.find((item) => item.email === email.trim().toLowerCase());
    if (!account || !password || (!USE_API && password !== DEMO_PASSWORD)) return null;

    let token: string | null = null;
    if (USE_API) {
      try {
        token = await requestDemoToken(account.email, AbortSignal.timeout(10000), password);
      } catch {
        return null;
      }
    }

    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ email: account.email, token }));
    } catch {
      // Keep the session active in memory when the browser blocks storage.
    }
    setSession({ account, token });
    return account;
  }, []);

  const value = React.useMemo(
    () => ({
      account: session?.account ?? DEMO_ACCOUNTS[0],
      token: session?.token ?? null,
      apiConnected: Boolean(session?.token),
      isReady,
      isSignedIn: session !== null,
      signIn,
    }),
    [session, isReady, signIn]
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
