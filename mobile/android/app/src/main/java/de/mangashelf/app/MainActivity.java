package de.mangashelf.app;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.view.ViewGroup;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // a recreated activity or a relaunch from Recents gets the original SEND intent back; it was handled already
        Intent intent = getIntent();
        if (intent != null && Intent.ACTION_SEND.equals(intent.getAction())
                && (savedInstanceState != null || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0)) {
            setIntent(new Intent(Intent.ACTION_MAIN));
        }
        // app-module plugins must be registered before the bridge is built in super.onCreate
        registerPlugin(ShareIntentPlugin.class);
        super.onCreate(savedInstanceState);
        keepWebViewAboveKeyboard();
    }

    /**
     * Android 15 (edge-to-edge) no longer shrinks the window for the keyboard. Capacitor's margins
     * (adjustMarginsForEdgeToEdge) only cover the system bars, so the keyboard would lie over the lower fields and the
     * page would never hear of it. The same margins with the keyboard; older versions still resize the window.
     */
    private void keepWebViewAboveKeyboard() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM || getBridge() == null) return;
        ViewCompat.setOnApplyWindowInsetsListener(getBridge().getWebView(), (view, windowInsets) -> {
            Insets insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime()
            );
            ViewGroup.MarginLayoutParams margins = (ViewGroup.MarginLayoutParams) view.getLayoutParams();
            margins.setMargins(insets.left, insets.top, insets.right, insets.bottom);
            view.setLayoutParams(margins);
            return WindowInsetsCompat.CONSUMED;
        });
    }
}
