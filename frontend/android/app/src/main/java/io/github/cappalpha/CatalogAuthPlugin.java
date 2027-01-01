package io.github.cappalpha;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

@CapacitorPlugin(name = "CatalogAuth")
public final class CatalogAuthPlugin extends Plugin {
    private static final ExecutorService AUTH_REQUESTS = Executors.newSingleThreadExecutor();

    @Override
    public void load() {
        try {
            // Capacitor 9 installs its WebView CookieHandler before registering application plugins.
            AuthHttp.excludeCookies(getConfig().getString("apiOrigin", ""));
        } catch (IllegalArgumentException ignored) {
            // Auth requests will fail closed when no HTTPS origin was configured.
        }
    }

    @PluginMethod
    public void exchange(PluginCall call) {
        String action = call.getString("action", "");
        if (
            !"login".equals(action) && !"register".equals(action) && !"refresh".equals(action) &&
            !"logout".equals(action) && !"logout-status".equals(action)
        ) {
            call.reject("Unsupported auth operation", "UNAVAILABLE");
            return;
        }

        String origin = getConfig().getString("apiOrigin", "");
        AuthHttp http;
        try {
            http = new AuthHttp(origin, call.getString("origin", ""));
        } catch (IllegalArgumentException error) {
            call.reject("Auth API is unavailable", "UNAVAILABLE");
            return;
        }

        AUTH_REQUESTS.execute(() -> exchange(call, action, origin, http));
    }

    private void exchange(PluginCall call, String action, String origin, AuthHttp http) {
        AuthVault vault;
        AuthVault.Entry entry;
        try {
            vault = new AuthVault(getContext(), origin);
            if ("logout-status".equals(action)) {
                var body = new JSObject().put("pending", vault.hasPendingLogout());
                call.resolve(new JSObject().put("status", 200).put("body", body));
                return;
            }
            entry = vault.read();
        } catch (Exception error) {
            rejectStorage(call);
            return;
        }
        try {
            switch (action) {
                case "logout" -> logout(call, http, vault, entry);
                case "refresh" -> refresh(call, http, vault, entry);
                default -> issue(call, action, http, vault, entry);
            }
        } catch (Exception error) {
            call.reject("Auth request could not be confirmed", "NETWORK_UNCERTAIN");
        }
    }

    private static void logout(PluginCall call, AuthHttp http, AuthVault vault, AuthVault.Entry entry) throws Exception {
        if (entry == null) {
            call.resolve(new JSObject().put("status", 204));
            return;
        }
        if (entry.phase() != AuthVault.Phase.LOGOUT_PENDING) {
            try {
                vault.write(new AuthVault.Entry(entry.token(), AuthVault.Phase.LOGOUT_PENDING));
            } catch (Exception ignored) {
                // A readable secret can still be revoked when the vault cannot be written.
            }
        }

        var response = revoke(http, entry.token());
        if (response.status() == 204) {
            try {
                vault.clear();
            } catch (IOException ignored) {
                // The server has already revoked the session even if local cleanup fails.
            }
        }
        deliverStatus(call, response);
    }

    private static void refresh(PluginCall call, AuthHttp http, AuthVault vault, AuthVault.Entry entry) throws Exception {
        if (entry == null) {
            resolveError(call, 401, "SESSION_INVALID");
            return;
        }
        if (entry.phase() == AuthVault.Phase.LOGOUT_PENDING) {
            call.reject("Device logout is not confirmed", "LOGOUT_PENDING");
            return;
        }
        if (entry.phase() == AuthVault.Phase.SPENT) {
            rejectStorage(call);
            return;
        }
        if (!markSpent(call, vault, entry)) return;

        var response = http.post("refresh", refreshPayload(entry.token()));
        if (response.status() == 200) {
            saveAndDeliver(call, http, vault, response);
        } else {
            String code = errorCode(response);
            try {
                if (response.status() == 401 && "SESSION_INVALID".equals(code)) {
                    vault.clear();
                } else if (isDefiniteRefusal(response.status(), code)) {
                    vault.write(entry);
                }
            } catch (Exception error) {
                rejectStorage(call);
                return;
            }
            resolveError(call, response.status(), code);
        }
    }

    private static void issue(
        PluginCall call, String action, AuthHttp http, AuthVault vault, AuthVault.Entry entry
    ) throws Exception {
        if (entry != null) {
            // An existing secret can outlive WebView storage. Revoke its session before replacing it.
            if (!markSpent(call, vault, entry)) return;
            var oldSession = revoke(http, entry.token());
            if (oldSession.status() != 204) {
                deliverStatus(call, oldSession);
                return;
            }
            vault.clear();
        }

        String username = call.getString("username", "");
        String password = call.getString("password", "");
        if (username.length() > 32 || password.length() > 256) {
            resolveError(call, 400, "VALIDATION_ERROR");
            return;
        }
        var payload = new JSONObject().put("username", username).put("password", password);
        var response = http.post(action, payload);
        int expected = "register".equals(action) ? 201 : 200;
        if (response.status() == expected) saveAndDeliver(call, http, vault, response);
        else deliverStatus(call, response);
    }

    private static boolean markSpent(PluginCall call, AuthVault vault, AuthVault.Entry entry) {
        if (entry.phase() != AuthVault.Phase.READY) return true;
        try {
            // If the process dies after sending refresh, the old token is usable only for logout.
            vault.write(new AuthVault.Entry(entry.token(), AuthVault.Phase.SPENT));
            return true;
        } catch (Exception error) {
            rejectStorage(call);
            return false;
        }
    }

    private static void saveAndDeliver(PluginCall call, AuthHttp http, AuthVault vault, AuthHttp.Response response)
        throws Exception {
        JSONObject body = response.body();
        String token = body.getString("refreshToken");
        if (!AuthVault.isToken(token)) throw new IOException();
        try {
            JSONObject user = body.getJSONObject("user");
            var publicUser = new JSObject().put("id", user.getString("id")).put("username", user.getString("username"));
            var publicBody = new JSObject()
                .put("user", publicUser)
                .put("accessToken", body.getString("accessToken"))
                .put("tokenType", body.getString("tokenType"))
                .put("expiresIn", body.getInt("expiresIn"));
            vault.write(new AuthVault.Entry(token, AuthVault.Phase.READY));
            call.resolve(new JSObject().put("status", response.status()).put("body", publicBody));
        } catch (Exception failure) {
            try {
                if (revoke(http, token).status() == 204) vault.clear();
            } catch (Exception ignored) {
                // The caller must sign in again even if the API could not confirm revocation.
            }
            rejectStorage(call, response.status() == 201);
        }
    }

    private static JSONObject refreshPayload(String token) throws Exception {
        return new JSONObject().put("refreshToken", token);
    }

    private static AuthHttp.Response revoke(AuthHttp http, String token) throws Exception {
        return http.post("logout", refreshPayload(token));
    }

    private static String errorCode(AuthHttp.Response response) {
        JSONObject error = response.body().optJSONObject("error");
        String code = error == null ? "" : error.optString("code");
        return switch (code) {
            case "SESSION_INVALID", "INVALID_CREDENTIALS", "REGISTRATION_UNAVAILABLE", "VALIDATION_ERROR",
                "RATE_LIMITED", "ORIGIN_FORBIDDEN", "HTTPS_REQUIRED", "DATABASE_UNAVAILABLE", "PAYLOAD_TOO_LARGE" -> code;
            default -> "BAD_RESPONSE";
        };
    }

    private static boolean isDefiniteRefusal(int status, String code) {
        return status == 400 || status == 403 || status == 413 || status == 415 || status == 429 ||
            "DATABASE_UNAVAILABLE".equals(code);
    }

    private static void deliverStatus(PluginCall call, AuthHttp.Response response) {
        if (response.status() == 204) call.resolve(new JSObject().put("status", 204));
        else resolveError(call, response.status(), errorCode(response));
    }

    private static void resolveError(PluginCall call, int status, String code) {
        var body = new JSObject().put("error", new JSObject().put("code", code));
        call.resolve(new JSObject().put("status", status).put("body", body));
    }

    private static void rejectStorage(PluginCall call) {
        rejectStorage(call, false);
    }

    private static void rejectStorage(PluginCall call, boolean registered) {
        call.reject(
            "Secured session storage is unavailable",
            "STORAGE_ERROR",
            registered ? new JSObject().put("registered", true) : null
        );
    }
}
