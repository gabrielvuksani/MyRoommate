import { createContext, useContext, useEffect, type ReactNode } from "react";
import { notifyManager, useMutation, useQuery, type UseMutationResult, type UseQueryResult } from "@tanstack/react-query";
import { navigate } from "wouter/use-browser-location";
import type { DeleteAccountRequest, LoginData, RegisterData, Sent, SessionUser } from "@shared/schema";
import { uploadAvatar } from "@/lib/avatars";
import { apiRequest, nullOn, queryClient } from "@/lib/queryClient";
import { deviceEndpoint, resumeNotifications } from "@/lib/notifications";
import { notice } from "@/lib/notice";
import { returnTo } from "@/lib/return-to";

type Me = Sent<SessionUser>;

interface AuthContextType {
  user: Me | null;
  userQuery: UseQueryResult<Me | null>;
  logoutMutation: UseMutationResult<void, Error, void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

const queryKey = ["/api/user"];
export const deleteAccountKey = ["delete-account"];

/** Drops everything loaded for the person before, and what was said to them, however the change came about. */
function forgetPrevious(next: Me | null) {
  if (queryClient.getQueryData<Me | null>(queryKey)?.id === next?.id) return;
  notice.personChanged();
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== queryKey[0] });
}

/** Shows the page at path to someone else, with a note if there is something to say. */
function changeUser(user: Me | null, path: string, note?: string) {
  forgetPrevious(user);
  // All at once. A page that has heard of only one of the two would send them somewhere else first.
  notifyManager.batch(() => {
    queryClient.setQueryData(queryKey, user);
    notifyManager.schedule(() => {
      navigate(path, { replace: true });
      if (note) notice.show(note);
    });
  });
}

/** Everything here but signing out belongs to the page that asks, so what went wrong there goes with it. */
export const useLogin = () =>
  useMutation({
    mutationFn: async (details: LoginData): Promise<Me> => (await apiRequest("POST", "/api/login", details)).json(),
    onSuccess: (user) => changeUser(user, returnTo("/")),
    meta: { inline: true },
  });

export const useRegister = () =>
  useMutation({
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
    onSuccess: ({ user, photoFailed }) =>
      changeUser(
        user,
        returnTo("/onboarding"),
        photoFailed ? "Your account is ready, but the photo could not be saved. You can add one in Settings." : undefined,
      ),
    meta: { inline: true },
  });

export const usePasswordReset = () =>
  useMutation({
    mutationFn: async (details: { token: string; password: string }): Promise<Me> =>
      (await apiRequest("POST", "/api/reset-password", { ...details, endpoint: await deviceEndpoint() })).json(),
    onSuccess: (user) => {
      changeUser(user, "/");
      // The server forgot every device, this one too. Nothing else asks again when it was the same person all along.
      resumeNotifications(user.id).catch(console.error);
    },
    meta: { inline: true },
  });

export const useDeleteAccount = () =>
  useMutation({
    mutationKey: deleteAccountKey,
    mutationFn: (details: DeleteAccountRequest) => apiRequest("DELETE", "/api/user", details),
    onSuccess: () => changeUser(null, "/"),
    meta: { inline: true },
  });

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

  const logoutMutation = useMutation({
    mutationFn: async () => {
      // The server stops sending to this device, so the next person here does not see your notifications.
      await apiRequest("POST", "/api/logout", { endpoint: await deviceEndpoint() });
    },
    onSuccess: () => changeUser(null, "/"),
  });

  const value = { user: userQuery.data ?? null, userQuery, logoutMutation };
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
}
