import { createContext, useContext, useEffect, type ReactNode } from "react";
import { useMutation, useQuery, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { navigate } from "wouter/use-browser-location";
import type { LoginData, MoveRequest, RegisterData, Sent, SessionUser } from "@shared/schema";
import { uploadAvatar } from "@/lib/avatars";
import { apiRequest, nullOn, queryClient } from "@/lib/queryClient";
import { deviceEndpoint, resumeNotifications } from "@/lib/notifications";
import { notice } from "@/lib/notice";
import { returnTo } from "@/lib/return-to";

type Me = Sent<SessionUser>;

interface AuthContextType {
  user: Me | null;
  userQuery: UseQueryResult<Me | null>;
  loginMutation: UseMutationResult<Me, Error, LoginData>;
  registerMutation: UseMutationResult<{ user: Me; photoFailed: boolean }, Error, RegisterData & { photo: Blob | null }>;
  logoutMutation: UseMutationResult<void, Error, void>;
  resetMutation: UseMutationResult<Me, Error, { token: string; password: string }>;
  deleteMutation: UseMutationResult<unknown, Error, { password: string } & MoveRequest>;
}

const AuthContext = createContext<AuthContextType | null>(null);

const queryKey = ["/api/user"];
export const deleteAccountKey = ["delete-account"];

/** Drops everything loaded for the person before, however the change came about. */
function forgetPrevious(next: Me | null) {
  if (queryClient.getQueryData<Me | null>(queryKey)?.id === next?.id) return;
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== queryKey[0] });
}

function changeUser(user: Me | null, path: string) {
  forgetPrevious(user);
  queryClient.setQueryData(queryKey, user);
  navigate(path, { replace: true });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const userQuery = useQuery<Me | null>({
    queryKey,
    queryFn: async (context) => {
      const user = await nullOn(401)(context);
      forgetPrevious(user);
      return user;
    },
  });

  const userId = userQuery.data?.id;
  useEffect(() => {
    if (userId) resumeNotifications(userId).catch(console.error);
  }, [userId]);

  const loginMutation = useMutation({
    mutationFn: async (details: LoginData): Promise<Me> => (await apiRequest("POST", "/api/login", details)).json(),
    onSuccess: (user) => changeUser(user, returnTo("/")),
    meta: { inline: true },
  });

  const registerMutation = useMutation({
    mutationFn: async ({ photo, ...details }: RegisterData & { photo: Blob | null }) => {
      const user: Me = await (await apiRequest("POST", "/api/register", details)).json();
      if (!photo) return { user, photoFailed: false };
      try {
        return { user: (await (await uploadAvatar(photo)).json()) as Me, photoFailed: false };
      } catch {
        // The account exists by now, so carry on without the photo.
        return { user, photoFailed: true };
      }
    },
    onSuccess: ({ user, photoFailed }) => {
      changeUser(user, returnTo("/onboarding"));
      if (photoFailed) notice.show("Your account is ready, but the photo could not be saved. You can add one in Settings.");
    },
    meta: { inline: true },
  });

  const logoutMutation = useMutation({
    mutationFn: async () => {
      // The server stops sending to this device, so the next person here does not see your notifications.
      await apiRequest("POST", "/api/logout", { endpoint: await deviceEndpoint() });
    },
    onSuccess: () => changeUser(null, "/"),
  });

  const resetMutation = useMutation({
    mutationFn: async (details: { token: string; password: string }): Promise<Me> =>
      (await apiRequest("POST", "/api/reset-password", { ...details, endpoint: await deviceEndpoint() })).json(),
    onSuccess: (user) => {
      changeUser(user, "/");
      // The server forgot every device, this one too. Nothing else asks again when it was the same person all along.
      resumeNotifications(user.id).catch(console.error);
    },
    meta: { inline: true },
  });

  const deleteMutation = useMutation({
    mutationKey: deleteAccountKey,
    mutationFn: (details: { password: string } & MoveRequest) => apiRequest("DELETE", "/api/user", details),
    onSuccess: () => changeUser(null, "/"),
    meta: { inline: true },
  });

  const value = { user: userQuery.data ?? null, userQuery, loginMutation, registerMutation, logoutMutation, resetMutation, deleteMutation };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
}
