import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function saveAndShareTextFile(
  fileName: string,
  content: string,
  mimeType: string,
  dialogTitle: string,
  shareText?: string
): Promise<boolean> {
  if (isNativeApp()) {
    try {
      const saved = await Filesystem.writeFile({
        path: fileName,
        data: content,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      await Share.share({
        title: dialogTitle,
        text: shareText || fileName,
        url: saved.uri,
        dialogTitle,
      });
      return true;
    } catch (err) {
      if (err instanceof Error && err.message.toLowerCase().includes('cancel')) {
        return false;
      }
    }
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

export async function saveAndShareBase64File(
  fileName: string,
  base64Data: string,
  dialogTitle: string,
  shareText?: string
): Promise<boolean> {
  if (isNativeApp()) {
    const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
    const saved = await Filesystem.writeFile({
      path: fileName,
      data: cleanBase64,
      directory: Directory.Cache,
      recursive: true,
    });
    await Share.share({
      title: dialogTitle,
      text: shareText || fileName,
      url: saved.uri,
      dialogTitle,
    });
    return true;
  }
  return false;
}
