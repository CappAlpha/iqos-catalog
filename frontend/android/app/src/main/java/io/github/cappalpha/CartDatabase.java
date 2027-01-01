package io.github.cappalpha;

import android.content.Context;
import android.content.SharedPreferences;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteDoneException;
import android.database.sqlite.SQLiteException;
import android.database.sqlite.SQLiteOpenHelper;

final class CartDatabase extends SQLiteOpenHelper {
    private final SharedPreferences legacyPreferences;

    CartDatabase(Context context, String name, SharedPreferences legacyPreferences) {
        // The default corruption handler deletes the database, including unresolved attempts.
        super(context, name, null, 1, database -> {});
        this.legacyPreferences = legacyPreferences;
    }

    @Override
    public void onConfigure(SQLiteDatabase database) {
        database.execSQL("PRAGMA synchronous = EXTRA");
    }

    @Override
    public void onCreate(SQLiteDatabase database) {
        database.execSQL("CREATE TABLE cart (id INTEGER PRIMARY KEY, value TEXT NOT NULL)");
        String legacy = legacyPreferences.getString("iqos_cart", null);
        if (legacy != null) write(database, legacy);
    }

    @Override
    public void onUpgrade(SQLiteDatabase database, int oldVersion, int newVersion) {
        throw new SQLiteException("Unsupported cart database version");
    }

    String read() {
        SQLiteDatabase database = getWritableDatabase();
        try (var query = database.compileStatement("SELECT value FROM cart WHERE id = 1")) {
            return query.simpleQueryForString();
        } catch (SQLiteDoneException missing) {
            return null;
        }
    }

    void write(String value) {
        write(getWritableDatabase(), value);
    }

    private static void write(SQLiteDatabase database, String value) {
        database.execSQL("INSERT OR REPLACE INTO cart (id, value) VALUES (1, ?)", new Object[] { value });
    }
}
