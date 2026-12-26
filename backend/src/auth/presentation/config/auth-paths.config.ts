export const AUTH_PREFIX = "/api/auth";
export const AuthChannelPrefixes = { web: "", native: "/native" } as const;
export const CredentialActions = ["register", "login"] as const;
export const RefreshActions = ["refresh", "logout"] as const;

const SessionActions = [...CredentialActions, ...RefreshActions];
const WebPaths = new Set(SessionActions.map((action) => `${AUTH_PREFIX}/${action}`));
const NativePaths = new Set(SessionActions.map((action) => `${AUTH_PREFIX}${AuthChannelPrefixes.native}/${action}`));

export function getAuthPathChannel(url: string) {
    const path = url.split("?", 1)[0] ?? "";
    if (WebPaths.has(path)) return "web";
    if (NativePaths.has(path)) return "native";
    return null;
}
