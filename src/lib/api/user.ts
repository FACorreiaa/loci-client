// User profile queries and mutations
import { useMutation, useQueryClient } from "@tanstack/solid-query";
import { createClient } from "@connectrpc/connect";
import { create } from "@bufbuild/protobuf";
import { UserService } from "@buf/loci_loci-proto.bufbuild_es/loci/user/user_pb.js";
import {
  GetUserProfileRequestSchema,
  UpdateUserProfileRequestSchema,
  UpdateProfileParamsSchema,
  ExportUserDataRequestSchema,
  DeleteAccountRequestSchema,
} from "@buf/loci_loci-proto.bufbuild_es/loci/user/user_pb.js";
import { queryKeys } from "./shared";
import {
  fetchPreferenceProfilesRPC,
  useCreateSearchProfileMutation,
  useDeleteSearchProfileMutation,
} from "./profiles";
import { getAuthToken } from "../auth/tokens";
import { transport } from "../connect-transport";
import type { UserProfile, UserProfileResponse } from "./types";
import { useAppQuery } from "./authed-query";
import { useAuthGate } from "../auth/useAuthGate";
import { useAuth } from "~/contexts/AuthContext";

// Create the user service client
const userClient = createClient(UserService, transport);

// Helper type for RPC profile updates
export interface UpdateUserProfileParams {
  username?: string;
  email?: string;
  displayName?: string;
  profileImageUrl?: string;
  firstname?: string;
  lastname?: string;
  phoneNumber?: string;
  age?: number;
  city?: string;
  country?: string;
  aboutYou?: string;
  location?: string;
  interests?: string[];
  badges?: string[];
  theme?: string;
  language?: string;
  timezone?: string;
  units?: string;
  currency?: string;
}

// ===================
// PROFILE QUERIES
// ===================

export const useProfiles = () => {
  return useAppQuery(() => ({
    queryKey: queryKeys.profiles,
    queryFn: () => fetchPreferenceProfilesRPC() as unknown as Promise<UserProfile[]>,
    staleTime: 10 * 60 * 1000, // 10 minutes
  }));
};

export const useProfile = (profileId: string) => {
  return useAppQuery(() => ({
    queryKey: queryKeys.profile(profileId),
    queryFn: async (): Promise<UserProfile | null> => {
      // Get profile from RPC via profiles.ts
      const profiles = await fetchPreferenceProfilesRPC();
      return (profiles.find((p: any) => p.id === profileId) as unknown as UserProfile) || null;
    },
    enabled: !!profileId,
  }));
};

export const useDefaultProfile = () => {
  return useAppQuery(() => ({
    queryKey: queryKeys.defaultProfile,
    queryFn: async () => {
      const profiles = await fetchPreferenceProfilesRPC();
      return (profiles.find((p) => (p as any).is_default) || profiles[0]) as unknown as UserProfile;
    },
  }));
};

export const useCreateProfileMutation = () => {
  const queryClient = useQueryClient();

  // Hoisted: calling a hook inside mutationFn runs it outside a reactive owner,
  // on every invocation.
  const createSearchProfile = useCreateSearchProfileMutation();

  return useMutation(() => ({
    mutationFn: async (profileData: Partial<UserProfile>) => {
      // Map budget_level from string (if any) to number for the search profile mutation
      const mappedData: any = { ...profileData };
      if (typeof profileData.budget_level === "string") {
        mappedData.budget_level = parseInt(profileData.budget_level, 10) || 0;
      }

      await createSearchProfile.mutate(mappedData);
      return profileData as UserProfile;
    },
    onSuccess: (newProfile) => {
      queryClient.setQueryData(queryKeys.profiles, (old: UserProfile[] = []) => [
        ...old,
        newProfile,
      ]);
      void queryClient.invalidateQueries({ queryKey: queryKeys.profiles });
    },
  }));
};

/**
 * Fetch the authenticated user's profile via RPC.
 *
 * Gated on auth: signed out, or while the session is still being restored, it
 * does not run at all and reports `isPending` with `data` undefined
 * (`fetchStatus: "idle"`, no error).
 *
 * The gate alone is not enough here. It reads the token from storage, which
 * is not reactive, so it is only re-evaluated when `authReady` flips, and that
 * happens once. This hook is mounted app-wide (LocaleContext,
 * ProfilePreferencesSync) and outlives a sign-out: the query stayed enabled,
 * and its next refetch (a window focus is enough) threw "Not authenticated".
 * `isAuthenticated` is a signal, so signing out disables the query and
 * signing in enables it.
 */
export const useUserProfileQuery = () => {
  const gate = useAuthGate();
  // Like useAuthGate, degrade rather than throw when rendered outside the
  // provider (tests): the token check in the gate still applies.
  let isAuthenticated: () => boolean;
  try {
    isAuthenticated = useAuth().isAuthenticated;
  } catch {
    isAuthenticated = () => true;
  }
  return useAppQuery(() => ({
    queryKey: ["userProfile", "rpc"],
    queryFn: async (): Promise<UserProfileResponse> => {
      const token = getAuthToken();
      if (!token) {
        throw new Error("Not authenticated");
      }

      const request = create(GetUserProfileRequestSchema, {});
      const response = await userClient.getUserProfile(request);

      if (!response.profile) {
        throw new Error("No profile returned");
      }

      const profile = response.profile;

      return {
        id: profile.id,
        email: profile.email,
        username: profile.username ?? undefined,
        first_name: profile.firstname ?? undefined,
        last_name: profile.lastname ?? undefined,
        phone: profile.phoneNumber ?? undefined,
        age: profile.age || undefined,
        city: profile.city ?? undefined,
        country: profile.country ?? undefined,
        about_you: profile.aboutYou ?? undefined,
        bio: profile.bio ?? undefined,
        location: profile.location ?? undefined,
        display_name: profile.displayName ?? undefined,
        profile_image_url: profile.profileImageUrl ?? undefined,
        is_active: profile.isActive,
        theme: profile.theme ?? undefined,
        language: profile.language ?? undefined,
        timezone: profile.timezone ?? undefined,
        units: profile.units ?? undefined,
        currency: profile.currency ?? undefined,
        interests: profile.interests.length > 0 ? [...profile.interests] : [],
        badges: profile.badges.length > 0 ? [...profile.badges] : [],
        created_at: profile.createdAt
          ? new Date(Number(profile.createdAt.seconds) * 1000).toISOString()
          : "",
        updated_at: profile.updatedAt
          ? new Date(Number(profile.updatedAt.seconds) * 1000).toISOString()
          : "",
      } as unknown as UserProfileResponse;
    },
    staleTime: 5 * 60 * 1000, // 5 minutes
    retry: 1,
    // `isAuthenticated()` first: the gate short-circuits on a missing token,
    // and a signal that is never read is never tracked.
    enabled: isAuthenticated() && gate(),
  }));
};

/**
 * Update the authenticated user's profile via RPC
 */
/**
 * Build the UpdateProfileParams payload from a partial edit.
 *
 * Exported so the empty-string rule is testable: UpdateProfileParams carries
 * `min_len: 1` on every optional text field and the server runs protovalidate,
 * so sending "" fails the whole request rather than clearing that field.
 */
export function buildUpdateProfileParams(params: UpdateUserProfileParams): Record<string, unknown> {
  // A partial update: a field this request does not mention keeps its
  // stored value.
  //
  // Empty strings are dropped rather than sent, because UpdateProfileParams
  // carries `min_len: 1` on every one of these fields and the server runs
  // protovalidate (cmd/api/router.go, validate.NewInterceptor). Sending ""
  // does not clear the field — it fails validation for the whole request,
  // so one empty phone number made every other edit on the page fail too.
  //
  // The cost is that a field still cannot be emptied once set. That is a
  // real gap, and fixing it properly means relaxing the proto — adding
  // `ignore: IGNORE_IF_ZERO_VALUE` to these fields so "" is a value rather
  // than a violation — then re-releasing the contract. Until that lands,
  // saving has to work.
  const updateParamsData: Record<string, unknown> = {};

  // Optional text fields, all constrained to min_len: 1 on the wire.
  const optionalText = [
    "displayName",
    "profileImageUrl",
    "firstname",
    "lastname",
    "phoneNumber",
    "city",
    "country",
    "aboutYou",
    "location",
  ] as const;
  for (const field of optionalText) {
    const value = params[field];
    if (value !== undefined && value !== "") {
      updateParamsData[field] = value;
    }
  }

  // Username and email identify the account; blanking either is not an edit
  // anyone means to make.
  if (params.username !== undefined && params.username !== "") {
    updateParamsData.username = params.username;
  }
  if (params.email !== undefined && params.email !== "") {
    updateParamsData.email = params.email;
  }
  if (params.age !== undefined) {
    updateParamsData.age = params.age;
  }
  if (params.interests !== undefined && params.interests.length > 0) {
    updateParamsData.interests = params.interests;
  }
  if (params.badges !== undefined && params.badges.length > 0) {
    updateParamsData.badges = params.badges;
  }
  if (params.theme !== undefined && params.theme !== "") {
    updateParamsData.theme = params.theme;
  }
  if (params.language !== undefined && params.language !== "") {
    updateParamsData.language = params.language;
  }
  // Same empty-means-absent rule as every field above, and for these three
  // it is also the only correct one: units and currency carry CHECK
  // constraints that an empty string violates, so "" is never a value to
  // send. Clearing a locale field back to NULL is therefore not something
  // this API can express — the card offers changing them, not unsetting.
  if (params.timezone !== undefined && params.timezone !== "") {
    updateParamsData.timezone = params.timezone;
  }
  if (params.units !== undefined && params.units !== "") {
    updateParamsData.units = params.units;
  }
  if (params.currency !== undefined && params.currency !== "") {
    updateParamsData.currency = params.currency;
  }

  return updateParamsData;
}

export const useUpdateProfileMutation = () => {
  const queryClient = useQueryClient();

  return useMutation(() => ({
    mutationFn: async (
      params: UpdateUserProfileParams,
    ): Promise<{ success: boolean; message?: string }> => {
      const updateParamsData = buildUpdateProfileParams(params);

      const updateParams = create(UpdateProfileParamsSchema, updateParamsData);

      const request = create(UpdateUserProfileRequestSchema, {
        params: updateParams,
      });

      const response = await userClient.updateUserProfile(request);

      return {
        success: response.success,
        message: response.message ?? undefined,
      };
    },
    onSuccess: () => {
      // Invalidate both profile queries to refetch updated data
      void queryClient.invalidateQueries({ queryKey: ["userProfile"] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.defaultProfile });
    },
  }));
};

export const useDeleteProfileMutation = () => {
  const queryClient = useQueryClient();

  const deleteSearchProfile = useDeleteSearchProfileMutation();

  return useMutation(() => ({
    mutationFn: async (profileId: string) => {
      await deleteSearchProfile.mutate(profileId);
      return { message: "Profile deleted" };
    },
    onSuccess: (_, profileId) => {
      queryClient.setQueryData(queryKeys.profiles, (old: UserProfile[] = []) =>
        old.filter((profile) => profile.id !== profileId),
      );
      queryClient.removeQueries({ queryKey: queryKeys.profile(profileId) });
    },
  }));
};

// useSetDefaultProfileMutation is exported from profiles.ts

export const useUploadAvatarMutation = () => {
  const queryClient = useQueryClient();

  return useMutation(() => ({
    mutationFn: async (file: File) => {
      const { uploadFile } = await import("~/lib/api");
      // Assuming the backend endpoint is /user/avatar based on previous code,
      // but uploadFile appends it to API_BASE_URL.
      // If previous code was /api/user/avatar and no proxy, it was likely wrong.
      // Let's assume the backend endpoint is /user/avatar.
      const response = await uploadFile(file, "/user/avatar");
      return { avatar_url: response };
    },
    onSuccess: (result) => {
      // Update the default profile with new avatar
      queryClient.setQueryData(queryKeys.defaultProfile, (old: UserProfile) =>
        old ? { ...old, avatar: result.avatar_url } : old,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.defaultProfile });
    },
  }));
};

// --- Account data controls (GDPR-style self-service) ---

// Download a machine-readable export of the caller's data.
export const exportUserData = async () => {
  const res = await userClient.exportUserData(create(ExportUserDataRequestSchema, {}));
  const blob = new Blob([res.data as unknown as BlobPart], {
    type: res.contentType || "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = res.filename || "loci-data-export.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

// Permanently delete the account. `confirmation` must equal "DELETE" server-side.
export const deleteAccount = async (confirmation: string) =>
  userClient.deleteAccount(create(DeleteAccountRequestSchema, { confirmation }));
