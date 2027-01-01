package io.github.cappalpha;

import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "CatalogCart")
public final class CatalogCartPlugin extends Plugin {
    private CartDatabase cart;

    @Override
    public void load() {
        Context context = getContext();
        cart = new CartDatabase(
            context,
            "catalog-cart.sqlite",
            context.getSharedPreferences("CapacitorStorage", Context.MODE_PRIVATE)
        );
    }

    @PluginMethod
    public void get(PluginCall call) {
        try {
            String value = cart.read();
            call.resolve(new JSObject().put("value", value == null ? JSObject.NULL : value));
        } catch (RuntimeException error) {
            call.reject("Cart storage could not be read");
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String value = call.getString("value");
        if (value == null) {
            call.reject("Cart value is required");
            return;
        }

        try {
            cart.write(value);
            call.resolve();
        } catch (RuntimeException error) {
            call.reject("Cart storage could not be written");
        }
    }

    @Override
    protected void handleOnDestroy() {
        bridge.execute(cart::close);
    }
}
