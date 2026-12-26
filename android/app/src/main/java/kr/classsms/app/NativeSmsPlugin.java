package kr.classsms.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.ContactsContract;
import android.provider.MediaStore;
import android.provider.Settings;
import android.telephony.SmsManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(
    name = "NativeSms",
    permissions = {
        @Permission(
            alias = "sms",
            strings = { Manifest.permission.SEND_SMS }
        ),
        @Permission(
            alias = "phoneState",
            strings = { Manifest.permission.READ_PHONE_STATE }
        ),
        @Permission(
            alias = "contacts",
            strings = { Manifest.permission.READ_CONTACTS }
        )
    }
)
public class NativeSmsPlugin extends Plugin {
    private static final int OAUTH_LOOPBACK_PORT = 48291;
    private static final Object OAUTH_LOCK = new Object();
    private static ServerSocket activeOAuthServer = null;

    @PluginMethod
    public void consumePendingDeepLink(PluginCall call) {
        String url = MainActivity.pendingDeepLink;
        MainActivity.pendingDeepLink = null;
        JSObject ret = new JSObject();
        ret.put("url", url != null ? url : "");
        call.resolve(ret);
    }

    @PluginMethod
    public void startGoogleOAuth(PluginCall call) {
        String clientId = call.getString("clientId", "").trim();
        if (clientId.isEmpty()) {
            call.reject("Google Client ID가 설정되지 않았습니다.");
            return;
        }
        String scope = call.getString(
            "scope",
            "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile"
        );
        String prompt = call.getString("prompt", "select_account");

        new Thread(() -> {
            AtomicBoolean completed = new AtomicBoolean(false);
            ServerSocket server = null;
            try {
                synchronized (OAUTH_LOCK) {
                    if (activeOAuthServer != null) {
                        try {
                            activeOAuthServer.close();
                        } catch (Exception ignored) {}
                        activeOAuthServer = null;
                    }
                    server = new ServerSocket();
                    server.setReuseAddress(true);
                    server.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), OAUTH_LOOPBACK_PORT));
                    server.setSoTimeout(180_000);
                    activeOAuthServer = server;
                }

                String redirectUri = "http://localhost:" + OAUTH_LOOPBACK_PORT + "/callback";
                String authUrl = "https://accounts.google.com/o/oauth2/v2/auth"
                    + "?client_id=" + URLEncoder.encode(clientId, "UTF-8")
                    + "&redirect_uri=" + URLEncoder.encode(redirectUri, "UTF-8")
                    + "&response_type=token"
                    + "&scope=" + URLEncoder.encode(scope, "UTF-8")
                    + "&include_granted_scopes=true"
                    + "&prompt=" + URLEncoder.encode(prompt, "UTF-8");

                new Handler(Looper.getMainLooper()).post(() -> {
                    try {
                        Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(authUrl));
                        browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        getContext().startActivity(browserIntent);
                    } catch (Exception ex) {
                        if (completed.compareAndSet(false, true)) {
                            call.reject("브라우저를 열지 못했습니다: " + ex.getMessage());
                        }
                    }
                });

                final long deadline = System.currentTimeMillis() + 180_000L;
                while (System.currentTimeMillis() < deadline && !server.isClosed()) {
                    Socket client = server.accept();
                    try {
                        client.setSoTimeout(10_000);
                        BufferedReader reader = new BufferedReader(
                            new InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8)
                        );
                        String requestLine = reader.readLine();
                        if (requestLine == null) {
                            client.close();
                            continue;
                        }
                        // Drain remaining HTTP headers
                        String header;
                        while ((header = reader.readLine()) != null && !header.isEmpty()) {
                            // consume
                        }

                        String[] parts = requestLine.split(" ");
                        String rawPath = parts.length >= 2 ? parts[1] : "/";

                        if (rawPath.startsWith("/callback")) {
                            String html = "<!doctype html><html lang=\"ko\"><head><meta charset=\"utf-8\">"
                                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                                + "<title>학급 문자 로그인</title>"
                                + "<style>body{font-family:sans-serif;background:#F7F3EB;color:#1F1D1A;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}"
                                + ".box{background:#FFFDF9;border:1px solid #DDD4BF;border-radius:16px;padding:24px;max-width:340px;width:100%}"
                                + "a{display:inline-block;margin-top:16px;background:#1F513F;color:#FFFBF2;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700}</style>"
                                + "</head><body><div class=\"box\"><h3 id=\"msg\">로그인 처리 중...</h3>"
                                + "<p style=\"font-size:13px;color:#57534E\">잠시 후 학급 문자 앱으로 돌아갑니다.</p>"
                                + "<a href=\"classsms://oauth-done\">학급 문자 앱으로 돌아가기</a></div>"
                                + "<script>(function(){"
                                + "var hash=(location.hash||'').replace(/^#/,'');"
                                + "var qs=(location.search||'').replace(/^\\?/,'');"
                                + "var payload=hash||qs;"
                                + "fetch('/token?'+payload).then(function(){"
                                + "document.getElementById('msg').textContent='로그인 완료!';"
                                + "location.href='classsms://oauth-done';"
                                + "}).catch(function(){location.href='classsms://oauth-done';});"
                                + "})();</script></body></html>";
                            writeHttpResponse(client, "200 OK", "text/html; charset=utf-8", html);
                            client.close();
                        } else if (rawPath.startsWith("/token")) {
                            String query = "";
                            int qIdx = rawPath.indexOf('?');
                            if (qIdx >= 0 && qIdx + 1 < rawPath.length()) {
                                query = rawPath.substring(qIdx + 1);
                            }
                            Map<String, String> params = parseQueryString(query);
                            writeHttpResponse(client, "200 OK", "text/plain; charset=utf-8", "ok");
                            client.close();

                            String accessToken = params.get("access_token");
                            String error = params.get("error");
                            String errorDesc = params.get("error_description");
                            String expiresInStr = params.get("expires_in");

                            if (accessToken != null && !accessToken.isEmpty()) {
                                int expiresIn = 3600;
                                try {
                                    if (expiresInStr != null) expiresIn = Integer.parseInt(expiresInStr);
                                } catch (Exception ignored) {}
                                if (completed.compareAndSet(false, true)) {
                                    JSObject ret = new JSObject();
                                    ret.put("accessToken", accessToken);
                                    ret.put("expiresIn", expiresIn);
                                    call.resolve(ret);
                                }
                            } else if (completed.compareAndSet(false, true)) {
                                call.reject(errorDesc != null && !errorDesc.isEmpty()
                                    ? errorDesc
                                    : (error != null && !error.isEmpty() ? error : "구글 로그인이 취소되었습니다."));
                            }
                            break;
                        } else {
                            writeHttpResponse(client, "404 Not Found", "text/plain; charset=utf-8", "not found");
                            client.close();
                        }
                    } catch (Exception ignored) {
                        try {
                            client.close();
                        } catch (Exception ignored2) {}
                    }
                }
            } catch (Exception ex) {
                if (completed.compareAndSet(false, true)) {
                    call.reject("구글 로그인 시간 초과 또는 오류: " + ex.getMessage());
                }
            } finally {
                synchronized (OAUTH_LOCK) {
                    if (server != null) {
                        try {
                            server.close();
                        } catch (Exception ignored) {}
                        if (activeOAuthServer == server) {
                            activeOAuthServer = null;
                        }
                    }
                }
            }
        }).start();
    }

    private static void writeHttpResponse(Socket client, String status, String contentType, String body) throws Exception {
        byte[] bodyBytes = body.getBytes(StandardCharsets.UTF_8);
        String headers = "HTTP/1.1 " + status + "\r\n"
            + "Content-Type: " + contentType + "\r\n"
            + "Content-Length: " + bodyBytes.length + "\r\n"
            + "Connection: close\r\n\r\n";
        OutputStream out = client.getOutputStream();
        out.write(headers.getBytes(StandardCharsets.UTF_8));
        out.write(bodyBytes);
        out.flush();
    }

    private static Map<String, String> parseQueryString(String query) {
        Map<String, String> map = new HashMap<>();
        if (query == null || query.isEmpty()) return map;
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            try {
                if (eq > 0) {
                    String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    map.put(k, v);
                }
            } catch (Exception ignored) {}
        }
        return map;
    }

    @PluginMethod
    public void checkSmsPermission(PluginCall call) {
        boolean granted = getPermissionState("sms") == PermissionState.GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestSmsPermission(PluginCall call) {
        if (getPermissionState("sms") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("sms", call, "smsPermissionCallback");
    }

    @PermissionCallback
    private void smsPermissionCallback(PluginCall call) {
        boolean granted = getPermissionState("sms") == PermissionState.GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestPhoneStatePermission(PluginCall call) {
        if (getPermissionState("phoneState") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("phoneState", call, "phoneStatePermissionCallback");
    }

    @PermissionCallback
    private void phoneStatePermissionCallback(PluginCall call) {
        boolean granted = getPermissionState("phoneState") == PermissionState.GRANTED;
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception ex) {
            call.reject("앱 설정 화면을 열지 못했습니다: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void copyText(PluginCall call) {
        String text = call.getString("text");
        if (text == null) {
            call.reject("복사할 내용이 없습니다.");
            return;
        }
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                ClipboardManager clipboard =
                    (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard != null) {
                    clipboard.setPrimaryClip(ClipData.newPlainText("학급 문자", text));
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    call.resolve(ret);
                } else {
                    call.reject("클립보드를 사용할 수 없습니다.");
                }
            } catch (Exception ex) {
                call.reject("복사 실패: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void dialPhone(PluginCall call) {
        String phone = call.getString("phone");
        if (phone == null || phone.trim().isEmpty()) {
            call.reject("전화번호가 비어 있습니다.");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_DIAL);
            intent.setData(Uri.parse("tel:" + phone.trim()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception ex) {
            call.reject("전화 앱을 열지 못했습니다: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void exportBackupFile(PluginCall call) {
        String filename = call.getString("filename", "class_sms_backup.json");
        String content = call.getString("content");
        if (content == null || content.isEmpty()) {
            call.reject("저장할 백업 데이터가 비어 있습니다.");
            return;
        }

        new Thread(() -> {
            Context context = getContext();
            byte[] bytes = content.getBytes(StandardCharsets.UTF_8);

            // Android 10+ (API 29+): Save directly to Downloads via MediaStore (zero extra permissions)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                try {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, filename);
                    values.put(MediaStore.Downloads.MIME_TYPE, "application/json");
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    ContentResolver resolver = context.getContentResolver();
                    Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri != null) {
                        try (OutputStream out = resolver.openOutputStream(uri)) {
                            if (out != null) {
                                out.write(bytes);
                                out.flush();
                            }
                        }
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        ret.put("location", "다운로드/" + filename);
                        call.resolve(ret);
                        return;
                    }
                } catch (Exception ignored) {
                    // Fall back to FileProvider share sheet below
                }
            }

            // Fallback (Android 8~9 or MediaStore failure): write to cache & open Android share sheet
            try {
                File outFile = new File(context.getCacheDir(), filename);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                    fos.flush();
                }
                Uri contentUri = FileProvider.getUriForFile(
                    context,
                    context.getPackageName() + ".fileprovider",
                    outFile
                );
                Intent share = new Intent(Intent.ACTION_SEND);
                share.setType("application/json");
                share.putExtra(Intent.EXTRA_STREAM, contentUri);
                share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                Intent chooser = Intent.createChooser(share, "백업 파일 저장 또는 공유");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(chooser);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("location", "공유 창으로 내보냄");
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("백업 파일 저장 실패: " + ex.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void sendSms(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            requestPermissionForAlias("sms", call, "sendSmsAfterPermission");
            return;
        }
        int simNumber = call.getInt("simNumber", 0);
        if ((simNumber == 1 || simNumber == 2) && getPermissionState("phoneState") != PermissionState.GRANTED) {
            requestPermissionForAlias("phoneState", call, "sendSmsAfterPhoneState");
            return;
        }
        performSendSms(call);
    }

    @PermissionCallback
    private void sendSmsAfterPermission(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            call.reject("문자 발송 권한이 허용되지 않았습니다. 앱 설정에서 SMS 권한을 허용해 주세요.");
            return;
        }
        int simNumber = call.getInt("simNumber", 0);
        if ((simNumber == 1 || simNumber == 2) && getPermissionState("phoneState") != PermissionState.GRANTED) {
            requestPermissionForAlias("phoneState", call, "sendSmsAfterPhoneState");
            return;
        }
        performSendSms(call);
    }

    @PermissionCallback
    private void sendSmsAfterPhoneState(PluginCall call) {
        // Proceed even if phoneState was denied (will gracefully fall back to default SIM)
        performSendSms(call);
    }

    @SuppressLint("MissingPermission")
    private SmsManager resolveSmsManager(int simNumber) {
        Context context = getContext();
        if (simNumber == 1 || simNumber == 2) {
            try {
                if (getPermissionState("phoneState") == PermissionState.GRANTED) {
                    SubscriptionManager subMgr =
                        (SubscriptionManager) context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
                    if (subMgr != null) {
                        List<SubscriptionInfo> subs = subMgr.getActiveSubscriptionInfoList();
                        if (subs != null) {
                            int targetSlot = simNumber - 1;
                            for (SubscriptionInfo info : subs) {
                                if (info.getSimSlotIndex() == targetSlot) {
                                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                                        return context
                                            .getSystemService(SmsManager.class)
                                            .createForSubscriptionId(info.getSubscriptionId());
                                    } else {
                                        return SmsManager.getSmsManagerForSubscriptionId(info.getSubscriptionId());
                                    }
                                }
                            }
                        }
                    }
                }
            } catch (Exception ignored) {
                // Fall back to default SmsManager
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return context.getSystemService(SmsManager.class);
        }
        return SmsManager.getDefault();
    }

    private void performSendSms(PluginCall call) {
        String phone = call.getString("phone");
        String message = call.getString("message");
        int simNumber = call.getInt("simNumber", 0);

        if (phone == null || phone.trim().isEmpty() || message == null || message.trim().isEmpty()) {
            call.reject("수신번호 또는 문자 내용이 비어 있습니다.");
            return;
        }

        try {
            SmsManager smsManager = resolveSmsManager(simNumber);
            ArrayList<String> parts = smsManager.divideMessage(message);
            if (parts == null || parts.isEmpty()) {
                call.reject("문자 내용을 처리할 수 없습니다.");
                return;
            }

            Context appContext = getContext().getApplicationContext();
            String action = "kr.classsms.app.SMS_SENT_" + UUID.randomUUID();
            AtomicBoolean completed = new AtomicBoolean(false);
            Handler timeoutHandler = new Handler(Looper.getMainLooper());

            BroadcastReceiver sentReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context ctx, Intent intent) {
                    if (!completed.compareAndSet(false, true)) return;
                    timeoutHandler.removeCallbacksAndMessages(null);
                    try {
                        appContext.unregisterReceiver(this);
                    } catch (Exception ignored) {}

                    int code = getResultCode();
                    if (code == Activity.RESULT_OK) {
                        JSObject ret = new JSObject();
                        ret.put("ok", true);
                        call.resolve(ret);
                    } else {
                        String reason = "문자 발송에 실패했습니다 (오류 코드: " + code + ")";
                        if (code == SmsManager.RESULT_ERROR_NO_SERVICE) {
                            reason = "통신망 서비스가 연결되어 있지 않습니다.";
                        } else if (code == SmsManager.RESULT_ERROR_RADIO_OFF) {
                            reason = "비행기 탑승 모드가 켜져 있습니다.";
                        }
                        call.reject(reason);
                    }
                }
            };

            IntentFilter filter = new IntentFilter(action);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.registerReceiver(sentReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                appContext.registerReceiver(sentReceiver, filter);
            }

            timeoutHandler.postDelayed(() -> {
                if (!completed.compareAndSet(false, true)) return;
                try {
                    appContext.unregisterReceiver(sentReceiver);
                } catch (Exception ignored) {}
                JSObject ret = new JSObject();
                ret.put("ok", true);
                call.resolve(ret);
            }, 15000);

            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            Intent sentIntent = new Intent(action);
            sentIntent.setPackage(appContext.getPackageName());

            if (parts.size() == 1) {
                PendingIntent pi = PendingIntent.getBroadcast(appContext, 0, sentIntent, flags);
                smsManager.sendTextMessage(phone.trim(), null, parts.get(0), pi, null);
            } else {
                ArrayList<PendingIntent> sentIntents = new ArrayList<>();
                for (int i = 0; i < parts.size(); i++) {
                    if (i == parts.size() - 1) {
                        sentIntents.add(PendingIntent.getBroadcast(appContext, i, sentIntent, flags));
                    } else {
                        sentIntents.add(null);
                    }
                }
                smsManager.sendMultipartTextMessage(phone.trim(), null, parts, sentIntents, null);
            }
        } catch (SecurityException se) {
            call.reject("문자 발송 권한이 없습니다: " + se.getMessage());
        } catch (Exception ex) {
            call.reject("문자 발송 오류: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void getContacts(PluginCall call) {
        if (getPermissionState("contacts") != PermissionState.GRANTED) {
            requestPermissionForAlias("contacts", call, "getContactsAfterPermission");
            return;
        }
        queryContacts(call);
    }

    @PermissionCallback
    private void getContactsAfterPermission(PluginCall call) {
        if (getPermissionState("contacts") != PermissionState.GRANTED) {
            call.reject("연락처 읽기 권한이 허용되지 않았습니다.");
            return;
        }
        queryContacts(call);
    }

    private void queryContacts(PluginCall call) {
        new Thread(() -> {
            JSArray list = new JSArray();
            Set<String> seen = new HashSet<>();
            String[] projection = new String[] {
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
                ContactsContract.CommonDataKinds.Phone.NUMBER
            };

            try (Cursor cursor = getContext().getContentResolver().query(
                ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                projection,
                null,
                null,
                ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " ASC"
            )) {
                if (cursor != null) {
                    int nameIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME);
                    int numIdx = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);
                    while (cursor.moveToNext()) {
                        String name = nameIdx >= 0 ? cursor.getString(nameIdx) : "";
                        String number = numIdx >= 0 ? cursor.getString(numIdx) : "";
                        if (name == null || number == null) continue;
                        name = name.trim();
                        number = number.trim();
                        if (name.isEmpty() || number.isEmpty()) continue;

                        String dedupKey = name + "|" + number.replaceAll("[^0-9+]", "");
                        if (seen.add(dedupKey)) {
                            JSObject obj = new JSObject();
                            obj.put("rawName", name);
                            obj.put("phone", number);
                            list.put(obj);
                        }
                    }
                }
                JSObject ret = new JSObject();
                ret.put("contacts", list);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("연락처를 불러오지 못했습니다: " + ex.getMessage());
            }
        }).start();
    }
}
