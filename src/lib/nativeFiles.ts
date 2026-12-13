import { Capacitor, registerPlugin } from '@capacitor/core';

interface QistNativePlugin {
  saveAndShare(options: {
    fileName: string;
    data: string;
    isBase64: boolean;
    preferDrive?: boolean;
    mimeType: string;
    dialogTitle: string;
    shareText?: string;
  }): Promise<{ ok: boolean; launchedDrive?: boolean }>;
  authorizeDrive(options: { loginHint?: string }): Promise<{ email: string; accessToken: string }>;
  getDriveAccessToken(): Promise<{ email: string; accessToken: string }>;
}

const QistNative = registerPlugin<QistNativePlugin>('QistNative');

export function isNativeApp(): boolean {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
}

export async function authorizeNativeDrive(loginHint?: string) {
  if (!isNativeApp()) throw new Error('یہ سہولت صرف Android ایپ میں دستیاب ہے');
  return QistNative.authorizeDrive({ loginHint });
}

export async function getNativeDriveSession(): Promise<{ email: string; accessToken: string }> {
  if (!isNativeApp()) throw new Error('یہ سہولت صرف Android ایپ میں دستیاب ہے');
  return QistNative.getDriveAccessToken();
}

export async function getNativeDriveAccessToken(): Promise<string> {
  const result = await getNativeDriveSession();
  return result.accessToken;
}

export async function saveAndShareTextFile(
  fileName: string, content: string, mimeType: string, dialogTitle: string,
  shareText?: string, preferDrive = false
): Promise<boolean> {
  if (isNativeApp()) {
    await QistNative.saveAndShare({
      fileName, data: content, isBase64: false, preferDrive, mimeType,
      dialogTitle, shareText: shareText || fileName,
    });
    return true;
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fileName; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

export async function saveAndShareBase64File(
  fileName: string, base64Data: string, dialogTitle: string, shareText?: string
): Promise<boolean> {
  if (isNativeApp()) {
    const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
    const mimeType = fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream';
    await QistNative.saveAndShare({
      fileName, data: cleanBase64, isBase64: true, mimeType, dialogTitle,
      shareText: shareText || fileName,
    });
    return true;
  }
  return false;
}
