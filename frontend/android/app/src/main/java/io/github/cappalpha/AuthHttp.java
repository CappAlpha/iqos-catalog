package io.github.cappalpha;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.CookieHandler;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

final class AuthHttp {
    private static final int MAX_RESPONSE_BYTES = 16 * 1024;
    private final URI origin;

    record Response(int status, JSONObject body) {}

    AuthHttp(String configuredOrigin, String callerOrigin) {
        origin = parseOrigin(configuredOrigin);
        if (!configuredOrigin.equals(callerOrigin)) throw new IllegalArgumentException();
    }

    static void excludeCookies(String configuredOrigin) {
        URI origin = parseOrigin(configuredOrigin);
        CookieHandler.setDefault(new AuthCookieHandler(origin, CookieHandler.getDefault()));
    }

    private static URI parseOrigin(String value) {
        URI origin = URI.create(value);
        if (
            !"https".equals(origin.getScheme()) || origin.getHost() == null ||
            origin.getUserInfo() != null || origin.getQuery() != null ||
            origin.getFragment() != null || !origin.getPath().isEmpty()
        ) throw new IllegalArgumentException();
        return origin;
    }

    Response post(String action, JSONObject payload) throws Exception {
        URI endpoint = origin.resolve("/api/auth/native/" + action);
        if (!(CookieHandler.getDefault() instanceof AuthCookieHandler handler) || !handler.excludes(endpoint)) {
            throw new IOException();
        }
        HttpsURLConnection connection = (HttpsURLConnection) endpoint.toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(8_000);
            connection.setReadTimeout(8_000);
            connection.setUseCaches(false);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Accept", "application/json");
            connection.setDoOutput(true);

            byte[] data = payload.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(data.length);
            try (var output = connection.getOutputStream()) {
                output.write(data);
            }

            int status = connection.getResponseCode();
            if (status == 204) return new Response(status, new JSONObject());
            try (InputStream input = status >= 400 ? connection.getErrorStream() : connection.getInputStream()) {
                if (input == null || status < 200 || (status >= 300 && status < 400)) throw new IOException();
                var bytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[1024];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (bytes.size() + count > MAX_RESPONSE_BYTES) throw new IOException();
                    bytes.write(buffer, 0, count);
                }
                return new Response(status, new JSONObject(new String(bytes.toByteArray(), StandardCharsets.UTF_8)));
            }
        } finally {
            connection.disconnect();
        }
    }

    private static final class AuthCookieHandler extends CookieHandler {
        private final URI origin;
        private final CookieHandler delegate;

        AuthCookieHandler(URI origin, CookieHandler delegate) {
            this.origin = origin;
            this.delegate = delegate;
        }

        boolean excludes(URI uri) {
            int port = uri.getPort() == 443 ? -1 : uri.getPort();
            return origin.getScheme().equalsIgnoreCase(uri.getScheme()) &&
                origin.getHost().equalsIgnoreCase(uri.getHost()) &&
                origin.getPort() == port && uri.getPath().startsWith("/api/auth/native/");
        }

        @Override
        public Map<String, List<String>> get(URI uri, Map<String, List<String>> headers) throws IOException {
            return excludes(uri) || delegate == null ? Collections.emptyMap() : delegate.get(uri, headers);
        }

        @Override
        public void put(URI uri, Map<String, List<String>> headers) throws IOException {
            if (!excludes(uri) && delegate != null) delegate.put(uri, headers);
        }
    }
}
