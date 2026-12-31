package io.github.cappalpha;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.UUID;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class AuthVaultTest {
    private static final String TOKEN = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

    private Context context;
    private String origin;
    private AuthVault vault;

    @Before
    public void setUp() throws Exception {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        origin = "https://" + UUID.randomUUID() + ".invalid";
        vault = new AuthVault(context, origin);
    }

    @After
    public void tearDown() throws Exception {
        vault.clear();
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(origin.getBytes(StandardCharsets.UTF_8));
        String alias = "catalog-auth-" + Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        keyStore.deleteEntry(alias);
    }

    @Test
    public void readsLegacyReadyAndSpentPhaseCodes() throws Exception {
        assertEquals(AuthVault.Phase.READY, AuthVault.Phase.decode((byte) 0));
        assertEquals(AuthVault.Phase.SPENT, AuthVault.Phase.decode((byte) 1));
    }

    @Test
    public void retainsLogoutIntentOnReopenUntilTheVaultIsCleared() throws Exception {
        vault.write(new AuthVault.Entry(TOKEN, AuthVault.Phase.READY));
        assertFalse(vault.hasPendingLogout());
        var pending = new AuthVault.Entry(TOKEN, AuthVault.Phase.LOGOUT_PENDING);
        vault.write(pending);

        var reopened = new AuthVault(context, origin);
        assertTrue(reopened.hasPendingLogout());
        assertEquals(pending, reopened.read());

        vault.clear();
        assertFalse(reopened.hasPendingLogout());
        assertNull(reopened.read());
    }
}
