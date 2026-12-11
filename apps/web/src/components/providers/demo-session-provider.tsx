"use client";

import * as React from "react";
import {
  DEMO_ACCOUNTS,
  requestDemoToken,
  type DemoAccount,
} from "@/lib/demo-accounts";

interface DemoSessionContextValue {
  account: DemoAccount;
  token: string | null;
  apiConnected: boolean;
  isReady: boolean;
  isSwitching: boolean;
  switchAccount: (email: string) => Promise<void>;
}

const DemoSessionContext = React.createContext<DemoSessionContextValue | null>(
  null
);

const STORAGE_KEY = "satim_demo_account_email";

export function DemoSessionProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [account, setAccount] = React.useState<DemoAccount>(DEMO_ACCOUNTS[0]);
  const [token, setToken] = React.useState<string | null>(null);
  const [apiConnected, setApiConnected] = React.useState(false);
  const [isSwitching, setIsSwitching] = React.useState(false);
  const [isReady, setIsReady] = React.useState(false);

  const authenticate = React.useCallback(async (target: DemoAccount) => {
    setIsSwitching(true);
    setAccount(target);
    setToken(null);
    setApiConnected(false);

    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, target.email);
    }

    if (process.env.NEXT_PUBLIC_DATA_SOURCE !== "api") {
      setIsSwitching(false);
      return;
    }

    try {
      setToken(await requestDemoToken(target.email));
      setApiConnected(true);
    } catch {
      // Graceful fallback so the frontend shell remains usable even if API is stopped.
      setToken(null);
      setApiConnected(false);
    } finally {
      setIsSwitching(false);
    }
  }, []);

  React.useEffect(() => {
    const savedEmail =
      typeof window !== "undefined"
        ? window.localStorage.getItem(STORAGE_KEY)
        : null;
    const initial =
      DEMO_ACCOUNTS.find((a) => a.email === savedEmail) ?? DEMO_ACCOUNTS[0];
    void authenticate(initial);
    setIsReady(true);
  }, [authenticate]);

  const switchAccount = React.useCallback(
    async (email: string) => {
      const target =
        DEMO_ACCOUNTS.find((a) => a.email === email) ?? DEMO_ACCOUNTS[0];
      await authenticate(target);
    },
    [authenticate]
  );

  const value = React.useMemo(
    () => ({
      account,
      token,
      apiConnected,
      isReady,
      isSwitching,
      switchAccount,
    }),
    [account, token, apiConnected, isReady, isSwitching, switchAccount]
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
