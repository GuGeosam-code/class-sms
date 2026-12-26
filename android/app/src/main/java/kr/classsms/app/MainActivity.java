package kr.classsms.app;

import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private long lastBackPressMs = 0L;
    public static volatile String pendingDeepLink = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeSmsPlugin.class);
        super.onCreate(savedInstanceState);

        handleDeepLinkIntent(getIntent());

        // Android 15+ (targetSdk 35/36) enforces edge-to-edge by default.
        // Apply exact system bar, display cutout & IME insets as native padding.
        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(Color.parseColor("#F7F3EB"));
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (v, windowInsets) -> {
                Insets sys = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                int bottom = Math.max(sys.bottom, ime.bottom);
                v.setPadding(sys.left, sys.top, sys.right, bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(contentView);
        }

        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(true);
            controller.setAppearanceLightNavigationBars(true);
        }

        // Handle Android hardware/gesture Back button gracefully instead of instant exit
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    finish();
                    return;
                }
                webView.evaluateJavascript(
                    "(window.__handleAndroidBack ? window.__handleAndroidBack() : 'exit')",
                    result -> {
                        if (result != null && result.contains("handled")) {
                            return;
                        }
                        long now = System.currentTimeMillis();
                        if (now - lastBackPressMs < 2000L) {
                            finish();
                        } else {
                            lastBackPressMs = now;
                            Toast.makeText(
                                MainActivity.this,
                                "한 번 더 누르면 앱이 종료됩니다.",
                                Toast.LENGTH_SHORT
                            ).show();
                        }
                    }
                );
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleDeepLinkIntent(intent);
    }

    private void handleDeepLinkIntent(Intent intent) {
        if (intent == null) return;
        if (!Intent.ACTION_VIEW.equals(intent.getAction())) return;
        Uri uri = intent.getData();
        if (uri == null || !"classsms".equalsIgnoreCase(uri.getScheme())) return;

        // OAuth completion deep link simply brings the app back to the foreground
        if ("oauth-done".equalsIgnoreCase(uri.getHost())) {
            return;
        }

        String url = uri.toString();
        pendingDeepLink = url;

        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null) {
            String js = "(window.__handleDeepLink && window.__handleDeepLink("
                + JSONObject.quote(url) + "))";
            webView.post(() -> webView.evaluateJavascript(js, null));
        }
    }
}
