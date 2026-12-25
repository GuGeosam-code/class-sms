package kr.classsms.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.ContactsContract;
import android.provider.Settings;
import android.telephony.SmsManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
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
    public void sendSms(PluginCall call) {
        if (getPermissionState("sms") != PermissionState.GRANTED) {
            requestPermissionForAlias("sms", call, "sendSmsAfterPermission");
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

            // Safety timeout (15s) in case carrier does not emit sent broadcast promptly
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
                    // Attach broadcast to the last part so we resolve when the full multipart SMS finishes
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
