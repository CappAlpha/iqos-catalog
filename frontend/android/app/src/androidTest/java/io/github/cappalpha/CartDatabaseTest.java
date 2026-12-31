package io.github.cappalpha;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.SharedPreferences;
import android.database.sqlite.SQLiteException;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.UUID;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class CartDatabaseTest {
    private static final String PENDING_CART = """
        {"version":2,"stands":{"https://api.example.test":{
          "guest":{"items":[],"attempt":null},
          "owners":{"buyer":{"items":[{"quantity":2}],"attempt":{
            "origin":"https://api.example.test","ownerId":"buyer",
            "request":{"requestId":"053fbbc6-2d13-48ad-b118-cbbca0036361","catalogVersion":"c1_test",
              "items":[{"variantId":"pack","quantity":2}]}}}}}}}
        """;
    private static final String EMPTY_CART = "{\"version\":2,\"stands\":{}}";

    private Context context;
    private String name;
    private SharedPreferences legacy;

    @Before
    public void setUp() {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        name = "cart-test-" + UUID.randomUUID();
        legacy = context.getSharedPreferences(name, Context.MODE_PRIVATE);
    }

    @After
    public void tearDown() {
        context.deleteDatabase(name);
        context.deleteSharedPreferences(name);
    }

    @Test
    public void importsExistingCartAndDoesNotRestoreItAfterCheckout() {
        assertTrue(legacy.edit().putString("iqos_cart", PENDING_CART).commit());

        try (CartDatabase cart = openCart()) {
            assertEquals(PENDING_CART, cart.read());
            cart.write(EMPTY_CART);
        }

        try (CartDatabase reopened = openCart()) {
            assertEquals(EMPTY_CART, reopened.read());
            assertEquals(PENDING_CART, legacy.getString("iqos_cart", null));
        }
    }

    @Test
    public void rejectedWritePreservesTheConfirmedDocumentAfterReopening() {
        try (CartDatabase cart = openCart()) {
            cart.write(PENDING_CART);
            cart.getWritableDatabase().execSQL("""
                CREATE TRIGGER reject_cart BEFORE INSERT ON cart
                BEGIN SELECT RAISE(ABORT, 'cart write failed'); END
                """);

            assertThrows(SQLiteException.class, () -> cart.write(EMPTY_CART));
            assertEquals(PENDING_CART, cart.read());
        }

        try (CartDatabase reopened = openCart()) {
            assertEquals(PENDING_CART, reopened.read());
        }
    }

    private CartDatabase openCart() {
        return new CartDatabase(context, name, legacy);
    }
}
