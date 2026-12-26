import { createContext, type ReactNode, useContext } from "react";
import { useAuth, type AppUser, type SessionProblem } from "@/lib/useAuth";

interface AuthContextType {
  user: AppUser | null;
  loading: boolean;
  /** Set while Firebase is signed in but the account could not be loaded. */
  problem: SessionProblem | null;
  retry: () => Promise<void>;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Lets the signed-out /demo workspace supply a fake signed-in user. */
export const DemoAuthProvider = AuthContext.Provider;
export type { AuthContextType };

export function AuthProvider({ children }: { children: ReactNode }) {
  const value = useAuth();
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuthContext() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuthContext must be used within AuthProvider");
  return ctx;
}
