package com.qistnova.app;

import android.accounts.Account;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.GoogleAuthUtil;
import com.google.android.gms.auth.UserRecoverableAuthException;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.Scope;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "QistNative")
public class QistNativePlugin extends Plugin {
    private static final String DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
    private final ExecutorService authExecutor = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void authorizeDrive(PluginCall call) {
        String email = call.getString("loginHint", "").trim();
        GoogleSignInOptions.Builder options = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestEmail()
            .requestScopes(new Scope(DRIVE_FILE_SCOPE));
        if (!email.isEmpty()) options.setAccountName(email);
        GoogleSignIn.getClient(getActivity(), options.build())
            .signOut()
            .addOnCompleteListener(task -> startActivityForResult(
                call,
                GoogleSignIn.getClient(getActivity(), options.build()).getSignInIntent(),
                "handleDriveSignIn"
            ));
    }

    @ActivityCallback
    private void handleDriveSignIn(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result == null || result.getData() == null) {
            call.reject("گوگل سائن اِن منسوخ ہو گیا");
            return;
        }
        try {
            GoogleSignInAccount account = GoogleSignIn.getSignedInAccountFromIntent(result.getData())
                .getResult(ApiException.class);
            fetchDriveToken(call, account);
        } catch (ApiException ex) {
            call.reject("گوگل سائن اِن ناکام ہوا: " + ex.getStatusCode(), ex);
        }
    }

    @PluginMethod
    public void getDriveAccessToken(PluginCall call) {
        GoogleSignInAccount account = GoogleSignIn.getLastSignedInAccount(getContext());
        if (account == null || account.getAccount() == null) {
            call.reject("پہلے گوگل ڈرائیو اکاؤنٹ منسلک کریں");
            return;
        }
        fetchDriveToken(call, account);
    }

    private void fetchDriveToken(PluginCall call, GoogleSignInAccount account) {
        authExecutor.execute(() -> {
            try {
                Account googleAccount = account.getAccount();
                if (googleAccount == null) {
                    call.reject("گوگل اکاؤنٹ دستیاب نہیں");
                    return;
                }
                String token = GoogleAuthUtil.getToken(
                    getContext(), googleAccount, "oauth2:" + DRIVE_FILE_SCOPE
                );
                JSObject response = new JSObject();
                response.put("email", account.getEmail() == null ? "" : account.getEmail());
                response.put("accessToken", token);
                call.resolve(response);
            } catch (UserRecoverableAuthException ex) {
                call.reject("گوگل کو Drive کی اجازت درکار ہے۔ دوبارہ اکاؤنٹ منسلک کریں۔", ex);
            } catch (Exception ex) {
                call.reject("گوگل ڈرائیو ٹوکن حاصل نہیں ہو سکا: " + ex.getLocalizedMessage(), ex);
            }
        });
    }

    @PluginMethod
    public void downloadDriveBackup(PluginCall call) {
        String accessToken = call.getString("accessToken", "").trim();
        String fileName = call.getString("fileName", "Qist-Manager-Backup.json").trim();
        if (accessToken.isEmpty()) {
            call.reject("Missing Google Drive access token");
            return;
        }
        authExecutor.execute(() -> {
            HttpURLConnection conn = null;
            HttpURLConnection dlConn = null;
            try {
                String q = URLEncoder.encode(
                    "name = '" + fileName.replace("'", "\\'") + "' and trashed = false",
                    "UTF-8"
                );
                String listUrl = "https://www.googleapis.com/drive/v3/files?q=" + q
                    + "&spaces=drive&fields=files(id,name,modifiedTime)&orderBy=modifiedTime%20desc&pageSize=1";

                conn = (HttpURLConnection) new URL(listUrl).openConnection();
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Authorization", "Bearer " + accessToken);

                String listBody = readStream(conn);
                JSONObject listJson = new JSONObject(listBody);
                JSONArray files = listJson.optJSONArray("files");
                if (files == null || files.length() == 0) {
                    call.reject("Drive mein backup file nahi mili: " + fileName);
                    return;
                }

                JSONObject fileObj = files.getJSONObject(0);
                String fileId = fileObj.getString("id");
                String downloadUrl = "https://www.googleapis.com/drive/v3/files/" + fileId + "?alt=media";

                dlConn = (HttpURLConnection) new URL(downloadUrl).openConnection();
                dlConn.setRequestMethod("GET");
                dlConn.setRequestProperty("Authorization", "Bearer " + accessToken);

                String content = readStream(dlConn);
                JSObject response = new JSObject();
                response.put("id", fileId);
                response.put("name", fileObj.optString("name", fileName));
                response.put("modifiedTime", fileObj.optString("modifiedTime", ""));
                response.put("content", content);
                call.resolve(response);
            } catch (Exception ex) {
                call.reject("Drive backup download nahi ho saka: " + ex.getLocalizedMessage(), ex);
            } finally {
                if (conn != null) conn.disconnect();
                if (dlConn != null) dlConn.disconnect();
            }
        });
    }

    @PluginMethod
    public void uploadDriveBackup(PluginCall call) {
        String accessToken = call.getString("accessToken", "").trim();
        String fileName = call.getString("fileName", "Qist-Manager-Backup.json").trim();
        String content = call.getString("content", "");
        if (accessToken.isEmpty()) {
            call.reject("Missing Google Drive access token");
            return;
        }
        authExecutor.execute(() -> {
            HttpURLConnection conn = null;
            HttpURLConnection upConn = null;
            try {
                String q = URLEncoder.encode(
                    "name = '" + fileName.replace("'", "\\'") + "' and trashed = false",
                    "UTF-8"
                );
                String listUrl = "https://www.googleapis.com/drive/v3/files?q=" + q
                    + "&spaces=drive&fields=files(id,name)&pageSize=1";

                conn = (HttpURLConnection) new URL(listUrl).openConnection();
                conn.setRequestMethod("GET");
                conn.setRequestProperty("Authorization", "Bearer " + accessToken);

                JSONObject listJson = new JSONObject(readStream(conn));
                JSONArray files = listJson.optJSONArray("files");

                String existingId = null;
                if (files != null && files.length() > 0) {
                    existingId = files.getJSONObject(0).optString("id", null);
                }

                String boundary = "QistNovaBoundary" + System.currentTimeMillis();
                String uploadUrl = existing
