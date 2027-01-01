package io.github.cappalpha;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class AuthVault {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final int NONCE_BYTES = 12;
    private static final int TOKEN_BYTES = 43;
    private static final int TAG_BYTES = 16;
    private final AtomicFile file;
    private final String alias;
    private final byte[] origin;

    enum Phase {
        READY((byte) 0),
        SPENT((byte) 1),
        LOGOUT_PENDING((byte) 2);

        private final byte code;

        Phase(byte code) {
            this.code = code;
        }

        static Phase decode(byte code) throws IOException {
            for (Phase phase : values()) {
                if (phase.code == code) return phase;
            }
            throw new IOException();
        }
    }

    record Entry(String token, Phase phase) {}

    AuthVault(Context context, String origin) throws Exception {
        this.origin = origin.getBytes(StandardCharsets.UTF_8);
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(this.origin);
        alias = "catalog-auth-" + Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
        file = new AtomicFile(new File(context.getNoBackupFilesDir(), alias));
    }

    static boolean isToken(String value) {
        return value.matches("[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]");
    }

    Entry read() throws Exception {
        try {
            return readEntry();
        } catch (Exception unreadable) {
            // The refresh secret cannot be recovered after loss of its key.
            clear();
            keyStore().deleteEntry(alias);
            throw unreadable;
        }
    }

    boolean hasPendingLogout() throws Exception {
        Entry entry = readEntry();
        return entry != null && entry.phase() == Phase.LOGOUT_PENDING;
    }

    private Entry readEntry() throws Exception {
        if (!exists()) return null;

        byte[] data = file.readFully();
        if (data.length != NONCE_BYTES + 1 + TOKEN_BYTES + TAG_BYTES) throw new IOException();
        SecretKey key = getKey(false);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(8 * TAG_BYTES, data, 0, NONCE_BYTES));
        cipher.updateAAD(origin);
        byte[] plain = cipher.doFinal(data, NONCE_BYTES, data.length - NONCE_BYTES);
        String token = new String(plain, 1, TOKEN_BYTES, StandardCharsets.US_ASCII);
        if (!isToken(token)) throw new IOException();
        return new Entry(token, Phase.decode(plain[0]));
    }

    void write(Entry entry) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getKey(true));
        cipher.updateAAD(origin);
        byte[] plain = new byte[1 + TOKEN_BYTES];
        plain[0] = entry.phase().code;
        System.arraycopy(entry.token().getBytes(StandardCharsets.US_ASCII), 0, plain, 1, TOKEN_BYTES);
        byte[] nonce = cipher.getIV();
        if (nonce.length != NONCE_BYTES) throw new IOException();
        byte[] ciphertext = cipher.doFinal(plain);
        byte[] data = Arrays.copyOf(nonce, nonce.length + ciphertext.length);
        System.arraycopy(ciphertext, 0, data, nonce.length, ciphertext.length);

        FileOutputStream stream = file.startWrite();
        try {
            stream.write(data);
            stream.getFD().sync();
            file.finishWrite(stream);
        } catch (IOException failure) {
            file.failWrite(stream);
            throw failure;
        }
        if (!Arrays.equals(file.readFully(), data)) throw new IOException();
    }

    void clear() throws IOException {
        file.delete();
        if (exists()) throw new IOException();
    }

    private boolean exists() {
        File base = file.getBaseFile();
        return base.exists() || new File(base.getPath() + ".bak").exists();
    }

    private SecretKey getKey(boolean create) throws Exception {
        var storedKey = keyStore().getKey(alias, null);
        if (storedKey instanceof SecretKey key) return key;
        if (!create) throw new IOException();

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build());
        return generator.generateKey();
    }

    private static KeyStore keyStore() throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        return store;
    }
}
