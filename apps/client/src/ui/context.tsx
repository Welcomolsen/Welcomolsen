import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { User } from "@fordiv/shared";
import type { Store } from "../db/store";
import type { SyncEngine, SyncState } from "../sync/engine";

interface Ctx {
  store: Store;
  sync: SyncEngine;
  user: User;
  isManager: boolean;
  logout: () => void;
  notify: (msg: string, kind?: "ok" | "error") => void;
}

const AppContext = createContext<Ctx | null>(null);

export function AppProvider({ value, children }: { value: Ctx; children: ReactNode }) {
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): Ctx {
  const c = useContext(AppContext);
  if (!c) throw new Error("useApp hors de AppProvider");
  return c;
}

export function useSyncState(sync: SyncEngine): SyncState {
  const [s, setS] = useState(sync.getState());
  useEffect(() => sync.subscribe(setS), [sync]);
  return s;
}

/** Exécute une action et affiche l'erreur éventuelle en notification. */
export function useAction() {
  const { notify } = useApp();
  return useCallback(
    async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
      try {
        const r = await fn();
        if (success) notify(success);
        return r;
      } catch (e) {
        notify((e as Error).message ?? String(e), "error");
        return undefined;
      }
    },
    [notify],
  );
}
