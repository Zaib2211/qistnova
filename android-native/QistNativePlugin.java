package com.qistnova.app;

import android.accounts.Account;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import androidx.core.content.FileProvider;
import androidx.activity.result.ActivityResult;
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
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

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
    public void saveAndShare(PluginCall call) {
        String rawName = call.getString("fileName", "qistnova-file");
        String data = call.getString("data", "");
        boolean isBase64 = Boolean.TRUE.equals(call.getBoolean("isBase64", false));
        boolean preferDrive = Boolean.TRUE.equals(call.getBoolean("preferDrive", false));
        String mimeType = call.getString("mimeType", "*/*");
        String dialogTitle = call.getString("dialogTitle", "Share");
        String shareText = call.getString("shareText", "");

        String safeName = rawName.replaceAll("[^a-zA-Z0-9._-]", "_");
        if (safeName.isEmpty()) safeName = "qistnova-file";

        try {
            File outDir = new File(getContext().getCacheDir(), "exports");
            if (!outDir.exists() && !outDir.mkdirs()) {
                call.reject("Could not create cache directory");
                return;
            }
            File outFile = new File(outDir, safeName);
            byte[] bytes = isBase64 ? Base64.decode(data, Base64.DEFAULT) : data.getBytes(StandardCharsets.UTF_8);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(bytes);
                fos.flush();
            }
            Uri fileUri = FileProvider.getUriForFile(
                getContext(), getContext().getPackageName() + ".fileprovider", outFile
            );
            Intent intent = new Intent(Intent.ACTION_SEND);
            intent.setType(mimeType);
            intent.putExtra(Intent.EXTRA_STREAM, fileUri);
            if (shareText != null && !shareText.isEmpty()) intent.putExtra(Intent.EXTRA_TEXT, shareText);
            if (dialogTitle != null && !dialogTitle.isEmpty()) intent.putExtra(Intent.EXTRA_SUBJECT, dialogTitle);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) intent.setClipData(ClipData.newRawUri("", fileUri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            boolean launchedDrive = false;
            if (preferDrive) {
                try {
                    Intent driveIntent = new Intent(intent);
                    driveIntent.setPackage("com.google.android.apps.docs");
                    if (getActivity() != null) getActivity().startActivity(driveIntent);
                    else {
                        driveIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        getContext().startActivity(driveIntent);
                    }
                    launchedDrive = true;
                } catch (ActivityNotFoundException | SecurityException ignored) { }
            }
            if (!launchedDrive) {
                Intent chooser = Intent.createChooser(intent, dialogTitle);
                chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                if (getActivity() != null) getActivity().startActivity(chooser);
                else {
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(chooser);
                }
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            ret.put("launchedDrive", launchedDrive);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("Share failed: " + ex.getLocalizedMessage(), ex);
        }
    }
}