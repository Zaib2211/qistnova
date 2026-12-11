import { GoogleAuthProvider, signInAnonymously, signInWithPopup, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { Customer } from '../data/seed';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { isNativeApp } from './nativeFiles';

export interface UserSyncProfile {
  uid: string;
  activePhoneKey: string;
  contactDisplay: string;
}

export interface WorkspaceMeta {
  phoneKey: string;
  contactDisplay: string;
  shopName: string;
  ownerUid: string;
}

export interface WorkspaceMemberInfo {
  uid: string;
  email: string;
  role: 'owner' | 'editor';
  deviceLabel: string;
}

const syncGoogleProvider = new GoogleAuthProvider();
syncGoogleProvider.setCustomParameters({ prompt: 'select_account' });

export async function signInWithGoogleForSync(): Promise<User> {
  if (isNativeApp()) {
    const result = await signInAnonymously(auth);
    return result.user;
  }
  const result = await signInWithPopup(auth, syncGoogleProvider);
  return result.user;
}

export function normalizePhoneKey(rawPhone: string): string {
  let digits = rawPhone.replace(/\D/g, '');
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  } else if (digits.startsWith('0') && digits.length >= 10) {
    digits = `92${digits.slice(1)}`;
  } else if (digits.startsWith('3') && digits.length === 10) {
    digits = `92${digits}`;
  }
  return digits;
}

export function isValidPhoneKey(phoneKey: string): boolean {
  return /^[0-9]{10,15}$/.test(phoneKey);
}

export async function hashSyncPin(phoneKey: string, pin: string): Promise<string> {
  const normalized = `qistnova:${phoneKey}:${pin.trim()}`;
  const encoded = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function detectDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Mobile/Web';
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android موبائل';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iPhone / iPad';
  return 'کمپیوٹر / براؤزر';
}

function toFirestoreCustomerPayload(c: Customer, uid: string) {
  const cleanId = c.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'c1';
  const payload: Record<string, unknown> = {
    id: cleanId,
    name: (c.name || 'بنام گاہک').trim().slice(0, 120),
    product: (c.product || '').trim().slice(0, 160),
    phone: (c.phone || '').trim().slice(0, 32),
    cost: Math.max(0, Number(c.cost) || 0),
    down: Math.max(0, Number(c.down) || 0),
    monthly: Math.max(0, Number(c.monthly) || 0),
    months: Math.max(0, Number(c.months) || 0),
    total: Math.max(0, Number(c.total) || 0),
    paid: Math.max(0, Number(c.paid) || 0),
    pay: Array.isArray(c.pay)
      ? c.pay.slice(0, 360).map((p) => ({
          d: String(p.d || '').slice(0, 20),
          a: Math.max(0, Number(p.a) || 0),
        }))
      : [],
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };

  if (typeof c.dueDay === 'number' && c.dueDay >= 1 && c.dueDay <= 31) {
    payload.dueDay = Math.floor(c.dueDay);
  }
  if (c.guarantorName && c.guarantorName.trim()) {
    payload.guarantorName = c.guarantorName.trim().slice(0, 120);
  }
  if (c.guarantorPhone && c.guarantorPhone.trim()) {
    payload.guarantorPhone = c.guarantorPhone.trim().slice(0, 32);
  }
  if (c.cnic && c.cnic.trim()) {
    payload.cnic = c.cnic.trim().slice(0, 32);
  }

  return { cleanId, payload };
}

function fromFirestoreCustomerDoc(data: Record<string, unknown>, docId: string): Customer {
  const payList = Array.isArray(data.pay)
    ? data.pay.map((item) => {
        const entry = item as { d?: unknown; a?: unknown };
        return {
          d: String(entry.d || ''),
          a: Number(entry.a) || 0,
        };
      })
    : [];

  const customer: Customer = {
    id: String(data.id || docId),
    name: String(data.name || ''),
    product: String(data.product || ''),
    phone: String(data.phone || ''),
    cost: Number(data.cost) || 0,
    down: Number(data.down) || 0,
    monthly: Number(data.monthly) || 0,
    months: Number(data.months) || 0,
    total: Number(data.total) || 0,
    paid: Number(data.paid) || 0,
    pay: payList,
  };

  if (typeof data.dueDay === 'number' && data.dueDay >= 1 && data.dueDay <= 31) {
    customer.dueDay = data.dueDay;
  }
  if (typeof data.guarantorName === 'string' && data.guarantorName) {
    customer.guarantorName = data.guarantorName;
  }
  if (typeof data.guarantorPhone === 'string' && data.guarantorPhone) {
    customer.guarantorPhone = data.guarantorPhone;
  }
  if (typeof data.cnic === 'string' && data.cnic) {
    customer.cnic = data.cnic;
  }

  return customer;
}

export async function fetchUserSyncProfile(uid: string): Promise<UserSyncProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      uid: String(data.uid || uid),
      activePhoneKey: String(data.activePhoneKey || ''),
      contactDisplay: String(data.contactDisplay || ''),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchWorkspaceSummary(
  phoneKey: string,
  uid: string
): Promise<{ workspace: WorkspaceMeta; role: 'owner' | 'editor' } | null> {
  const wsPath = `workspaces/${phoneKey}`;
  const memberPath = `workspaces/${phoneKey}/members/${uid}`;
  try {
    const [wsSnap, memSnap] = await Promise.all([
      getDoc(doc(db, 'workspaces', phoneKey)),
      getDoc(doc(db, 'workspaces', phoneKey, 'members', uid)),
    ]);
    if (!wsSnap.exists() || !memSnap.exists()) return null;
    const ws = wsSnap.data();
    const mem = memSnap.data();
    return {
      workspace: {
        phoneKey: String(ws.phoneKey || phoneKey),
        contactDisplay: String(ws.contactDisplay || phoneKey),
        shopName: String(ws.shopName || 'QistNova'),
        ownerUid: String(ws.ownerUid || ''),
      },
      role: mem.role === 'owner' ? 'owner' : 'editor',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `${wsPath} | ${memberPath}`);
  }
}

export async function createPhoneWorkspaceAndUpload(params: {
  phoneKey: string;
  contactDisplay: string;
  shopName: string;
  syncPin: string;
  user: User;
  customers: Customer[];
}): Promise<void> {
  const { phoneKey, contactDisplay, shopName, syncPin, user, customers } = params;
  const pinHash = await hashSyncPin(phoneKey, syncPin);
  const wsPath = `workspaces/${phoneKey}`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'workspaces', phoneKey), {
      phoneKey,
      contactDisplay: contactDisplay.trim().slice(0, 24),
      shopName: (shopName.trim() || 'QistNova').slice(0, 80),
      ownerUid: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'workspaces', phoneKey, 'secrets', 'join'), {
      pinHash,
      ownerUid: user.uid,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'workspaces', phoneKey, 'members', user.uid), {
      uid: user.uid,
      email: (user.email || 'user@qistnova.app').slice(0, 254),
      role: 'owner',
      deviceLabel: detectDeviceLabel().slice(0, 60),
      pinProof: pinHash,
      joinedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', user.uid), {
      uid: user.uid,
      activePhoneKey: phoneKey,
      contactDisplay: contactDisplay.trim().slice(0, 24),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, wsPath);
  }

  await replaceAllCloudCustomers(phoneKey, customers, user.uid);
}

export async function joinPhoneWorkspaceWithPin(params: {
  phoneKey: string;
  contactDisplay: string;
  syncPin: string;
  user: User;
}): Promise<void> {
  const { phoneKey, contactDisplay, syncPin, user } = params;
  const pinProof = await hashSyncPin(phoneKey, syncPin);
  const memberPath = `workspaces/${phoneKey}/members/${user.uid}`;

  try {
    await setDoc(doc(db, 'workspaces', phoneKey, 'members', user.uid), {
      uid: user.uid,
      email: (user.email || 'user@qistnova.app').slice(0, 254),
      role: 'editor',
      deviceLabel: detectDeviceLabel().slice(0, 60),
      pinProof,
      joinedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, memberPath);
  }

  const userPath = `users/${user.uid}`;
  try {
    await setDoc(doc(db, 'users', user.uid), {
      uid: user.uid,
      activePhoneKey: phoneKey,
      contactDisplay: contactDisplay.trim().slice(0, 24),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export function subscribeWorkspaceCustomers(
  phoneKey: string,
  onCustomers: (customers: Customer[]) => void
): () => void {
  const path = `workspaces/${phoneKey}/customers`;
  const q = query(collection(db, 'workspaces', phoneKey, 'customers'), limit(500));

  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) =>
        fromFirestoreCustomerDoc(d.data() as Record<string, unknown>, d.id)
      );
      list.sort((a, b) => {
        const na = Number(a.id.replace(/\D/g, '')) || 0;
        const nb = Number(b.id.replace(/\D/g, '')) || 0;
        return na - nb;
      });
      onCustomers(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function upsertCloudCustomer(
  phoneKey: string,
  customer: Customer,
  uid: string
): Promise<void> {
  const { cleanId, payload } = toFirestoreCustomerPayload(customer, uid);
  const path = `workspaces/${phoneKey}/customers/${cleanId}`;
  try {
    await setDoc(doc(db, 'workspaces', phoneKey, 'customers', cleanId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudCustomer(
  phoneKey: string,
  customerId: string
): Promise<void> {
  const cleanId = customerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  const path = `workspaces/${phoneKey}/customers/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', phoneKey, 'customers', cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function replaceAllCloudCustomers(
  phoneKey: string,
  customers: Customer[],
  uid: string
): Promise<void> {
  const colPath = `workspaces/${phoneKey}/customers`;
  let existingIds: string[] = [];
  try {
    const existingSnap = await getDocs(query(collection(db, 'workspaces', phoneKey, 'customers'), limit(500)));
    existingIds = existingSnap.docs.map((d) => d.id);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colPath);
  }

  const nextSet = new Set<string>();
  const ops: Array<{ type: 'set' | 'delete'; id: string; payload?: Record<string, unknown> }> = [];

  for (const c of customers) {
    const { cleanId, payload } = toFirestoreCustomerPayload(c, uid);
    nextSet.add(cleanId);
    ops.push({ type: 'set', id: cleanId, payload });
  }

  for (const oldId of existingIds) {
    if (!nextSet.has(oldId)) {
      ops.push({ type: 'delete', id: oldId });
    }
  }

  try {
    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const op of chunk) {
        const ref = doc(db, 'workspaces', phoneKey, 'customers', op.id);
        if (op.type === 'set' && op.payload) {
          batch.set(ref, op.payload);
        } else if (op.type === 'delete') {
          batch.delete(ref);
        }
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, colPath);
  }
}

export async function updateWorkspaceSyncPin(
  phoneKey: string,
  newPin: string,
  ownerUid: string
): Promise<void> {
  const pinHash = await hashSyncPin(phoneKey, newPin);
  const path = `workspaces/${phoneKey}/secrets/join`;
  try {
    await updateDoc(doc(db, 'workspaces', phoneKey, 'secrets', 'join'), {
      pinHash,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `${path}:${ownerUid}`);
  }
}

export async function fetchWorkspaceMembers(phoneKey: string): Promise<WorkspaceMemberInfo[]> {
  const path = `workspaces/${phoneKey}/members`;
  try {
    const snap = await getDocs(query(collection(db, 'workspaces', phoneKey, 'members'), limit(50)));
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        uid: String(data.uid || d.id),
        email: String(data.email || ''),
        role: data.role === 'owner' ? 'owner' : 'editor',
        deviceLabel: String(data.deviceLabel || 'موبائل'),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function removeWorkspaceMember(
  phoneKey: string,
  memberUid: string
): Promise<void> {
  const path = `workspaces/${phoneKey}/members/${memberUid}`;
  try {
    await deleteDoc(doc(db, 'workspaces', phoneKey, 'members', memberUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function unlinkUserSyncProfile(uid: string): Promise<void> {
  const path = `users/${uid}`;
  try {
    await deleteDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
