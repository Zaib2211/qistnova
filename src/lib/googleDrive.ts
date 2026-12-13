import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import { auth } from './firebase';

const provider = new GoogleAuthProvider();
provider.addScope('https://www.googleapis.com/auth/drive.file');
provider.setCustomParameters({ prompt: 'select_account' });

// In-memory access token cache ONLY (never persisted to localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export const BACKUP_FILE_NAME = 'Qist-Manager-Backup.json';

export interface DriveBackupMeta {
  id: string;
  name: string;
  modifiedTime?: string;
}

export function initDriveAuth(
  onAuthSuccess: (user: User, token: string) => void,
  onAuthNeedsSignIn: (user: User | null) => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthNeedsSignIn(user);
      }
    } else {
      cachedAccessToken = null;
      onAuthNeedsSignIn(null);
    }
  });
}

export async function signInWithGoogleForDrive(
  loginHint?: string
): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const trimmedHint = loginHint?.trim();
    if (trimmedHint) {
      provider.setCustomParameters({
        prompt: 'select_account',
        login_hint: trimmedHint,
      });
    } else {
      provider.setCustomParameters({ prompt: 'select_account' });
    }
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('گوگل ڈرائیو تک رسائی کا ٹوکن نہیں مل سکا');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogleDrive(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

export function getCachedDriveToken(): string | null {
  return cachedAccessToken;
}

export async function findDriveBackupFile(accessToken: string): Promise<DriveBackupMeta | null> {
  const q = encodeURIComponent(`name='${BACKUP_FILE_NAME}' and trashed=false`);
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_EXPIRED');
  }
  if (!res.ok) {
    throw new Error('گوگل ڈرائیو سے بیک اپ چیک نہیں ہو سکا');
  }
  const data = (await res.json()) as { files?: DriveBackupMeta[] };
  return data.files && data.files.length > 0 ? data.files[0] : null;
}

export async function saveBackupToDrive(
  accessToken: string,
  jsonContent: string,
  existingFileId?: string,
  customFileName?: string
): Promise<DriveBackupMeta> {
  if (existingFileId) {
    const res = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=media&fields=id,name,modifiedTime`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: jsonContent,
      }
    );
    if (res.status === 401) {
      cachedAccessToken = null;
      throw new Error('AUTH_EXPIRED');
    }
    if (!res.ok) {
      throw new Error('گوگل ڈرائیو پر بیک اپ اپڈیٹ نہیں ہو سکا');
    }
    return (await res.json()) as DriveBackupMeta;
  }

  const boundary = '-------qistmanagerbackup314159';
  const metadata = JSON.stringify({
    name: customFileName || BACKUP_FILE_NAME,
    mimeType: 'application/json',
  });
  const body =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${metadata}\r\n` +
    `--${boundary}\r\n` +
    'Content-Type: application/json\r\n\r\n' +
    `${jsonContent}\r\n` +
    `--${boundary}--`;

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary="${boundary}"`,
      },
      body,
    }
  );
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_EXPIRED');
  }
  if (!res.ok) {
    throw new Error('گوگل ڈرائیو پر بیک اپ محفوظ نہیں ہو سکا');
  }
  return (await res.json()) as DriveBackupMeta;
}

export async function downloadBackupFromDrive(
  accessToken: string,
  fileId: string
): Promise<string> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_EXPIRED');
  }
  if (!res.ok) {
    throw new Error('گوگل ڈرائیو سے بیک اپ ڈاؤن لوڈ نہیں ہو سکا');
  }
  return await res.text();
}
