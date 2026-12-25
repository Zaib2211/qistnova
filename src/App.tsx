import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  ArrowRight,
  CalendarCheck2,
  ChevronLeft,
  ChevronRight,
  CloudCog,
  Download,
  FileSpreadsheet,
  FileText,
  LayoutDashboard,
  MessageCircle,
  MessageSquare,
  Phone,
  Plus,
  Send,
  Smartphone,
  UserPlus,
  Users,
} from 'lucide-react';
import appIcon from './assets/images/qistnova_app_icon_1796996373743.jpg';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { usePWAInstall } from './hooks/usePWAInstall';
import { buildSeedCustomers, Customer } from './data/seed';
import {
  buildCustomerLedger,
  createReceiptPdfFile,
  downloadReceiptPdf,
  getReceiptPdfBase64,
  renderReceiptImage,
} from './utils/receiptPdf';
import {
  authorizeNativeDrive,
  getNativeDriveAccessToken,
  getNativeDriveSession,
  isNativeApp,
  saveAndShareBase64File,
  saveAndShareTextFile,
} from './lib/nativeFiles';
import {
  downloadMonthlyReportCsv,
  downloadMonthlyReportPdf,
  MonthlyReportRow,
} from './utils/monthlyReport';
import {
  BACKUP_FILE_NAME,
  downloadBackupFromDrive,
  DriveBackupMeta,
  findDriveBackupFile,
  getCachedDriveToken,
  initDriveAuth,
  saveBackupToDrive,
  signInWithGoogleForDrive,
  signOutGoogleDrive,
} from './lib/googleDrive';
import { auth } from './lib/firebase';
import {
  createPhoneWorkspaceAndUpload,
  deleteCloudCustomer,
  fetchUserSyncProfile,
  fetchWorkspaceMembers,
  fetchWorkspaceSummary,
  isValidPhoneKey,
  joinPhoneWorkspaceWithPin,
  normalizePhoneKey,
  removeWorkspaceMember,
  replaceAllCloudCustomers,
  signInWithGoogleForSync,
  subscribeWorkspaceCustomers,
  unlinkUserSyncProfile,
  updateWorkspaceSyncPin,
  upsertCloudCustomer,
  WorkspaceMemberInfo,
  WorkspaceMeta,
} from './lib/cloudSync';

declare global {
  interface Window {
    Android?: {
      saveBackup?: (json: string) => void;
      createReceipt?: (json: string) => void;
      openContact?: (kind: string, number: string) => void;
    };
  }
}

type Tab = 'home' | 'list' | 'mon' | 'add' | 'more' | 'det';
type FilterMode = 'all' | 'act' | 'clr' | 'big' | 'late';

const STORAGE_KEY = 'qist_v1';
const PIN_STORAGE_KEY = 'qist_pin';
const LAST_DRIVE_KEY = 'qist_last_drive_backup';
const DEFAULT_REMINDER_MSG =
  'السلام علیکم محترم!\nبراہِ کرم اس ماہ کی قسط بھیج دیں۔\nشکریہ۔';

const URDU_MONTHS = [
  'جنوری',
  'فروری',
  'مارچ',
  'اپریل',
  'مئی',
  'جون',
  'جولائی',
  'اگست',
  'ستمبر',
  'اکتوبر',
  'نومبر',
  'دسمبر',
];

const monthLabel = (m: string) => `${URDU_MONTHS[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}`;

const shiftMonth = (m: string, delta: number) => {
  const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const formatNum = (x: number) => Math.round(x).toLocaleString('en-US');
const got = (c: Customer) => c.paid + c.pay.reduce((a, p) => a + p.a, 0);
const rem = (c: Customer) => Math.max(0, c.total - c.down - got(c));
const prof = (c: Customer) => c.total - c.cost;
const recvInMonth = (c: Customer, m: string) =>
  c.pay.filter((p) => p.d.slice(0, 7) === m).reduce((a, p) => a + p.a, 0);
const hasMonthEntry = (c: Customer, m: string) =>
  c.pay.some((p) => p.d.slice(0, 7) === m);

function getCarryForwardForMonth(c: Customer, targetMonth: string): number {
  const priorMonths = Array.from(
    new Set(c.pay.map((p) => p.d.slice(0, 7)).filter((m) => m < targetMonth))
  ).sort();
  if (priorMonths.length === 0) return 0;

  let accCarry = 0;
  for (const m of priorMonths) {
    const expected = c.monthly + accCarry;
    const paidInM = recvInMonth(c, m);
    accCarry = Math.max(0, expected - paidInM);
  }
  const maxPossibleExtra = Math.max(0, rem(c) + recvInMonth(c, targetMonth) - c.monthly);
  return Math.min(accCarry, maxPossibleExtra);
}

function getDueStatus(
  c: Customer,
  monthStr: string
): 'late' | 'today' | 'upcoming' | null {
  if (!c.dueDay || hasMonthEntry(c, monthStr) || rem(c) <= 0) return null;
  const now = new Date();
  const currentMonth = now.toISOString().slice(0, 7);
  if (monthStr > currentMonth) return null;
  if (monthStr < currentMonth) return 'late';
  const todayDay = now.getDate();
  if (c.dueDay < todayDay) return 'late';
  if (c.dueDay === todayDay) return 'today';
  return 'upcoming';
}

function loadInitialCustomers(): Customer[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Fallback to seed data
  }
  return buildSeedCustomers();
}

export default function App() {
  const { isInstalled } = usePWAInstall();
  const [customers, setCustomers] = useState<Customer[]>(loadInitialCustomers);
  const [tab, setTab] = useState<Tab>('home');
  const [sel, setSel] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [mm, setMm] = useState(() => new Date().toISOString().slice(0, 7));

  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | null>(null);
  const confirmKey = useRef<string | null>(null);
  const confirmTimer = useRef<number | null>(null);

  // PIN Lock state
  const [savedPin, setSavedPin] = useState(() => {
    try {
      return localStorage.getItem(PIN_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [isUnlocked, setIsUnlocked] = useState(() => {
    try {
      return !localStorage.getItem(PIN_STORAGE_KEY);
    } catch {
      return true;
    }
  });
  const [pinAttempt, setPinAttempt] = useState('');
  const [newPinInput, setNewPinInput] = useState('');

  // Last Google Drive backup timestamp for 7-day reminder
  const [lastDriveBackupAt, setLastDriveBackupAt] = useState<string>(() => {
    try {
      return localStorage.getItem(LAST_DRIVE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [reminderBannerDismissed, setReminderBannerDismissed] = useState(false);

  // Detail payment inputs
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Monthly inline inputs keyed by customer id
  const [monthPayInputs, setMonthPayInputs] = useState<Record<string, string>>({});
  const [monthDateInputs, setMonthDateInputs] = useState<Record<string, string>>({});

  // Add/Edit form fields
  const [fn, setFn] = useState('');
  const [fp, setFp] = useState('');
  const [fphone, setFphone] = useState('');
  const [fDueDay, setFDueDay] = useState('');
  const [fGuarantorName, setFGuarantorName] = useState('');
  const [fGuarantorPhone, setFGuarantorPhone] = useState('');
  const [fCnic, setFCnic] = useState('');
  const [fc, setFc] = useState('');
  const [fpp, setFpp] = useState('');
  const [fd, setFd] = useState('0');
  const [fm, setFm] = useState('');
  const [fo, setFo] = useState('');
  const [ft, setFt] = useState('');
  const [fa, setFa] = useState('0');

  // Backup text
  const [impText, setImpText] = useState('');

  // Auto WhatsApp on monthly Save
  const [autoWhatsApp, setAutoWhatsApp] = useState(() => {
    try {
      return localStorage.getItem('qist_auto_wa') !== '0';
    } catch {
      return true;
    }
  });

  // Monthly bulk reminder settings & modal
  const [reminderDay, setReminderDay] = useState(() => {
    try {
      return localStorage.getItem('qist_rem_day') || String(new Date().getDate());
    } catch {
      return '1';
    }
  });
  const [reminderMsg, setReminderMsg] = useState(() => {
    try {
      return localStorage.getItem('qist_rem_msg') || DEFAULT_REMINDER_MSG;
    } catch {
      return DEFAULT_REMINDER_MSG;
    }
  });
  const [reminderModalOpen, setReminderModalOpen] = useState(false);
  const [reminderScope, setReminderScope] = useState<'pending' | 'all'>('pending');
  const [reminderSentMap, setReminderSentMap] = useState<Record<string, boolean>>({});

  // Receipt PDF preview modal
  const [receiptPreview, setReceiptPreview] = useState<{
    customer: Customer;
    dataUrl: string;
  } | null>(null);

  // Google Drive Auth & Backup state
  const [driveUser, setDriveUser] = useState<Pick<User, 'uid' | 'email'> | null>(null);
  const [driveToken, setDriveToken] = useState<string | null>(null);
  const [driveNeedsAuth, setDriveNeedsAuth] = useState(true);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveBackupInfo, setDriveBackupInfo] = useState<DriveBackupMeta | null>(null);
  const [driveGmailInput, setDriveGmailInput] = useState(() => {
    try {
      return localStorage.getItem('qist_drive_gmail') || '';
    } catch {
      return '';
    }
  });
  const [driveAutoBackup, setDriveAutoBackup] = useState(() => {
    try {
      return localStorage.getItem('qist_drive_auto_backup') !== '0';
    } catch {
      return true;
    }
  });
  const [driveAutoConfirmedFileId, setDriveAutoConfirmedFileId] = useState<string | null>(null);
  const lastAutoSavedSnapshotRef = useRef<string>('');
  const uploadQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const [driveRetryTick, setDriveRetryTick] = useState(0);
  const [driveConfirm, setDriveConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    isDanger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  // Multi-device Cloud Sync (by Contact Number) state
  const [authReady, setAuthReady] = useState(false);
  const [syncUser, setSyncUser] = useState<User | null>(null);
  const [syncWorkspace, setSyncWorkspace] = useState<WorkspaceMeta | null>(null);
  const [syncRole, setSyncRole] = useState<'owner' | 'editor' | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncPhoneInput, setSyncPhoneInput] = useState(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('sync');
      return p || '';
    } catch {
      return '';
    }
  });
  const [syncPinInput, setSyncPinInput] = useState('');
  const [syncShopInput, setSyncShopInput] = useState('QistNova');
  const [newSyncPinInput, setNewSyncPinInput] = useState('');
  const nativeApk = isNativeApp();
  const [syncAnonNeedsEnable, setSyncAnonNeedsEnable] = useState(false);
  const driveFileInputRef = useRef<HTMLInputElement | null>(null);
  const [syncMembers, setSyncMembers] = useState<WorkspaceMemberInfo[]>([]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(customers));
    } catch {
      // Ignore storage quota errors
    }
  }, [customers]);

  useEffect(() => {
    try {
      localStorage.setItem('qist_auto_wa', autoWhatsApp ? '1' : '0');
    } catch {
      // Ignore
    }
  }, [autoWhatsApp]);

  useEffect(() => {
    try {
      localStorage.setItem('qist_rem_day', reminderDay);
    } catch {
      // Ignore
    }
  }, [reminderDay]);

  useEffect(() => {
    try {
      localStorage.setItem('qist_rem_msg', reminderMsg);
    } catch {
      // Ignore
    }
  }, [reminderMsg]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(`qist_rem_sent_${mm}`);
      setReminderSentMap(saved ? (JSON.parse(saved) as Record<string, boolean>) : {});
    } catch {
      setReminderSentMap({});
    }
  }, [mm]);

  useEffect(() => {
    try {
      localStorage.setItem('qist_drive_gmail', driveGmailInput);
    } catch {
      // Ignore
    }
  }, [driveGmailInput]);

  useEffect(() => {
    try {
      localStorage.setItem('qist_drive_auto_backup', driveAutoBackup ? '1' : '0');
    } catch {
      // Ignore
    }
  }, [driveAutoBackup]);

  // Retry a pending backup when internet returns or the app is reopened
  useEffect(() => {
    const retry = () => {
      if (document.visibilityState === 'visible') setDriveRetryTick((n) => n + 1);
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, []);

  useEffect(() => {
    if (!nativeApk) return;
    let active = true;
    void (async () => {
      try {
        const session = await getNativeDriveSession();
        if (!active) return;
        setDriveUser({ uid: session.email, email: session.email });
        setDriveGmailInput(session.email);
        setDriveToken(session.accessToken);
        setDriveNeedsAuth(false);
        const existing = await findDriveBackupFile(session.accessToken);
        if (!active) return;
        setDriveBackupInfo(existing);
        const synced = readSyncedHash();
        // Auto backup only if this phone has already uploaded once
        if (existing && synced) {
          lastAutoSavedSnapshotRef.current = synced;
          setDriveAutoConfirmedFileId(existing.id);
          if (existing.modifiedTime) recordDriveBackupTime(existing.modifiedTime);
        }
      } catch {
        if (active) {
          setDriveUser(null);
          setDriveNeedsAuth(true);
        }
      }
    })();
    return () => { active = false; };
  }, [nativeApk, driveRetryTick]);

  useEffect(() => {
    if (nativeApk) return;
    const unsub = initDriveAuth(
      async (user, token) => {
        setDriveUser(user);
        setDriveToken(token);
        setDriveNeedsAuth(false);
        if (user.email) {
          setDriveGmailInput(user.email);
        }
        try {
          const meta = await findDriveBackupFile(token);
          setDriveBackupInfo(meta);
          if (meta?.modifiedTime) {
            recordDriveBackupTime(meta.modifiedTime);
          }
        } catch {
          // Ignore silent metadata check errors
        }
      },
      (user) => {
        setDriveUser(user);
        setDriveToken(null);
        setDriveNeedsAuth(true);
        setDriveAutoConfirmedFileId(null);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!driveAutoBackup || (!nativeApk && !driveToken) || !driveAutoConfirmedFileId) {
      return;
    }
    const snapshot = hashSnapshot(JSON.stringify(customers));
    // Never replace a backup with an empty list automatically
    if (customers.length === 0 || snapshot === lastAutoSavedSnapshotRef.current) {
      return;
    }

    const timer = window.setTimeout(async () => {
      let token: string | null = null;
      try { token = nativeApk ? await getNativeDriveAccessToken() : driveToken || getCachedDriveToken(); } catch { return; }
      if (!token) return;
      const payload = JSON.stringify(
        {
          app: 'QistNova',
          version: 1,
          exportedAt: new Date().toISOString(),
          customers,
        },
        null,
        2
      );
      try {
        // One upload at a time, so older data never lands after newer data
        const job = uploadQueueRef.current
          .catch(() => undefined)
          .then(() => saveBackupToDrive(token as string, payload, driveAutoConfirmedFileId));
        uploadQueueRef.current = job;
        const updated = await job;
        markSynced(snapshot);
        setDriveBackupInfo(updated);
        recordDriveBackupTime(updated.modifiedTime || new Date().toISOString());
      } catch (err) {
        if (err instanceof Error && err.message === 'AUTH_EXPIRED') {
          setDriveToken(null);
          setDriveNeedsAuth(true);
          setDriveAutoConfirmedFileId(null);
        }
        showToast('خودکار بیک اپ ناکام رہا، دوبارہ محفوظ کریں');
      }
    }, 500);

    return () => window.clearTimeout(timer);
  }, [customers, nativeApk, driveAutoBackup, driveToken, driveAutoConfirmedFileId, driveRetryTick]);

  useEffect(() => {
    try {
      const p = new URLSearchParams(window.location.search).get('sync');
      if (p) setTab('more');
    } catch {
      // Ignore URL parse error
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setSyncUser(user);
      setAuthReady(true);
      if (!user) {
        setSyncWorkspace(null);
        setSyncRole(null);
        setSyncMembers([]);
        return;
      }
      try {
        const profile = await fetchUserSyncProfile(user.uid);
        if (profile?.activePhoneKey) {
          const summary = await fetchWorkspaceSummary(profile.activePhoneKey, user.uid);
          if (summary) {
            setSyncWorkspace(summary.workspace);
            setSyncRole(summary.role);
          } else {
            setSyncWorkspace(null);
            setSyncRole(null);
          }
        }
      } catch {
        // Ignore auto-profile fetch failure; user can reconnect manually
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !syncUser?.uid || !syncWorkspace?.phoneKey) return;
    const unsub = subscribeWorkspaceCustomers(syncWorkspace.phoneKey, (cloudCustomers) => {
      setCustomers(cloudCustomers);
    });
    return () => unsub();
  }, [authReady, syncUser?.uid, syncWorkspace?.phoneKey]);

  function hashSnapshot(text: string): string {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return `${text.length}-${h >>> 0}`;
  }

  function readSyncedHash(): string {
    try {
      return localStorage.getItem('qist_drive_synced_hash') || '';
    } catch {
      return '';
    }
  }

  function markSynced(hash: string) {
    lastAutoSavedSnapshotRef.current = hash;
    try {
      localStorage.setItem('qist_drive_synced_hash', hash);
    } catch {
      // Ignore
    }
  }

  function recordDriveBackupTime(iso: string) {
    setLastDriveBackupAt(iso);
    try {
      localStorage.setItem(LAST_DRIVE_KEY, iso);
    } catch {
      // Ignore
    }
  }

  function showToast(msg: string) {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  }

  function confirmed(key: string): boolean {
    if (confirmKey.current === key) {
      confirmKey.current = null;
      if (confirmTimer.current) window.clearTimeout(confirmTimer.current);
      return true;
    }
    confirmKey.current = key;
    if (confirmTimer.current) window.clearTimeout(confirmTimer.current);
    confirmTimer.current = window.setTimeout(() => {
      confirmKey.current = null;
    }, 3000);
    showToast('تصدیق کے لیے دوبارہ دبائیں');
    return false;
  }

  function openDetail(id: string) {
    const c = customers.find((x) => x.id === id);
    setSel(id);
    if (c) {
      setPayAmount(String(Math.min(c.monthly, rem(c))));
      setPayDate(new Date().toISOString().slice(0, 10));
    }
    setTab('det');
  }

  function openForm(customerToEdit: Customer | null) {
    if (customerToEdit) {
      setEditId(customerToEdit.id);
      setFn(customerToEdit.name);
      setFp(customerToEdit.product);
      setFphone(customerToEdit.phone || '');
      setFDueDay(customerToEdit.dueDay ? String(customerToEdit.dueDay) : '');
      setFGuarantorName(customerToEdit.guarantorName || '');
      setFGuarantorPhone(customerToEdit.guarantorPhone || '');
      setFCnic(customerToEdit.cnic || '');
      setFc(String(customerToEdit.cost));
      setFpp(
        customerToEdit.cost
          ? String(+((customerToEdit.total / customerToEdit.cost - 1) * 100).toFixed(2))
          : ''
      );
      setFd(String(customerToEdit.down));
      setFm(String(customerToEdit.monthly));
      setFo(String(customerToEdit.months));
      setFt(String(customerToEdit.total));
      setFa(String(customerToEdit.paid));
    } else {
      setEditId(null);
      setFn('');
      setFp('');
      setFphone('');
      setFDueDay(String(new Date().getDate()));
      setFGuarantorName('');
      setFGuarantorPhone('');
      setFCnic('');
      setFc('');
      setFpp('');
      setFd('0');
      setFm('');
      setFo('');
      setFt('');
      setFa('0');
    }
    setTab('add');
  }

  function handleFormFieldChange(
    field: 'fc' | 'fpp' | 'fd' | 'fm' | 'fo' | 'ft',
    nextVal: string
  ) {
    const nextFc = field === 'fc' ? nextVal : fc;
    const nextFpp = field === 'fpp' ? nextVal : fpp;
    const nextFd = field === 'fd' ? nextVal : fd;
    const nextFm = field === 'fm' ? nextVal : fm;
    let nextFo = field === 'fo' ? nextVal : fo;
    let nextFt = field === 'ft' ? nextVal : ft;
    let updatedFpp = nextFpp;

    const num = (s: string) => Number(s) || 0;

    if ((field === 'fc' || field === 'fpp') && num(nextFc) && nextFpp !== '') {
      nextFt = String(Math.round(num(nextFc) * (1 + num(nextFpp) / 100)));
    }
    if (field === 'ft' && num(nextFc)) {
      updatedFpp = String(+((num(nextFt) / num(nextFc) - 1) * 100).toFixed(2));
    }
    if (['fc', 'fpp', 'fd', 'fm', 'ft'].includes(field) && num(nextFt) && num(nextFm)) {
      nextFo = String(Math.max(1, Math.ceil((num(nextFt) - num(nextFd)) / num(nextFm))));
    }

    if (field === 'fc') setFc(nextVal);
    if (field === 'fpp') setFpp(nextVal);
    else if (updatedFpp !== fpp) setFpp(updatedFpp);
    if (field === 'fd') setFd(nextVal);
    if (field === 'fm') setFm(nextVal);
    if (field === 'fo') setFo(nextVal);
    else if (nextFo !== fo) setFo(nextFo);
    if (field === 'ft') setFt(nextVal);
    else if (nextFt !== ft) setFt(nextFt);
  }

  function saveCustomer() {
    const num = (s: string) => Number(s) || 0;
    const name = fn.trim();
    if (!name || !num(fc) || !num(fm) || !num(fo)) {
      showToast('نام، چیز کی قیمت، ماہانہ قسط اور مہینے ضروری ہیں');
      return;
    }
    const parsedDue = Number(fDueDay);
    const dueDayVal =
      fDueDay.trim() && Number.isFinite(parsedDue) && parsedDue >= 1 && parsedDue <= 31
        ? Math.floor(parsedDue)
        : undefined;

    const totalSelling = num(ft) || num(fd) + num(fm) * num(fo);
    const payload = {
      name,
      product: fp.trim(),
      phone: fphone.trim(),
      dueDay: dueDayVal,
      guarantorName: fGuarantorName.trim() || undefined,
      guarantorPhone: fGuarantorPhone.trim() || undefined,
      cnic: fCnic.trim() || undefined,
      cost: num(fc),
      down: num(fd),
      monthly: num(fm),
      months: num(fo),
      total: totalSelling,
      paid: num(fa),
    };

    if (editId) {
      const existingCustomer = customers.find((c) => c.id === editId);
      const updatedCustomer: Customer = {
        ...(existingCustomer || { id: editId, pay: [] }),
        ...payload,
      };
      setCustomers((prev) => prev.map((c) => (c.id === editId ? updatedCustomer : c)));
      if (syncWorkspace && syncUser) {
        void upsertCloudCustomer(syncWorkspace.phoneKey, updatedCustomer, syncUser.uid);
      }
      setSel(editId);
      setEditId(null);
      setTab('det');
    } else {
      const nextNum =
        Math.max(0, ...customers.map((x) => Number(x.id.replace(/\D/g, '')) || 0)) + 1;
      const newId = `c${nextNum}`;
      const newCustomer: Customer = { id: newId, pay: [], ...payload };
      setCustomers((prev) => [...prev, newCustomer]);
      if (syncWorkspace && syncUser) {
        void upsertCloudCustomer(syncWorkspace.phoneKey, newCustomer, syncUser.uid);
      }
      setSel(newId);
      setPayAmount(
        String(Math.min(payload.monthly, Math.max(0, payload.total - payload.down - payload.paid)))
      );
      setTab('det');
    }
    showToast('ریکارڈ محفوظ ہو گیا');
  }

  function addPaymentToSelected() {
    if (!sel) return;
    const amount = Number(payAmount);
    if (!(amount > 0)) return;
    const current = customers.find((x) => x.id === sel);
    if (!current) return;
    const updatedCustomer: Customer = {
      ...current,
      pay: [...current.pay, { d: payDate, a: amount }],
    };
    setCustomers((prev) => prev.map((c) => (c.id === sel ? updatedCustomer : c)));
    if (syncWorkspace && syncUser) {
      void upsertCloudCustomer(syncWorkspace.phoneKey, updatedCustomer, syncUser.uid);
    }
    const nextRem = Math.max(0, rem(current) - amount);
    setPayAmount(String(Math.min(current.monthly, nextRem)));
    showToast('قسط جمع ہو گئی');
  }

  function deletePayment(index: number) {
    if (!sel || !confirmed(`delP${index}`)) return;
    const current = customers.find((x) => x.id === sel);
    if (!current) return;
    const updatedCustomer: Customer = {
      ...current,
      pay: current.pay.filter((_, i) => i !== index),
    };
    setCustomers((prev) => prev.map((c) => (c.id === sel ? updatedCustomer : c)));
    if (syncWorkspace && syncUser) {
      void upsertCloudCustomer(syncWorkspace.phoneKey, updatedCustomer, syncUser.uid);
    }
  }

  function deleteCustomer() {
    if (!sel || !confirmed('delC')) return;
    const deletedId = sel;
    setCustomers((prev) => prev.filter((c) => c.id !== deletedId));
    if (syncWorkspace && syncUser) {
      void deleteCloudCustomer(syncWorkspace.phoneKey, deletedId);
    }
    setSel(null);
    setTab('list');
    showToast('ریکارڈ ختم ہو گیا');
  }

  function formatWaDigits(rawPhone: string): string {
    let digits = rawPhone.replace(/[^0-9+]/g, '');
    if (digits.startsWith('0')) digits = `92${digits.slice(1)}`;
    else if (digits.startsWith('3')) digits = `92${digits}`;
    return digits.replace('+', '');
  }

  function openWhatsAppUrl(rawPhone: string, prefillText?: string) {
    const digits = formatWaDigits(rawPhone);
    if (!digits) {
      showToast('فون نمبر درست نہیں ہے');
      return;
    }
    const url = prefillText
      ? `https://wa.me/${digits}?text=${encodeURIComponent(prefillText)}`
      : `https://wa.me/${digits}`;
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  }

  function sendEntryRecordToWhatsApp(c: Customer, entryDate: string, entryAmount: number) {
    const prevGot = (c.down || 0) + got(c);
    const totalGotAfter = prevGot + entryAmount;
    const remainingAfter = Math.max(0, c.total - totalGotAfter);
    const msg =
      `السلام علیکم ${c.name}،\n` +
      `ماہانہ قسط ریکارڈ (${entryDate})\n` +
      `دیا (کل): Rs. ${formatNum(c.total)}\n` +
      `آج ملا: Rs. ${formatNum(entryAmount)}\n` +
      `کل ملا: Rs. ${formatNum(totalGotAfter)}\n` +
      `بقایا رقم: Rs. ${formatNum(remainingAfter)}`;
    openWhatsAppUrl(c.phone || '', msg);
  }

  function buildMonthlyRow(c: Customer): MonthlyReportRow {
    const r = recvInMonth(c, mm);
    const carryForward = getCarryForwardForMonth(c, mm);
    const due = Math.min(c.monthly + carryForward, rem(c) + r);
    const isBlue = hasMonthEntry(c, mm);
    return {
      c,
      due,
      carryForward,
      r,
      left: Math.max(0, due - r),
      isBlue,
    };
  }

  function saveMonthPayment(id: string) {
    const c = customers.find((x) => x.id === id);
    if (!c) return;
    const row = buildMonthlyRow(c);
    const defaultInput = String(row.left);
    const rawVal = (monthPayInputs[id] !== undefined ? monthPayInputs[id] : defaultInput).trim();
    const a = Number(rawVal);

    if (rawVal === '' || !Number.isFinite(a) || a < 0 || a > row.left) {
      showToast(`رقم 0 سے ${formatNum(row.left)} کے درمیان ہونی چاہیے`);
      return;
    }

    const defaultDate = `${mm}-${String(new Date().getDate()).padStart(2, '0')}`;
    const dt = monthDateInputs[id] || defaultDate;

    let updatedCustomer: Customer = c;
    if (a === 0) {
      const alreadyHasEntry = c.pay.some((p) => p.d.slice(0, 7) === mm);
      if (!alreadyHasEntry) {
        updatedCustomer = { ...c, pay: [...c.pay, { d: dt, a: 0 }] };
      }
    } else {
      const cleanedPay = c.pay.filter((p) => !(p.d.slice(0, 7) === mm && p.a === 0));
      updatedCustomer = { ...c, pay: [...cleanedPay, { d: dt, a }] };
    }

    setCustomers((prev) => prev.map((item) => (item.id === id ? updatedCustomer : item)));
    if (syncWorkspace && syncUser && updatedCustomer !== c) {
      void upsertCloudCustomer(syncWorkspace.phoneKey, updatedCustomer, syncUser.uid);
    }

    setMonthPayInputs((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });

    if (autoWhatsApp) {
      if (c.phone && c.phone.trim()) {
        sendEntryRecordToWhatsApp(c, dt, a);
        showToast('اندراج محفوظ ہو گیا اور واٹس ایپ کھل رہا ہے');
      } else {
        showToast('اندراج محفوظ ہو گیا (واٹس ایپ کے لیے فون نمبر شامل کریں)');
      }
    } else {
      showToast(a === 0 ? '0 وصولی محفوظ ہو گئی' : 'وصولی محفوظ ہو گئی');
    }
  }

  function contactCustomer(id: string, kind: 'wa' | 'call' | 'sms') {
    const c = customers.find((x) => x.id === id);
    if (!c) return;
    const p = String(c.phone || '').trim();
    if (!p) {
      showToast('پہلے تبدیلی میں گاہک کا فون نمبر شامل کریں');
      openForm(c);
      return;
    }
    if (window.Android?.openContact) {
      window.Android.openContact(kind, p);
      return;
    }
    if (kind === 'wa') {
      openWhatsAppUrl(p);
      return;
    }
    let digits = p.replace(/[^0-9+]/g, '');
    if (digits.startsWith('0')) digits = `92${digits.slice(1)}`;
    else if (digits.startsWith('3')) digits = `92${digits}`;
    if (!digits) {
      showToast('فون نمبر درست نہیں ہے');
      return;
    }
    const href = kind === 'call' ? `tel:${digits}` : `sms:${digits}`;
    const a = document.createElement('a');
    a.href = href;
    a.click();
  }

  function customerReceipt(id: string) {
    const c = customers.find((x) => x.id === id);
    if (!c) return;
    const { dataUrl } = renderReceiptImage(c);
    setReceiptPreview({ customer: c, dataUrl });
  }

  async function handleDownloadPreviewPdf(c: Customer) {
    if (window.Android?.createReceipt) {
      const ledger = buildCustomerLedger(c);
      window.Android.createReceipt(
        JSON.stringify({
          name: c.name,
          down: c.down || 0,
          given: ledger.totalGave,
          received: ledger.totalGot,
          remaining: ledger.remaining,
          date: new Date().toLocaleDateString('en-PK'),
        })
      );
      return;
    }
    if (nativeApk) {
      try {
        const { base64, fileName } = getReceiptPdfBase64(c);
        const shared = await saveAndShareBase64File(
          fileName,
          base64,
          'اردو کھاتہ رسید PDF',
          `${c.name} - اردو کھاتہ رسید`
        );
        if (shared) {
          showToast('رسید PDF محفوظ یا شیئر کرنے کے لیے تیار ہے');
        }
      } catch {
        showToast('PDF محفوظ کرنے میں مسئلہ آیا');
      }
      return;
    }
    downloadReceiptPdf(c);
    showToast('اردو رسید PDF ڈاؤن لوڈ ہو گئی');
  }

  async function handleSharePreviewWhatsApp(c: Customer) {
    const p = String(c.phone || '').trim();
    if (!p) {
      setReceiptPreview(null);
      showToast('پہلے گاہک کا فون نمبر شامل کریں');
      openForm(c);
      return;
    }

    const ledger = buildCustomerLedger(c);
    const caption =
      `السلام علیکم ${c.name}،\n` +
      `رسید کھاتہ\n` +
      `کل دیا: Rs. ${formatNum(ledger.totalGave)}\n` +
      `کل ملا: Rs. ${formatNum(ledger.totalGot)}\n` +
      `بقایا رقم: Rs. ${formatNum(ledger.remaining)}`;

    if (nativeApk) {
      try {
        const { base64, fileName } = getReceiptPdfBase64(c);
        const shared = await saveAndShareBase64File(
          fileName,
          base64,
          'PDF واٹس ایپ پر بھیجیں',
          caption
        );
        if (shared) {
          showToast('کھاتہ PDF شیئر ہو گئی');
        }
      } catch {
        openWhatsAppUrl(p, caption);
      }
      return;
    }

    const { file, fileName } = createReceiptPdfFile(c);

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      try {
        await navigator.share({
          files: [file],
          title: fileName,
          text: caption,
        });
        showToast('کھاتہ PDF شیئر ہو گئی');
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
      }
    }

    downloadReceiptPdf(c);
    openWhatsAppUrl(p, caption);
    showToast(`${fileName} ڈاؤن لوڈ ہو گئی — واٹس ایپ میں فائل منسلک کر کے بھیج دیں`);
  }

  async function exportBackup() {
    const t = JSON.stringify(
      {
        app: 'QistNova',
        version: 1,
        exportedAt: new Date().toISOString(),
        customers,
      },
      null,
      2
    );
    if (window.Android?.saveBackup) {
      window.Android.saveBackup(t);
      return;
    }
    const fileName = `QistNova-Backup-${new Date().toISOString().slice(0, 10)}.json`;
    if (nativeApk) {
      try {
        const shared = await saveAndShareTextFile(
          fileName,
          t,
          'application/json',
          'QistNova بیک اپ محفوظ کریں',
          'QistNova بیک اپ فائل'
        );
        if (shared) {
          showToast('بیک اپ محفوظ یا شیئر کرنے کے لیے تیار ہے');
        }
      } catch {
        showToast('بیک اپ محفوظ کرنے میں مسئلہ آیا');
      }
      return;
    }
    const blob = new Blob([t], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function applyBackup(raw: string, confirmKeyName: string) {
    try {
      const parsed = JSON.parse(raw);
      const records = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.customers)
          ? parsed.customers
          : null;
      if (
        !records ||
        records.some((c: unknown) => !c || typeof c !== 'object' || !('id' in c) || !('name' in c))
      ) {
        throw new Error('invalid');
      }
      if (!confirmed(confirmKeyName)) {
        return;
      }
      const nextRecords = records as Customer[];
      setCustomers(nextRecords);
      if (syncWorkspace && syncUser) {
        void replaceAllCloudCustomers(syncWorkspace.phoneKey, nextRecords, syncUser.uid);
      }
      setTab('home');
      setSel(null);
      showToast('بیک اپ بحال ہو گیا');
    } catch {
      showToast('بیک اپ فائل یا عبارت درست نہیں ہے');
    }
  }

  function restoreFromFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        applyBackup(reader.result, 'restore-file');
      }
    };
    reader.onerror = () => showToast('فائل پڑھی نہیں جا سکی');
    reader.readAsText(file);
  }

  function renderCustomerCard(c: Customer) {
    const r = rem(c);
    const p = c.total ? Math.min(100, ((c.down + got(c)) / c.total) * 100) : 0;
    const currentMonthStr = new Date().toISOString().slice(0, 7);
    const dueStatus = getDueStatus(c, currentMonthStr);

    return (
      <div key={c.id} className="c item" onClick={() => openDetail(c.id)}>
        <div className="row">
          <div style={{ minWidth: 0 }}>
            <b style={{ fontSize: 15 }}>{c.name}</b>
            <div className="meta-line">
              {c.product && <span>{c.product}</span>}
              {c.product && <span aria-hidden="true">·</span>}
              <span className="num">{formatNum(c.monthly)}/ماہ</span>
              <span aria-hidden="true">·</span>
              <span className="num">{c.months} مہینے</span>
              {c.dueDay && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>تاریخ {c.dueDay}</span>
                </>
              )}
            </div>
          </div>
          <div style={{ textAlign: 'left', flexShrink: 0 }}>
            <div className={`num ${r ? 'neg' : 'pos'}`} style={{ fontSize: 16 }}>
              <b>{r ? formatNum(r) : 'مکمل'}</b>
            </div>
            <div className="meta-line" style={{ justifyContent: 'flex-end', marginTop: 1 }}>
              {dueStatus === 'late' && <span className="status-label neg">لیٹ</span>}
              {dueStatus === 'today' && <span className="status-label am">آج تاریخ</span>}
              {(dueStatus === 'late' || dueStatus === 'today') && <span aria-hidden="true">·</span>}
              <span className={`status-label ${r ? 'neg' : 'pos'}`}>
                {r ? 'بقایا' : 'ادا'}
              </span>
            </div>
          </div>
        </div>
        <div className="bar">
          <i style={{ width: `${p}%` }} />
        </div>
      </div>
    );
  }

  function needsDriveBackupReminder(): boolean {
    if (reminderBannerDismissed) return false;
    if (!lastDriveBackupAt) return true;
    const ageMs = Date.now() - new Date(lastDriveBackupAt).getTime();
    return Number.isNaN(ageMs) || ageMs > 7 * 24 * 60 * 60 * 1000;
  }

  function renderHome() {
    const active = customers.filter((c) => rem(c) > 0);
    const sum = (fnSum: (c: Customer) => number) => customers.reduce((a, c) => a + fnSum(c), 0);
    const tot = sum((c) => c.total);
    const cost = sum((c) => c.cost);
    const pr = sum(prof);
    const rc = sum((c) => c.down + got(c));
    const rm = sum(rem);
    const monExpected = active.reduce((a, c) => a + Math.min(c.monthly, rem(c)), 0);
    const earned = sum((c) => (c.total ? prof(c) * Math.min(1, (c.down + got(c)) / c.total) : 0));
    const top = [...active].sort((a, b) => rem(b) - rem(a)).slice(0, 5);
    const recoveryPct = tot > 0 ? Math.min(100, Math.round((rc / tot) * 100)) : 0;

    const currentMonthStr = new Date().toISOString().slice(0, 7);
    const dueOrLate = active.filter((c) => {
      const st = getDueStatus(c, currentMonthStr);
      return st === 'late' || st === 'today';
    });

    // Build last 6 recorded months for visual collection bar chart
    const monthAgg: Record<string, number> = {};
    customers.forEach((c) =>
      c.pay.forEach((p) => {
        const m = p.d.slice(0, 7);
        if (m) monthAgg[m] = (monthAgg[m] || 0) + p.a;
      })
    );
    const chartMonths = Object.keys(monthAgg)
      .sort()
      .slice(-6);
    const maxChartVal = Math.max(1, ...chartMonths.map((m) => monthAgg[m] || 0));

    const ringRadius = 38;
    const ringCircumference = 2 * Math.PI * ringRadius;
    const ringOffset = ringCircumference * (1 - recoveryPct / 100);

    return (
      <>
        <h1 className="mobile-page-heading">ڈیش بورڈ</h1>

        {needsDriveBackupReminder() && (
          <div className="notice-banner">
            <div>
              <b style={{ fontSize: 13.5 }}>گوگل ڈرائیو بیک اپ یاد دہانی</b>
              <div className="k">
                {lastDriveBackupAt
                  ? 'گوگل ڈرائیو پر بیک اپ کیے 7 دن سے زیادہ ہو گئے ہیں۔'
                  : 'ابھی تک گوگل ڈرائیو پر بیک اپ محفوظ نہیں ہوا۔'}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              <button style={{ minHeight: 34, padding: '6px 12px', fontSize: 12 }} onClick={() => setTab('more')}>
                بیک اپ کریں
              </button>
              <button
                className="s"
                style={{ minHeight: 34, padding: '6px 10px', fontSize: 12 }}
                onClick={() => setReminderBannerDismissed(true)}
                aria-label="بند کریں"
              >
                ✕
              </button>
            </div>
          </div>
        )}

        <div className="hero-dashboard-grid">
          <div className="hero-card">
            <div style={{ minWidth: 0 }}>
              <div className="k">اس ماہ متوقع وصولی</div>
              <div className="v-lg pos num" style={{ marginTop: 4 }}>
                {formatNum(monExpected)}
              </div>
              <div className="meta-line" style={{ marginTop: 8 }}>
                <span>{active.length} فعال کھاتے</span>
                <span aria-hidden="true">·</span>
                <span>{customers.length - active.length} مکمل</span>
                <span aria-hidden="true">·</span>
                <span>{customers.length} کل گاہک</span>
              </div>
              <div className="fl" style={{ marginTop: 14, marginBottom: 0 }}>
                <button
                  style={{ minHeight: 36, padding: '7px 14px', fontSize: 13 }}
                  onClick={() => setTab('mon')}
                >
                  ماہانہ وصولی کھولیں
                </button>
                <button
                  className="s"
                  style={{ minHeight: 36, padding: '7px 14px', fontSize: 13 }}
                  onClick={() => openForm(null)}
                >
                  <Plus size={15} /> نیا گاہک
                </button>
              </div>
            </div>

            <div style={{ textAlign: 'center', flexShrink: 0 }}>
              <svg width="96" height="96" viewBox="0 0 96 96" aria-label={`وصولی کی شرح ${recoveryPct}%`}>
                <circle
                  cx="48"
                  cy="48"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--bd)"
                  strokeWidth="8"
                />
                <circle
                  cx="48"
                  cy="48"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--ac)"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  transform="rotate(-90 48 48)"
                />
                <text
                  x="48"
                  y="47"
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill="var(--tx)"
                  fontSize="18"
                  fontWeight="700"
                >
                  {recoveryPct}%
                </text>
              </svg>
              <div className="k">کل وصولی</div>
            </div>
          </div>

          <div className="c chart-wrap">
            <div className="row">
              <div>
                <b style={{ fontSize: 14 }}>ماہانہ وصولی کا خلاصہ</b>
                <div className="k">گزشتہ مہینوں میں جمع شدہ قسطیں</div>
              </div>
              <button
                className="s"
                style={{ minHeight: 32, padding: '4px 10px', fontSize: 12 }}
                onClick={() => setTab('mon')}
              >
                تفصیل
              </button>
            </div>
            {chartMonths.length > 0 ? (
              <div className="chart-bars">
                {chartMonths.map((m) => {
                  const val = monthAgg[m] || 0;
                  const pct = Math.max(8, Math.round((val / maxChartVal) * 100));
                  return (
                    <div
                      key={m}
                      className="chart-col"
                      onClick={() => {
                        setMm(m);
                        setTab('mon');
                      }}
                      title={`${monthLabel(m)}: ${formatNum(val)}`}
                    >
                      <span className="k num" style={{ fontSize: 10 }}>
                        {val >= 1000 ? `${Math.round(val / 1000)}k` : formatNum(val)}
                      </span>
                      <div className="chart-track">
                        <div className="chart-fill" style={{ height: `${pct}%` }} />
                      </div>
                      <span className="chart-lbl">{URDU_MONTHS[Number(m.slice(5)) - 1]}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="k" style={{ padding: '24px 0', textAlign: 'center' }}>
                ماہانہ وصولی کا اندراج ہونے پر چارٹ یہاں نظر آئے گا
              </div>
            )}
          </div>
        </div>

        <div className="kpi-strip">
          <div className="c">
            <div className="k">کل بقایا</div>
            <div className="v neg">{formatNum(rm)}</div>
            <div className="k">کل فروخت {formatNum(tot)}</div>
          </div>
          <div className="c">
            <div className="k">کل وصول شدہ</div>
            <div className="v pos">{formatNum(rc)}</div>
            <div className="k">قیمتِ خرید {formatNum(cost)}</div>
          </div>
          <div className="c">
            <div className="k">کل منافع</div>
            <div className="v">{formatNum(pr)}</div>
            <div className="k">لاگت پر {cost ? ((pr / cost) * 100).toFixed(1) : '0.0'}%</div>
          </div>
          <div className="c">
            <div className="k">وصول شدہ منافع</div>
            <div className="v pos">{formatNum(earned)}</div>
            <div className="k">محفوظ شدہ منافع</div>
          </div>
        </div>

        <div className="two-col-grid">
          <div>
            <div className="sec-head">
              <h2 className="sec">آج یا لیٹ قسطیں ({dueOrLate.length})</h2>
              {dueOrLate.length > 0 && (
                <button
                  className="s"
                  style={{ minHeight: 32, padding: '4px 10px', fontSize: 12 }}
                  onClick={() => {
                    setFilter('late');
                    setTab('list');
                  }}
                >
                  سب دیکھیں
                </button>
              )}
            </div>
            {dueOrLate.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {dueOrLate.slice(0, 5).map(renderCustomerCard)}
              </div>
            ) : (
              <div className="c">
                <div className="k">اس وقت کوئی قسط لیٹ یا آج کی تاریخ پر باقی نہیں ہے۔</div>
              </div>
            )}
          </div>

          <div>
            <div className="sec-head">
              <h2 className="sec">سب سے زیادہ بقایا</h2>
              <button
                className="s"
                style={{ minHeight: 32, padding: '4px 10px', fontSize: 12 }}
                onClick={() => {
                  setFilter('big');
                  setTab('list');
                }}
              >
                مکمل فہرست
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {top.map(renderCustomerCard)}
            </div>
          </div>
        </div>
      </>
    );
  }

  function renderList() {
    const currentMonthStr = new Date().toISOString().slice(0, 7);
    let listData = customers.filter((c) =>
      `${c.name} ${c.product} ${c.id} ${c.phone || ''} ${c.guarantorName || ''} ${c.cnic || ''}`
        .toLowerCase()
        .includes(query.toLowerCase())
    );
    if (filter === 'act') listData = listData.filter((c) => rem(c) > 0);
    if (filter === 'clr') listData = listData.filter((c) => rem(c) === 0);
    if (filter === 'big') listData = [...listData].sort((a, b) => rem(b) - rem(a));
    if (filter === 'late') {
      listData = listData.filter((c) => {
        const st = getDueStatus(c, currentMonthStr);
        return st === 'late' || st === 'today';
      });
    }

    const filterBtn = (k: FilterMode, label: string) => (
      <button className={filter === k ? 'active' : ''} onClick={() => setFilter(k)}>
        {label}
      </button>
    );

    return (
      <>
        <h1 className="mobile-page-heading">گاہکوں کی فہرست</h1>
        <input
          placeholder="نام، چیز، فون یا شناختی کارڈ تلاش کریں..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="seg-bar">
          {filterBtn('all', 'سب')}
          {filterBtn('act', 'فعال')}
          {filterBtn('clr', 'مکمل')}
          {filterBtn('big', 'زیادہ بقایا')}
          {filterBtn('late', 'لیٹ / آج قسط')}
        </div>
        {listData.length ? (
          <div className="list-grid">{listData.map(renderCustomerCard)}</div>
        ) : (
          <div className="c">
            <p className="k" style={{ margin: 0 }}>
              کوئی ریکارڈ نہیں ملا
            </p>
          </div>
        )}
      </>
    );
  }

  function renderDetail() {
    const c = customers.find((x) => x.id === sel);
    if (!c) return renderList();
    const r = rem(c);

    return (
      <>
        <div className="row" style={{ marginBottom: 14 }}>
          <div>
            <button className="s" onClick={() => setTab('list')}>
              <ArrowRight size={15} /> واپس فہرست
            </button>
            <h1 style={{ margin: '10px 0 2px', fontSize: 22 }}>{c.name}</h1>
            <div className="meta-line">
              <span>{c.product || 'چیز درج نہیں'}</span>
              <span aria-hidden="true">·</span>
              <span className="mono">{c.id.toUpperCase()}</span>
              {c.phone && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="num">{c.phone}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="fl" style={{ marginBottom: 14 }}>
          <button className="s" onClick={() => contactCustomer(c.id, 'wa')}>
            <MessageCircle size={15} /> واٹس ایپ
          </button>
          <button className="s" onClick={() => contactCustomer(c.id, 'call')}>
            <Phone size={15} /> کال
          </button>
          <button className="s" onClick={() => contactCustomer(c.id, 'sms')}>
            <MessageSquare size={15} /> میسج
          </button>
          <button onClick={() => customerReceipt(c.id)}>
            <FileText size={15} /> رسید PDF
          </button>
        </div>

        <div className="kpi-strip">
          <div className="c">
            <div className="k">بقایا</div>
            <div className="v neg">{formatNum(r)}</div>
          </div>
          <div className="c">
            <div className="k">وصول</div>
            <div className="v pos">{formatNum(c.down + got(c))}</div>
          </div>
          <div className="c">
            <div className="k">کل قیمت</div>
            <div className="v">{formatNum(c.total)}</div>
          </div>
          <div className="c">
            <div className="k">منافع</div>
            <div className="v">{formatNum(prof(c))}</div>
            <div className="k">{c.cost ? ((prof(c) / c.cost) * 100).toFixed(1) : '0.0'}%</div>
          </div>
        </div>

        <div className="two-col-grid">
          <div className="c">
            <b style={{ fontSize: 14 }}>کھاتہ اور ضامن کی تفصیل</b>
            <table style={{ marginTop: 8 }}>
              <tbody>
                <tr>
                  <td>قسط کی تاریخ (ہر ماہ)</td>
                  <td align="left">{c.dueDay ? `${c.dueDay} تاریخ` : 'مقرر نہیں'}</td>
                </tr>
                {c.guarantorName && (
                  <tr>
                    <td>ضامن کا نام</td>
                    <td align="left">{c.guarantorName}</td>
                  </tr>
                )}
                {c.guarantorPhone && (
                  <tr>
                    <td>ضامن کا فون</td>
                    <td align="left" className="num">
                      {c.guarantorPhone}
                    </td>
                  </tr>
                )}
                {c.cnic && (
                  <tr>
                    <td>شناختی کارڈ</td>
                    <td align="left" className="num">
                      {c.cnic}
                    </td>
                  </tr>
                )}
                <tr>
                  <td>چیز کی قیمت</td>
                  <td align="left" className="num">
                    {formatNum(c.cost)}
                  </td>
                </tr>
                <tr>
                  <td>ایڈوانس</td>
                  <td align="left" className="num">
                    {formatNum(c.down)}
                  </td>
                </tr>
                <tr>
                  <td>ماہانہ قسط</td>
                  <td align="left" className="num">
                    {formatNum(c.monthly)}
                  </td>
                </tr>
                <tr>
                  <td>کل مہینے</td>
                  <td align="left" className="num">
                    {c.months}
                  </td>
                </tr>
                <tr>
                  <td>پہلے کی وصولی</td>
                  <td align="left" className="num">
                    {formatNum(c.paid)}
                  </td>
                </tr>
                <tr>
                  <td>باقی قسطیں (اندازاً)</td>
                  <td align="left" className="num">
                    {c.monthly ? (r / c.monthly).toFixed(1) : '0.0'}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="c">
              <b style={{ fontSize: 14 }}>نئی قسط جمع کریں</b>
              <label>رقم</label>
              <input
                type="number"
                inputMode="numeric"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
              />
              <label>تاریخ</label>
              <input type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
              <div style={{ marginTop: 12 }}>
                <button style={{ width: '100%' }} onClick={addPaymentToSelected} disabled={!r}>
                  جمع کریں
                </button>
              </div>
            </div>

            <div className="c">
              <b style={{ fontSize: 14 }}>وصولی کی تاریخ</b>
              {c.pay.length ? (
                <table style={{ marginTop: 8 }}>
                  <tbody>
                    {[...c.pay].reverse().map((p, idx) => {
                      const origIndex = c.pay.length - 1 - idx;
                      return (
                        <tr key={`${p.d}-${origIndex}`}>
                          <td className="num">{p.d}</td>
                          <td align="left" className="num">
                            {p.a === 0 ? '0 (نہیں ملی)' : formatNum(p.a)}
                          </td>
                          <td align="left">
                            <button
                              type="button"
                              onClick={() => deletePayment(origIndex)}
                              style={{
                                background: 'none',
                                color: 'var(--rd)',
                                padding: 0,
                                minHeight: 28,
                                fontWeight: 500,
                              }}
                            >
                              ہٹائیں
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              ) : (
                <div className="k" style={{ marginTop: 8 }}>
                  ابھی کوئی نئی ادائیگی نہیں
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="row" style={{ marginTop: 16 }}>
          <button className="s" onClick={() => openForm(c)}>
            ریکارڈ میں تبدیلی کریں
          </button>
          <button className="d" onClick={deleteCustomer}>
            کھاتہ ختم کریں
          </button>
        </div>
      </>
    );
  }

  function renderMonthly() {
    const rows = customers
      .map(buildMonthlyRow)
      .filter((x) => x.due > 0)
      .sort((a, b) => Number(a.isBlue) - Number(b.isBlue));

    const sumRows = (fnSum: (x: MonthlyReportRow) => number) =>
      rows.reduce((a, x) => a + fnSum(x), 0);
    const E = sumRows((x) => x.due);
    const R = sumRows((x) => x.r);
    const L = sumRows((x) => x.left);
    const P = sumRows((x) => (x.r * prof(x.c)) / Math.max(1, x.c.total));

    const monthTotals: Record<string, { r: number; p: number }> = {};
    customers.forEach((c) =>
      c.pay.forEach((p) => {
        const m = p.d.slice(0, 7);
        if (!monthTotals[m]) monthTotals[m] = { r: 0, p: 0 };
        monthTotals[m].r += p.a;
        monthTotals[m].p += (p.a * prof(c)) / Math.max(1, c.total);
      })
    );
    const keys = Object.keys(monthTotals).sort().reverse();
    const defaultDate = `${mm}-${String(new Date().getDate()).padStart(2, '0')}`;
    const blueCount = rows.filter((x) => x.isBlue).length;
    const redCount = rows.length - blueCount;

    return (
      <>
        <h1 className="mobile-page-heading">ماہانہ حساب</h1>
        <div className="mn">
          <button className="s" onClick={() => setMm(shiftMonth(mm, -1))} aria-label="پچھلا مہینہ">
            <ChevronRight size={17} />
          </button>
          <b>{monthLabel(mm)}</b>
          <button className="s" onClick={() => setMm(shiftMonth(mm, 1))} aria-label="اگلا مہینہ">
            <ChevronLeft size={17} />
          </button>
        </div>
        <div className="g g-4" style={{ marginBottom: 14 }}>
          <div className="c">
            <div className="k">اس ماہ کی قسط</div>
            <div className="v">{formatNum(E)}</div>
          </div>
          <div className="c">
            <div className="k">منافع (وصولی پر)</div>
            <div className="v pos">{formatNum(P)}</div>
          </div>
          <div className="c rb">
            <div className="k">وصول شدہ</div>
            <div className="v bl">{formatNum(R)}</div>
          </div>
          <div className="c rr">
            <div className="k">باقی</div>
            <div className="v neg">{formatNum(L)}</div>
          </div>
        </div>

        <div className="two-col-grid" style={{ marginBottom: 14 }}>
          <div className="c">
            <div className="row">
              <div>
                <b>محفوظ کرنے پر سیدھا واٹس ایپ</b>
                <div className="k">رقم محفوظ کرتے ہی گاہک کے واٹس ایپ پر اندراج کھلے</div>
              </div>
              <button
                className={autoWhatsApp ? '' : 's'}
                style={{ minHeight: 36, padding: '6px 14px', fontSize: 13 }}
                onClick={() => setAutoWhatsApp((v) => !v)}
              >
                {autoWhatsApp ? 'آن' : 'آف'}
              </button>
            </div>
            <div style={{ height: 1, background: 'var(--bd)', margin: '12px 0' }} />
            <div className="row">
              <div>
                <b>ماہانہ رپورٹ ڈاؤن لوڈ</b>
                <div className="k">اس ماہ کی مکمل وصولی، بقایا اور منافع</div>
              </div>
            </div>
            <div className="fl" style={{ marginBottom: 0 }}>
              <button
                className="s"
                onClick={() => {
                  const file = downloadMonthlyReportPdf(mm, monthLabel(mm), rows, {
                    expected: E,
                    received: R,
                    remaining: L,
                    profit: P,
                  });
                  showToast(`${file} ڈاؤن لوڈ ہو گئی`);
                }}
              >
                <Download size={15} /> رپورٹ PDF
              </button>
              <button
                className="s"
                onClick={() => {
                  const file = downloadMonthlyReportCsv(mm, rows, {
                    expected: E,
                    received: R,
                    remaining: L,
                    profit: P,
                  });
                  showToast(`${file} ڈاؤن لوڈ ہو گئی`);
                }}
              >
                <FileSpreadsheet size={15} /> رپورٹ Excel / CSV
              </button>
            </div>
          </div>

          <div className="c">
            <div className="row">
              <div>
                <b>ماہانہ قسط یاد دہانی</b>
                <div className="k">
                  ہر ماہ کی {reminderDay} تاریخ کو تمام گاہکوں کو قسط کا پیغام بھیجیں
                </div>
              </div>
              {Number(reminderDay) === new Date().getDate() && (
                <span className="status-label pos">آج تاریخ ہے</span>
              )}
            </div>
            <div className="row row-wrap" style={{ marginTop: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="k" style={{ whiteSpace: 'nowrap' }}>
                  ہر ماہ تاریخ:
                </span>
                <select
                  value={reminderDay}
                  onChange={(e) => setReminderDay(e.target.value)}
                  style={{ width: 80, minHeight: 38, padding: 6 }}
                >
                  {Array.from({ length: 31 }, (_, i) => String(i + 1)).map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
              <button onClick={() => setReminderModalOpen(true)}>
                <Send size={15} /> سب کو میسج بھیجیں
              </button>
            </div>
          </div>
        </div>

        <div className="sec-head">
          <h2 className="sec">
            گاہک ({blueCount} وصول · {redCount} باقی)
          </h2>
        </div>
        {rows.length ? (
          <div className="list-grid">
            {rows.map((x) => {
              const dueStatus = getDueStatus(x.c, mm);
              return (
                <div
                  key={x.c.id}
                  className={`c item ${x.isBlue ? 'rb' : 'rr'}`}
                  onClick={() => openDetail(x.c.id)}
                >
                  <div className="row">
                    <div style={{ minWidth: 0 }}>
                      <b>{x.c.name}</b>
                      <div className="meta-line">
                        {x.c.product && <span>{x.c.product}</span>}
                        {x.c.product && <span aria-hidden="true">·</span>}
                        <span className="num">
                          {x.carryForward > 0
                            ? `قسط ${formatNum(x.c.monthly)} + پچھلا ${formatNum(x.carryForward)} = ${formatNum(x.due)}`
                            : `قسط ${formatNum(x.due)}`}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="num">باقی {formatNum(x.left)}</span>
                      </div>
                      {x.c.dueDay && (
                        <div className="k">مقررہ تاریخ: ہر ماہ کی {x.c.dueDay}</div>
                      )}
                    </div>
                    <div style={{ textAlign: 'left', flexShrink: 0 }}>
                      <div className={`num ${x.isBlue ? 'bl' : 'neg'}`} style={{ fontSize: 16 }}>
                        <b>{x.isBlue ? formatNum(x.r) : formatNum(x.left)}</b>
                      </div>
                      <div className="meta-line" style={{ justifyContent: 'flex-end', marginTop: 1 }}>
                        {dueStatus === 'late' && <span className="status-label neg">لیٹ</span>}
                        {dueStatus === 'today' && <span className="status-label am">آج تاریخ</span>}
                        {(dueStatus === 'late' || dueStatus === 'today') && (
                          <span aria-hidden="true">·</span>
                        )}
                        <span className={`status-label ${x.isBlue ? 'bl' : 'neg'}`}>
                          {x.isBlue ? 'وصول' : 'بقایا'}
                        </span>
                      </div>
                    </div>
                  </div>
                  {x.left > 0 && (
                    <div
                      className="monthly-pay-grid"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="number"
                        min={0}
                        max={x.left}
                        inputMode="numeric"
                        placeholder="رقم (یا 0)"
                        value={
                          monthPayInputs[x.c.id] !== undefined
                            ? monthPayInputs[x.c.id]
                            : String(x.left)
                        }
                        onChange={(e) =>
                          setMonthPayInputs((prev) => ({ ...prev, [x.c.id]: e.target.value }))
                        }
                        style={{ minHeight: 38, padding: 7 }}
                      />
                      <input
                        type="date"
                        value={monthDateInputs[x.c.id] || defaultDate}
                        onChange={(e) =>
                          setMonthDateInputs((prev) => ({ ...prev, [x.c.id]: e.target.value }))
                        }
                        style={{ minHeight: 38, padding: 7 }}
                      />
                      <button
                        style={{ minHeight: 38, padding: '7px 12px' }}
                        onClick={() => saveMonthPayment(x.c.id)}
                      >
                        محفوظ کریں
                      </button>
                    </div>
                  )}
                  <div className="fl" style={{ marginBottom: 0 }} onClick={(e) => e.stopPropagation()}>
                    <button className="s" onClick={() => contactCustomer(x.c.id, 'wa')}>
                      <MessageCircle size={14} /> واٹس ایپ
                    </button>
                    <button className="s" onClick={() => contactCustomer(x.c.id, 'call')}>
                      <Phone size={14} /> کال
                    </button>
                    <button className="s" onClick={() => contactCustomer(x.c.id, 'sms')}>
                      <MessageSquare size={14} /> میسج
                    </button>
                    <button className="s" onClick={() => customerReceipt(x.c.id)}>
                      <FileText size={14} /> رسید PDF
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="c">
            <p className="k" style={{ margin: 0 }}>
              اس ماہ کوئی قسط نہیں ہے
            </p>
          </div>
        )}

        {keys.length > 0 && (
          <>
            <div className="sec-head">
              <h2 className="sec">تمام مہینوں کا حساب</h2>
            </div>
            <div className="c">
              <table>
                <thead>
                  <tr className="k">
                    <td>مہینہ</td>
                    <td align="left">وصول شدہ</td>
                    <td align="left">منافع</td>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((m) => (
                    <tr key={m} onClick={() => setMm(m)} style={{ cursor: 'pointer' }}>
                      <td>{monthLabel(m)}</td>
                      <td align="left" className="bl num">
                        {formatNum(monthTotals[m].r)}
                      </td>
                      <td align="left" className="pos num">
                        {formatNum(monthTotals[m].p)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </>
    );
  }

  function renderForm() {
    const num = (s: string) => Number(s) || 0;
    const totalCalc = num(ft) || num(fd) + num(fm) * num(fo);
    const profitCalc = totalCalc - num(fc);

    return (
      <>
        <h1 className="mobile-page-heading">{editId ? 'ریکارڈ تبدیل کریں' : 'نیا گاہک'}</h1>
        <div className="two-col-grid">
          <div className="c">
            <b style={{ fontSize: 14 }}>گاہک اور ضامن کی معلومات</b>
            <label>گاہک کا نام</label>
            <input type="text" value={fn} onChange={(e) => setFn(e.target.value)} />

            <label>چیز / موبائل</label>
            <input type="text" value={fp} onChange={(e) => setFp(e.target.value)} />

            <label>فون نمبر (پاکستان فارمیٹ)</label>
            <input type="tel" value={fphone} onChange={(e) => setFphone(e.target.value)} />

            <label>ہر ماہ قسط کی تاریخ (1 سے 31)</label>
            <input
              type="number"
              min={1}
              max={31}
              inputMode="numeric"
              placeholder="مثلاً 5 یا 10"
              value={fDueDay}
              onChange={(e) => setFDueDay(e.target.value)}
            />

            <label>ضامن کا نام (اختیاری)</label>
            <input
              type="text"
              value={fGuarantorName}
              onChange={(e) => setFGuarantorName(e.target.value)}
            />

            <label>ضامن کا فون نمبر (اختیاری)</label>
            <input
              type="tel"
              value={fGuarantorPhone}
              onChange={(e) => setFGuarantorPhone(e.target.value)}
            />

            <label>شناختی کارڈ نمبر / CNIC (اختیاری)</label>
            <input
              type="text"
              placeholder="مثلاً 54400-1234567-1"
              value={fCnic}
              onChange={(e) => setFCnic(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="c">
              <b style={{ fontSize: 14 }}>قسط اور منافع کا حساب</b>
              <label>چیز کی قیمت (لاگت)</label>
              <input
                type="number"
                inputMode="decimal"
                value={fc}
                onChange={(e) => handleFormFieldChange('fc', e.target.value)}
              />

              <label>منافع فیصد (%)</label>
              <input
                type="number"
                inputMode="decimal"
                value={fpp}
                onChange={(e) => handleFormFieldChange('fpp', e.target.value)}
              />

              <label>ایڈوانس</label>
              <input
                type="number"
                inputMode="decimal"
                value={fd}
                onChange={(e) => handleFormFieldChange('fd', e.target.value)}
              />

              <label>ماہانہ قسط</label>
              <input
                type="number"
                inputMode="decimal"
                value={fm}
                onChange={(e) => handleFormFieldChange('fm', e.target.value)}
              />

              <label>کل مہینے (خودکار)</label>
              <input
                type="number"
                inputMode="decimal"
                value={fo}
                onChange={(e) => handleFormFieldChange('fo', e.target.value)}
              />

              <label>کل فروخت کی قیمت (خودکار)</label>
              <input
                type="number"
                inputMode="decimal"
                value={ft}
                onChange={(e) => handleFormFieldChange('ft', e.target.value)}
              />

              <label>پہلے سے وصول شدہ (ایڈوانس کے علاوہ)</label>
              <input
                type="number"
                inputMode="decimal"
                value={fa}
                onChange={(e) => setFa(e.target.value)}
              />
            </div>

            <div className="c">
              <table>
                <tbody>
                  <tr>
                    <td>کل فروخت</td>
                    <td align="left" className="num">
                      {formatNum(totalCalc)}
                    </td>
                  </tr>
                  <tr>
                    <td>کل منافع</td>
                    <td align="left" className="num pos">
                      {formatNum(profitCalc)}
                    </td>
                  </tr>
                  <tr>
                    <td>منافع فیصد</td>
                    <td align="left" className="num">
                      {num(fc) ? ((profitCalc / num(fc)) * 100).toFixed(1) : '0'}%
                    </td>
                  </tr>
                  <tr>
                    <td>ماہانہ منافع</td>
                    <td align="left" className="num">
                      {num(fo) ? formatNum(profitCalc / num(fo)) : '0'}
                    </td>
                  </tr>
                </tbody>
              </table>
              <div style={{ marginTop: 14, display: 'flex', gap: 8 }}>
                <button style={{ flex: 1 }} onClick={saveCustomer}>
                  محفوظ کریں
                </button>
                {editId && (
                  <button
                    className="s"
                    onClick={() => {
                      setEditId(null);
                      setTab('list');
                    }}
                  >
                    منسوخ کریں
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </>
    );
  }

  function buildDriveBackupPayload(): string {
    return JSON.stringify(
      {
        app: 'QistNova',
        version: 1,
        gmail: driveGmailInput.trim() || driveUser?.email || undefined,
        exportedAt: new Date().toISOString(),
        customers,
      },
      null,
      2
    );
  }

  async function handleGoogleDriveLogin() {
    const typedGmail = driveGmailInput.trim();
    if (typedGmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typedGmail)) {
      showToast('درست جی میل ایڈریس لکھیں (مثلاً name@gmail.com)');
      return;
    }

    localStorage.removeItem('qist_drive_synced_hash');
    setDriveAutoConfirmedFileId(null);
    setDriveBusy(true);
    try {
      let user: Pick<User, 'uid' | 'email'>;
      let accessToken: string;
      if (nativeApk) {
        const nativeResult = await authorizeNativeDrive(typedGmail || undefined);
        user = { uid: nativeResult.email, email: nativeResult.email };
        accessToken = nativeResult.accessToken;
      } else {
        const webResult = await signInWithGoogleForDrive(typedGmail || undefined);
        user = webResult.user;
        accessToken = webResult.accessToken;
      }
      setDriveUser(user);
      setDriveToken(accessToken);
      setDriveNeedsAuth(false);
      if (user.email) {
        setDriveGmailInput(user.email);
      }

      const existing = await findDriveBackupFile(accessToken);
      setDriveBackupInfo(existing);
      const payload = buildDriveBackupPayload();

      if (!existing) {
        const created = await saveBackupToDrive(accessToken, payload);
        markSynced(hashSnapshot(JSON.stringify(customers)));
        setDriveBackupInfo(created);
        setDriveAutoConfirmedFileId(created.id);
        recordDriveBackupTime(created.modifiedTime || new Date().toISOString());
        showToast(`${user.email || 'جی میل'} منسلک ہو گیا اور بیک اپ گوگل ڈرائیو میں محفوظ ہو گیا ✓`);
        return;
      }

      if (existing.modifiedTime) {
        recordDriveBackupTime(existing.modifiedTime);
      }
      setDriveBusy(false);
      const modifiedLabel = existing.modifiedTime
        ? new Date(existing.modifiedTime).toLocaleString()
        : 'پہلے سے موجود';
      setDriveConfirm({
        title: 'گوگل ڈرائیو پر بیک اپ محفوظ کریں؟',
        message: `${user.email || 'جی میل'} منسلک ہو گیا۔ آپ کی گوگل ڈرائیو پر '${BACKUP_FILE_NAME}' (${modifiedLabel}) پہلے سے موجود ہے۔ کیا آپ اسے موجودہ ${customers.length} گاہکوں کے ریکارڈ سے اپڈیٹ کر کے آٹو بیک اپ چالو کرنا چاہتے ہیں؟`,
        confirmLabel: 'جی ہاں، محفوظ کریں اور آٹو بیک اپ چلائیں',
        onConfirm: async () => {
          setDriveBusy(true);
          try {
            const updated = await saveBackupToDrive(accessToken, payload, existing.id);
            markSynced(hashSnapshot(JSON.stringify(customers)));
            setDriveBackupInfo(updated);
            setDriveAutoConfirmedFileId(updated.id);
            recordDriveBackupTime(updated.modifiedTime || new Date().toISOString());
            showToast('گوگل ڈرائیو میں بیک اپ محفوظ ہو گیا اور آٹو بیک اپ آن ہے ✓');
          } catch (err) {
            showToast(err instanceof Error && err.message !== 'AUTH_EXPIRED' ? err.message : 'بیک اپ ناکام رہا، دوبارہ کوشش کریں');
          } finally {
            setDriveBusy(false);
          }
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'گوگل سائن ان ناکام رہا';
      showToast(msg);
    } finally {
      setDriveBusy(false);
    }
  }

  async function getCurrentDriveAccessToken(): Promise<string | null> {
    if (nativeApk) {
      try { return await getNativeDriveAccessToken(); } catch { return null; }
    }
    return driveToken || getCachedDriveToken();
  }

  async function handleSaveToGoogleDrive() {
    const token = await getCurrentDriveAccessToken();
    if (!token) {
      setDriveNeedsAuth(true);
      showToast('پہلے جی میل سے سائن ان کریں');
      return;
    }
    const payload = buildDriveBackupPayload();

    setDriveBusy(true);
    try {
      const existing = await findDriveBackupFile(token);
      setDriveBackupInfo(existing);
      if (existing) {
        setDriveBusy(false);
        const modifiedLabel = existing.modifiedTime
          ? new Date(existing.modifiedTime).toLocaleString()
          : 'پہلے سے موجود';
        setDriveConfirm({
          title: 'گوگل ڈرائیو بیک اپ اپڈیٹ کریں؟',
          message: `گوگل ڈرائیو پر '${BACKUP_FILE_NAME}' (${modifiedLabel}) پہلے سے موجود ہے۔ کیا آپ اسے نئے ${customers.length} گاہکوں کے ریکارڈ سے تبدیل کرنا چاہتے ہیں؟`,
          confirmLabel: 'جی ہاں، اپڈیٹ کریں',
          onConfirm: async () => {
            setDriveBusy(true);
            try {
              const updated = await saveBackupToDrive(token, payload, existing.id);
              markSynced(hashSnapshot(JSON.stringify(customers)));
              setDriveBackupInfo(updated);
              setDriveAutoConfirmedFileId(updated.id);
              recordDriveBackupTime(updated.modifiedTime || new Date().toISOString());
              showToast('گوگل ڈرائیو بیک اپ اپڈیٹ ہو گیا');
            } catch (err) {
              showToast(err instanceof Error && err.message !== 'AUTH_EXPIRED' ? err.message : 'بیک اپ ناکام رہا، دوبارہ کوشش کریں');
            } finally {
              setDriveBusy(false);
            }
          },
        });
        return;
      }

      const created = await saveBackupToDrive(token, payload);
      markSynced(hashSnapshot(JSON.stringify(customers)));
      setDriveBackupInfo(created);
      setDriveAutoConfirmedFileId(created.id);
      recordDriveBackupTime(created.modifiedTime || new Date().toISOString());
      showToast('گوگل ڈرائیو پر نیا بیک اپ محفوظ ہو گیا');
    } catch (err) {
      if (err instanceof Error && err.message === 'AUTH_EXPIRED') {
        setDriveToken(null);
        setDriveNeedsAuth(true);
        setDriveAutoConfirmedFileId(null);
        showToast('سیشن ختم ہو گیا، دوبارہ گوگل سائن ان کریں');
      } else {
        showToast(err instanceof Error ? err.message : 'ڈرائیو پر محفوظ نہیں ہو سکا');
      }
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleRestoreFromGoogleDrive() {
    const token = await getCurrentDriveAccessToken();
    if (!token) {
      setDriveNeedsAuth(true);
      showToast('پہلے جی میل سے سائن ان کریں');
      return;
    }
    setDriveBusy(true);
    try {
      const existing = await findDriveBackupFile(token);
      setDriveBackupInfo(existing);
      if (!existing) {
        showToast('گوگل ڈرائیو پر کوئی بیک اپ فائل نہیں ملی');
        return;
      }
      setDriveBusy(false);
      const modifiedLabel = existing.modifiedTime
        ? new Date(existing.modifiedTime).toLocaleString()
        : '';
      setDriveConfirm({
        title: 'گوگل ڈرائیو سے بحال کریں؟',
        message: `گوگل ڈرائیو فائل '${existing.name}'${modifiedLabel ? ` (${modifiedLabel})` : ''} بحال کرنے سے آپ کے موجودہ تمام مقامی ریکارڈ تبدیل ہو جائیں گے۔`,
        confirmLabel: 'جی ہاں، بحال کریں',
        isDanger: true,
        onConfirm: async () => {
          setDriveBusy(true);
          try {
            const raw = await downloadBackupFromDrive(token, existing.id);
            const parsed = JSON.parse(raw);
            const records = Array.isArray(parsed)
              ? parsed
              : parsed && Array.isArray(parsed.customers)
                ? parsed.customers
                : null;
            if (
              !records ||
              records.some(
                (c: unknown) => !c || typeof c !== 'object' || !('id' in c) || !('name' in c)
              )
            ) {
              throw new Error('ڈرائیو بیک اپ فائل درست نہیں ہے');
            }
            const nextRecords = records as Customer[];
            setCustomers(nextRecords);
            if (syncWorkspace && syncUser) {
              await replaceAllCloudCustomers(syncWorkspace.phoneKey, nextRecords, syncUser.uid);
            }
            setTab('home');
            setSel(null);
            showToast('گوگل ڈرائیو سے بیک اپ بحال ہو گیا');
          } finally {
            setDriveBusy(false);
          }
        },
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'AUTH_EXPIRED') {
        setDriveToken(null);
        setDriveNeedsAuth(true);
        showToast('سیشن ختم ہو گیا، دوبارہ گوگل سائن ان کریں');
      } else {
        showToast(err instanceof Error ? err.message : 'ڈرائیو سے بحالی ناکام رہی');
      }
    } finally {
      setDriveBusy(false);
    }
  }

  function handleSavePin() {
    const clean = newPinInput.replace(/\D/g, '');
    if (clean.length !== 4) {
      showToast('براہِ کرم 4 ہندسوں کا پن لکھیں');
      return;
    }
    try {
      localStorage.setItem(PIN_STORAGE_KEY, clean);
    } catch {
      // Ignore
    }
    setSavedPin(clean);
    setNewPinInput('');
    showToast('4 ہندسوں کا ایپ پن لاک لگ گیا');
  }

  function handleRemovePin() {
    if (!confirmed('remove-pin')) return;
    try {
      localStorage.removeItem(PIN_STORAGE_KEY);
    } catch {
      // Ignore
    }
    setSavedPin('');
    setNewPinInput('');
    showToast('پن لاک ہٹا دیا گیا');
  }

  async function handleNativeDriveBackupSave() {
    const typedGmail = driveGmailInput.trim();
    if (typedGmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typedGmail)) {
      showToast('درست جی میل ایڈریس لکھیں (مثلاً name@gmail.com)');
      return;
    }

    const payload = buildDriveBackupPayload();
    const fileName = `QistNova-Backup-${new Date().toISOString().slice(0, 10)}.json`;
    setDriveBusy(true);
    try {
      const shared = await saveAndShareTextFile(
        fileName,
        payload,
        'application/json',
        'گوگل ڈرائیو میں بیک اپ محفوظ کریں',
        typedGmail
          ? `QistNova بیک اپ (${typedGmail})`
          : 'QistNova بیک اپ — گوگل ڈرائیو میں محفوظ کریں',
        true
      );
      if (shared) {
        recordDriveBackupTime(new Date().toISOString());
        showToast('گوگل ڈرائیو کھل رہا ہے — وہاں Save دبائیں');
      }
    } catch {
      showToast('گوگل ڈرائیو کھولنے میں مسئلہ آیا');
    } finally {
      setDriveBusy(false);
    }
  }

  async function handleSyncGoogleSignIn() {
    setSyncBusy(true);
    setSyncAnonNeedsEnable(false);
    try {
      const user = await signInWithGoogleForSync();
      setSyncUser(user);
      showToast(
        user.isAnonymous
          ? 'کلاؤڈ سنک تیار ہے — اب رابطہ نمبر اور کوڈ درج کریں'
          : `${user.email || 'گوگل اکاؤنٹ'} سائن ان ہو گیا`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (
        code.includes('operation-not-allowed') ||
        code.includes('admin-restricted-operation') ||
        msg.includes('operation-not-allowed') ||
        msg.includes('admin-restricted-operation')
      ) {
        setSyncAnonNeedsEnable(true);
        showToast('Firebase میں Anonymous سائن ان آن کریں یا بیک اپ شیئر کریں');
      } else {
        showToast(msg || 'سائن ان ناکام رہا');
      }
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleCreatePhoneWorkspace() {
    if (!syncUser) {
      showToast(nativeApk ? 'پہلے کلاؤڈ سنک شروع کریں' : 'پہلے گوگل سے سائن ان کریں');
      return;
    }
    const phoneKey = normalizePhoneKey(syncPhoneInput);
    if (!isValidPhoneKey(phoneKey)) {
      showToast('درست رابطہ نمبر لکھیں (مثلاً 03001234567)');
      return;
    }
    const cleanPin = syncPinInput.replace(/\D/g, '');
    if (cleanPin.length !== 4) {
      showToast('4 ہندسوں کا سنک کوڈ لکھیں');
      return;
    }
    setSyncBusy(true);
    try {
      await createPhoneWorkspaceAndUpload({
        phoneKey,
        contactDisplay: syncPhoneInput.trim(),
        shopName: syncShopInput,
        syncPin: cleanPin,
        user: syncUser,
        customers,
      });
      const summary = await fetchWorkspaceSummary(phoneKey, syncUser.uid);
      if (summary) {
        setSyncWorkspace(summary.workspace);
        setSyncRole(summary.role);
      }
      setSyncPinInput('');
      showToast('کلاؤڈ سنک شروع ہو گیا اور سارا ڈیٹا محفوظ ہو گیا');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
        showToast('یہ رابطہ نمبر پہلے سے رجسٹرڈ ہے — پرانا ڈیٹا لانے والا بٹن دبائیں');
      } else {
        showToast('کلاؤڈ سنک شروع نہ ہو سکا، دوبارہ کوشش کریں');
      }
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleJoinPhoneWorkspace() {
    if (!syncUser) {
      showToast('پہلے گوگل سے سائن ان کریں');
      return;
    }
    const phoneKey = normalizePhoneKey(syncPhoneInput);
    if (!isValidPhoneKey(phoneKey)) {
      showToast('درست رابطہ نمبر لکھیں (مثلاً 03001234567)');
      return;
    }
    const cleanPin = syncPinInput.replace(/\D/g, '');
    if (cleanPin.length !== 4) {
      showToast('4 ہندسوں کا سنک کوڈ لکھیں');
      return;
    }
    setSyncBusy(true);
    try {
      await joinPhoneWorkspaceWithPin({
        phoneKey,
        contactDisplay: syncPhoneInput.trim(),
        syncPin: cleanPin,
        user: syncUser,
      });
      const summary = await fetchWorkspaceSummary(phoneKey, syncUser.uid);
      if (summary) {
        setSyncWorkspace(summary.workspace);
        setSyncRole(summary.role);
      }
      setSyncPinInput('');
      showToast('پرانا ڈیٹا اس موبائل پر کھل گیا اور لائیو سنک آن ہے');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
        showToast('رابطہ نمبر یا 4 ہندسوں کا سنک کوڈ غلط ہے');
      } else {
        showToast('دوسرے موبائل سے جڑنے میں مسئلہ آیا');
      }
    } finally {
      setSyncBusy(false);
    }
  }

  function getMultiDeviceShareUrl(phoneKey: string): string {
    if (nativeApk) {
      return `https://github.com/Zaib2211/qistnova`;
    }
    const base = window.location.origin + window.location.pathname;
    return `${base}?sync=${encodeURIComponent(phoneKey)}`;
  }

  function shareSyncLinkOnWhatsApp(ws: WorkspaceMeta) {
    const link = getMultiDeviceShareUrl(ws.phoneKey);
    const text = nativeApk
      ? `QistNova ایپ دوسرے موبائل پر جوڑنے کا طریقہ:\n` +
        `1) دوسرے موبائل میں QistNova ایپ کھولیں اور "سنک" ٹیب میں جائیں۔\n` +
        `2) "رابطہ نمبر کلاؤڈ سنک شروع کریں" دبائیں۔\n` +
        `3) رابطہ نمبر (${ws.contactDisplay}) اور 4 ہندسوں کا سنک کوڈ درج کر کے "پرانا ڈیٹا اس موبائل میں لائیں" دبائیں۔`
      : `QistNova ایپ دوسرے موبائل پر کھولنے کا طریقہ:\n` +
        `1) اس لنک کو کھولیں:\n${link}\n` +
        `2) گوگل سے سائن ان کریں\n` +
        `3) رابطہ نمبر (${ws.contactDisplay}) اور اپنا 4 ہندسوں کا سنک کوڈ درج کر کے "پرانا ڈیٹا اس موبائل میں لائیں" دبائیں۔`;
    const a = document.createElement('a');
    a.href = `https://wa.me/?text=${encodeURIComponent(text)}`;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  }

  function renderMore() {
    return (
      <>
        <h1 className="mobile-page-heading">ملٹی ڈیوائس سنک اور بیک اپ</h1>

        <div className="two-col-grid">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="c">
              <div className="row">
                <b>ملٹی ڈیوائس کلاؤڈ سنک (رابطہ نمبر)</b>
                <span className={`tag ${syncWorkspace ? '' : 'r'}`}>
                  {syncWorkspace ? 'لائیو سنک آن' : 'مقامی'}
                </span>
              </div>
              <p className="k">
                ایک ہی رابطہ نمبر کے ذریعے یہی ایپ اور تمام پرانا ڈیٹا دوسرے موبائل پر بھی کھولیں اور
                دونوں جگہ سے ریکارڈ مینج کریں۔
              </p>

              {!syncUser ? (
                <div>
                  {nativeApk ? (
                    <button
                      type="button"
                      disabled={syncBusy}
                      style={{ width: '100%' }}
                      onClick={handleSyncGoogleSignIn}
                    >
                      {syncBusy ? 'رابطہ ہو رہا ہے...' : 'رابطہ نمبر کلاؤڈ سنک شروع کریں'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="gsi-material-button"
                      disabled={syncBusy}
                      onClick={handleSyncGoogleSignIn}
                    >
                      <div className="gsi-material-button-content-wrapper">
                        <span className="gsi-material-button-contents">
                          {syncBusy
                            ? 'سائن ان ہو رہا ہے...'
                            : 'ملٹی ڈیوائس سنک کے لیے گوگل سے سائن ان کریں'}
                        </span>
                      </div>
                    </button>
                  )}

                  {syncAnonNeedsEnable && (
                    <div className="c rr" style={{ marginTop: 10 }}>
                      <b style={{ fontSize: 13 }}>فون ایپ لائیو سنک آن کرنے کا طریقہ</b>
                      <p className="k" style={{ marginTop: 4, marginBottom: 8 }}>
                        فون ایپ سے براہِ راست کلاؤڈ سنک چلانے کے لیے اپنے Firebase پروجیکٹ میں{' '}
                        <b>Anonymous</b> آپشن آن کریں:
                      </p>
                      <a
                        href="https://console.firebase.google.com/project/gen-lang-client-0670735761/authentication/providers"
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          color: 'var(--ac)',
                          fontWeight: 700,
                          fontSize: 13,
                          textDecoration: 'underline',
                          display: 'inline-block',
                        }}
                      >
                        Firebase Authentication کھولیں ← Anonymous آن کریں
                      </a>
                      <button
                        type="button"
                        className="s"
                        style={{ width: '100%', marginTop: 10 }}
                        onClick={() => void exportBackup()}
                      >
                        دوسرے موبائل کے لیے پورا ڈیٹا شیئر کریں (WhatsApp / Drive)
                      </button>
                    </div>
                  )}
                </div>
              ) : !syncWorkspace ? (
                <div>
                  <div className="k" style={{ marginBottom: 6 }}>
                    لاگ ان سیشن: <b>{syncUser.email || 'فون کلاؤڈ سنک سیشن فعال'}</b>
                  </div>
                  <label>کاروباری رابطہ نمبر</label>
                  <input
                    type="tel"
                    placeholder="مثلاً 03001234567"
                    value={syncPhoneInput}
                    onChange={(e) => setSyncPhoneInput(e.target.value)}
                  />
                  <label>4 ہندسوں کا سنک کوڈ (دوسرے موبائل کے لیے)</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="مثلاً 1234"
                    value={syncPinInput}
                    onChange={(e) => setSyncPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  />
                  <label>دکان / کاروبار کا نام (اختیاری)</label>
                  <input
                    type="text"
                    value={syncShopInput}
                    onChange={(e) => setSyncShopInput(e.target.value)}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                    <button disabled={syncBusy} onClick={handleCreatePhoneWorkspace}>
                      {syncBusy
                        ? 'محفوظ ہو رہا ہے...'
                        : 'نیا کلاؤڈ سنک بنائیں (یہ موبائل کا ڈیٹا محفوظ کریں)'}
                    </button>
                    <button className="s" disabled={syncBusy} onClick={handleJoinPhoneWorkspace}>
                      پرانا ڈیٹا اس موبائل میں لائیں (دوسرا موبائل)
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <div className="c rb" style={{ marginBottom: 10 }}>
                    <div className="row">
                      <div>
                        <div className="k">منسلک رابطہ نمبر</div>
                        <b className="num">{syncWorkspace.contactDisplay}</b>
                        <div className="k">
                          {syncWorkspace.shopName} ·{' '}
                          {syncRole === 'owner' ? 'اصل موبائل (مالک)' : 'منسلک موبائل'}
                        </div>
                      </div>
                      <span className="tag">لائیو ✓</span>
                    </div>
                  </div>

                  <div className="fl" style={{ marginTop: 6 }}>
                    <button onClick={() => shareSyncLinkOnWhatsApp(syncWorkspace)}>
                      دوسرے موبائل پر لنک واٹس ایپ کریں
                    </button>
                    <button
                      className="s"
                      onClick={() => {
                        navigator.clipboard
                          ?.writeText(getMultiDeviceShareUrl(syncWorkspace.phoneKey))
                          .then(() => showToast('ایپ کا لنک کاپی ہو گیا'))
                          .catch(() => showToast('کاپی نہیں ہو سکا'));
                      }}
                    >
                      لنک کاپی کریں
                    </button>
                  </div>

                  {syncRole === 'owner' && (
                    <div style={{ marginTop: 10 }}>
                      <div className="row row-wrap" style={{ marginBottom: 6 }}>
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={4}
                          placeholder="نیا 4 ہندسوں کا سنک کوڈ"
                          style={{ flex: 1, minWidth: 140 }}
                          value={newSyncPinInput}
                          onChange={(e) =>
                            setNewSyncPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))
                          }
                        />
                        <button
                          className="s"
                          style={{ whiteSpace: 'nowrap' }}
                          disabled={syncBusy}
                          onClick={async () => {
                            const clean = newSyncPinInput.replace(/\D/g, '');
                            if (clean.length !== 4 || !syncUser) {
                              showToast('4 ہندسوں کا نیا کوڈ لکھیں');
                              return;
                            }
                            setSyncBusy(true);
                            try {
                              await updateWorkspaceSyncPin(
                                syncWorkspace.phoneKey,
                                clean,
                                syncUser.uid
                              );
                              setNewSyncPinInput('');
                              showToast('نیا سنک کوڈ محفوظ ہو گیا');
                            } finally {
                              setSyncBusy(false);
                            }
                          }}
                        >
                          کوڈ بدلیں
                        </button>
                      </div>

                      <div className="fl" style={{ marginBottom: 4 }}>
                        <button
                          className="s"
                          disabled={syncBusy}
                          onClick={async () => {
                            setSyncBusy(true);
                            try {
                              const list = await fetchWorkspaceMembers(syncWorkspace.phoneKey);
                              setSyncMembers(list);
                            } finally {
                              setSyncBusy(false);
                            }
                          }}
                        >
                          جڑے ہوئے موبائل دیکھیں
                        </button>
                        <button
                          className="s"
                          disabled={syncBusy}
                          onClick={async () => {
                            if (!syncUser) return;
                            setSyncBusy(true);
                            try {
                              await replaceAllCloudCustomers(
                                syncWorkspace.phoneKey,
                                customers,
                                syncUser.uid
                              );
                              showToast('تمام ریکارڈ کلاؤڈ پر اپڈیٹ ہو گئے');
                            } finally {
                              setSyncBusy(false);
                            }
                          }}
                        >
                          دوبارہ کلاؤڈ اپڈیٹ کریں
                        </button>
                      </div>

                      {syncMembers.length > 0 && (
                        <div style={{ marginTop: 8 }}>
                          {syncMembers.map((m) => (
                            <div
                              key={m.uid}
                              className="row"
                              style={{ padding: '6px 0', borderBottom: '1px solid var(--bd)' }}
                            >
                              <div>
                                <b style={{ fontSize: 13 }}>{m.deviceLabel}</b>
                                <div className="k">
                                  {m.email === 'user@qistnova.app' ? 'فون ایپ' : m.email} ·{' '}
                                  {m.role === 'owner' ? 'مالک' : 'منسلک'}
                                </div>
                              </div>
                              {m.role !== 'owner' && (
                                <button
                                  className="d"
                                  style={{ minHeight: 32, padding: '4px 10px', fontSize: 12 }}
                                  onClick={async () => {
                                    if (!confirmed(`rmMem${m.uid}`)) return;
                                    await removeWorkspaceMember(syncWorkspace.phoneKey, m.uid);
                                    setSyncMembers((prev) => prev.filter((x) => x.uid !== m.uid));
                                    showToast('ڈیوائس ہٹا دی گئی');
                                  }}
                                >
                                  ہٹائیں
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div style={{ marginTop: 10 }}>
                    <button
                      className="d"
                      style={{ minHeight: 36, padding: '6px 12px', fontSize: 13 }}
                      onClick={async () => {
                        if (!syncUser || !confirmed('unlink-sync')) return;
                        if (syncRole === 'editor') {
                          await removeWorkspaceMember(syncWorkspace.phoneKey, syncUser.uid);
                        }
                        await unlinkUserSyncProfile(syncUser.uid);
                        setSyncWorkspace(null);
                        setSyncRole(null);
                        setSyncMembers([]);
                        showToast('اس موبائل سے کلاؤڈ سنک الگ کر دیا گیا');
                      }}
                    >
                      اس موبائل سے سنک الگ کریں
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="c">
              <div className="row">
                <b>گوگل ڈرائیو بیک اپ</b>
                <span
                  className={`tag ${
                    nativeApk ? (lastDriveBackupAt ? '' : 'r') : !driveNeedsAuth && driveToken ? '' : 'r'
                  }`}
                >
                  {nativeApk
                    ? lastDriveBackupAt
                      ? 'محفوظ ہے'
                      : 'بیک اپ کریں'
                    : !driveNeedsAuth && driveToken
                      ? 'منسلک'
                      : 'منسلک نہیں'}
                </span>
              </div>
              <p className="k">
                {nativeApk
                  ? 'اپنا مکمل کھاتہ بیک اپ سیدھا گوگل ڈرائیو یا فون میں محفوظ کریں، اور کسی بھی محفوظ فائل سے واپس بحال کریں۔'
                  : 'اپنا جی میل اکاؤنٹ جوڑیں اور QistNova کا بیک اپ سیدھا گوگل ڈرائیو پر محفوظ یا بحال کریں۔'}
              </p>

              {nativeApk ? (
                <div>
                  <label>اپنا جی میل ایڈریس لکھیں</label>
                  <input
                    type="email"
                    dir="ltr"
                    placeholder="name@gmail.com"
                    value={driveGmailInput}
                    onChange={(e) => setDriveGmailInput(e.target.value)}
                    style={{ textAlign: 'left', marginBottom: 10 }}
                  />
                  {lastDriveBackupAt && (
                    <div className="k" style={{ marginBottom: 10 }}>
                      آخری بیک اپ: {new Date(lastDriveBackupAt).toLocaleString()}
                    </div>
                  )}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <button disabled={driveBusy} onClick={() => void (driveUser ? handleSaveToGoogleDrive() : handleGoogleDriveLogin())}>
                      {driveBusy ? 'گوگل ڈرائیو سے رابطہ ہو رہا ہے...' : driveUser ? 'ابھی گوگل ڈرائیو بیک اپ محفوظ کریں' : 'جی میل منسلک کریں اور بیک اپ چلائیں'}
                    </button>
                    <button
                      type="button"
                      className="s"
                      disabled={driveBusy}
                      onClick={() => void handleRestoreFromGoogleDrive()}
                    >
                      گوگل ڈرائیو سے بیک اپ واپس لائیں
                    </button>
                    <input
                      ref={driveFileInputRef}
                      type="file"
                      accept=".json,application/json,text/plain"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        restoreFromFile(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </div>
                  <div className="k" style={{ marginTop: 10, lineHeight: 1.65 }}>
                    پہلی بار Gmail منسلک کرنے اور Drive کی اجازت دینے کے بعد، ہر نئی قسط یا ریکارڈ کی تبدیلی خودکار طور پر Google Drive میں محفوظ ہوگی۔
                  </div>
                </div>
              ) : driveNeedsAuth || !driveToken ? (
                <div>
                  <label>اپنا جی میل ایڈریس لکھیں (خودکار بیک اپ کے لیے)</label>
                  <input
                    type="email"
                    dir="ltr"
                    placeholder="name@gmail.com"
                    value={driveGmailInput}
                    onChange={(e) => setDriveGmailInput(e.target.value)}
                    style={{ textAlign: 'left', marginBottom: 10 }}
                  />
                  <button
                    type="button"
                    className="gsi-material-button"
                    disabled={driveBusy}
                    onClick={handleGoogleDriveLogin}
                  >
                    <div className="gsi-material-button-content-wrapper">
                      <div className="gsi-material-button-icon">
                        <svg
                          version="1.1"
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 48 48"
                          style={{ display: 'block' }}
                        >
                          <path
                            fill="#EA4335"
                            d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                          />
                          <path
                            fill="#4285F4"
                            d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                          />
                          <path
                            fill="#34A853"
                            d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                          />
                          <path fill="none" d="M0 0h48v48H0z" />
                        </svg>
                      </div>
                      <span className="gsi-material-button-contents">
                        {driveBusy
                          ? 'جی میل جڑ رہا ہے اور بیک اپ محفوظ ہو رہا ہے...'
                          : 'جی میل جوڑیں اور خودکار ڈرائیو بیک اپ چلائیں'}
                      </span>
                    </div>
                  </button>
                </div>
              ) : (
                <div>
                  <div className="row" style={{ marginBottom: 10 }}>
                    <div>
                      <div className="k">منسلک جی میل</div>
                      <b>{driveUser?.email || driveGmailInput || 'گوگل اکاؤنٹ'}</b>
                      {driveBackupInfo?.modifiedTime && (
                        <div className="k">
                          آخری ڈرائیو بیک اپ:{' '}
                          {new Date(driveBackupInfo.modifiedTime).toLocaleString()}
                        </div>
                      )}
                    </div>
                    <button
                      className="s"
                      style={{ minHeight: 34, padding: '5px 12px', fontSize: 12 }}
                      onClick={async () => {
                        await signOutGoogleDrive();
                        setDriveBackupInfo(null);
                        setDriveAutoConfirmedFileId(null);
                        setSyncWorkspace(null);
                        setSyncRole(null);
                        setSyncMembers([]);
                        showToast('گوگل اکاؤنٹ ہٹا دیا گیا');
                      }}
                    >
                      سائن آؤٹ
                    </button>
                  </div>

                  <div
                    className="row"
                    style={{
                      padding: '8px 10px',
                      borderRadius: 10,
                      border: '1px solid var(--bd)',
                      marginBottom: 10,
                    }}
                  >
                    <div>
                      <b style={{ fontSize: 13 }}>خودکار ڈرائیو بیک اپ</b>
                      <div className="k">
                        {driveAutoConfirmedFileId
                          ? 'ہر نئے گاہک یا قسط پر خودکار محفوظ ہوتا رہے گا ✓'
                          : 'ابھی محفوظ کریں دبائیں تاکہ آٹو بیک اپ چالو ہو'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={driveAutoBackup ? '' : 's'}
                      style={{ minHeight: 32, padding: '4px 12px', fontSize: 12 }}
                      onClick={() => {
                        const next = !driveAutoBackup;
                        setDriveAutoBackup(next);
                        showToast(next ? 'خودکار ڈرائیو بیک اپ آن ہو گیا' : 'خودکار ڈرائیو بیک اپ بند ہو گیا');
                      }}
                    >
                      {driveAutoBackup ? 'آن ✓' : 'بند'}
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button disabled={driveBusy} onClick={handleSaveToGoogleDrive}>
                      {driveBusy ? 'محفوظ ہو رہا ہے...' : 'گوگل ڈرائیو پر محفوظ کریں'}
                    </button>
                    <button
                      className="s"
                      disabled={driveBusy}
                      onClick={handleRestoreFromGoogleDrive}
                    >
                      گوگل ڈرائیو سے واپس لائیں
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {nativeApk ? (
              <div className="c">
                <div className="row">
                  <b>اینڈرائیڈ ایپ (APK)</b>
                  <span className="tag">انسٹال ہے</span>
                </div>
                <p className="k" style={{ marginBottom: 0 }}>
                  آپ QistNova کی مکمل اینڈرائیڈ ایپ استعمال کر رہے ہیں — تمام کھاتے بغیر انٹرنیٹ کے بھی فون میں محفوظ رہتے ہیں ✓
                </p>
              </div>
            ) : (
              <div className="c">
                <div className="row">
                  <b>موبائل ایپ انسٹال (Android / iPhone)</b>
                  <span className={`tag ${isInstalled ? '' : 'r'}`}>
                    {isInstalled ? 'انسٹال ہے' : 'ویب ایپ'}
                  </span>
                </div>
                <p className="k">
                  اس ایپ کو اپنے اینڈرائیڈ موبائل کی ہوم اسکرین پر مکمل ایپ کی طرح انسٹال کریں — بغیر انٹرنیٹ بھی کھلتی ہے۔
                </p>
                {isInstalled ? (
                  <div className="k pos" style={{ fontWeight: 600 }}>
                    یہ ایپ آپ کے موبائل پر انسٹال ہو چکی ہے ✓
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <PWAInstallButton />
                    <div className="k" style={{ lineHeight: 1.75 }}>
                      1) لنک کاپی کر کے Android Chrome میں کھولیں۔
                      <br />
                      2) Chrome مینو (⋮) میں جا کر <b>Install app</b> یا <b>Add to Home screen</b> دبائیں۔
                    </div>
                    <button
                      type="button"
                      className="s"
                      onClick={() => {
                        navigator.clipboard
                          ?.writeText(window.location.origin)
                          .then(() => showToast('ایپ کا لنک کاپی ہو گیا، اب Android Chrome میں کھولیں'))
                          .catch(() => showToast('لنک کاپی نہیں ہو سکا'));
                      }}
                    >
                      <Smartphone size={15} /> Chrome میں کھولنے کے لیے لنک کاپی کریں
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="c">
              <div className="row">
                <b>ایپ پن لاک (4 ہندسوں کا PIN)</b>
                <span className={`tag ${savedPin ? '' : 'r'}`}>{savedPin ? 'آن' : 'بند'}</span>
              </div>
              <p className="k">
                ایپ کھولتے وقت پن کوڈ لگائیں تاکہ کوئی دوسرا ریکارڈ نہ دیکھ سکے یا تبدیل نہ کرے۔
              </p>
              <div className="row row-wrap">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="4 ہندسوں کا پن (مثلاً 1234)"
                  style={{ flex: 1, minWidth: 140 }}
                  value={newPinInput}
                  onChange={(e) => setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                />
                <button style={{ whiteSpace: 'nowrap' }} onClick={handleSavePin}>
                  {savedPin ? 'پن بدلیں' : 'پن لگائیں'}
                </button>
              </div>
              {savedPin && (
                <div style={{ marginTop: 8 }}>
                  <button
                    className="d"
                    style={{ minHeight: 36, padding: '6px 12px', fontSize: 13 }}
                    onClick={handleRemovePin}
                  >
                    پن لاک ہٹائیں
                  </button>
                </div>
              )}
            </div>

            <div className="c">
              <div className="row">
                <b>فون میں آٹو بیک اپ</b>
                <span className="tag">آن</span>
              </div>
              <p className="k">
                ہر تبدیلی اس فون یا براؤزر میں خود بخود محفوظ ہوتی ہے۔ ڈیٹا کلیئر کرنے سے یہ کاپی
                مٹ سکتی ہے۔
              </p>
            </div>

            <div className="c">
              <b>فون میں بیک اپ فائل محفوظ کریں</b>
              <p className="k">
                فائل فون کے ڈاؤن لوڈز میں محفوظ کریں یا پرانی بیک اپ فائل واپس لوڈ کریں۔
              </p>
              <button onClick={exportBackup}>بیک اپ فائل محفوظ کریں (.json)</button>
              <label>پرانی بیک اپ فائل واپس لائیں</label>
              <input
                type="file"
                accept=".json,application/json,text/plain"
                onChange={(e) => restoreFromFile(e.target.files?.[0])}
              />
            </div>

            <div className="c">
              <b>ٹیکسٹ بیک اپ (اختیاری)</b>
              <label>بیک اپ عبارت</label>
              <textarea
                value={impText}
                onChange={(e) => setImpText(e.target.value)}
                style={{ height: 75 }}
              />
              <div style={{ marginTop: 10 }}>
                <button className="s" onClick={() => applyBackup(impText, 'restore-text')}>
                  عبارت سے بحال کریں
                </button>
              </div>
            </div>

            <div className="c">
              <button
                className="d"
                onClick={() => {
                  if (confirmed('rs')) {
                    const seedList = buildSeedCustomers();
                    setCustomers(seedList);
                    if (syncWorkspace && syncUser) {
                      void replaceAllCloudCustomers(syncWorkspace.phoneKey, seedList, syncUser.uid);
                    }
                    showToast('اصل ڈیٹا واپس آ گیا');
                  }
                }}
              >
                اصل ڈیٹا پر ری سیٹ کریں
              </button>
            </div>
          </div>
        </div>
      </>
    );
  }

  if (savedPin && !isUnlocked) {
    return (
      <div className="w" style={{ paddingTop: 60 }}>
        <div className="c" style={{ textAlign: 'center', padding: 24 }}>
          <img
            src={appIcon}
            alt="QistNova"
            referrerPolicy="no-referrer"
            className="lock-brand-icon"
          />
          <h1 style={{ marginTop: 0 }}>QistNova لاک ہے</h1>
          <p className="k">ایپ کھولنے کے لیے اپنا 4 ہندسوں کا پن درج کریں</p>
          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            placeholder="••••"
            value={pinAttempt}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '').slice(0, 4);
              setPinAttempt(v);
              if (v.length === 4) {
                if (v === savedPin) {
                  setIsUnlocked(true);
                  setPinAttempt('');
                } else {
                  showToast('پن غلط ہے، دوبارہ کوشش کریں');
                  setPinAttempt('');
                }
              }
            }}
            style={{ textAlign: 'center', fontSize: 24, letterSpacing: 10, marginTop: 10 }}
          />
          <button
            style={{ marginTop: 14, width: '100%' }}
            onClick={() => {
              if (pinAttempt === savedPin) {
                setIsUnlocked(true);
                setPinAttempt('');
              } else {
                showToast('پن غلط ہے');
                setPinAttempt('');
              }
            }}
          >
            کھولیں
          </button>
        </div>
        {toast && <div className="toast">{toast}</div>}
      </div>
    );
  }

  const tabTitleMap: Record<Tab, string> = {
    home: 'ڈیش بورڈ',
    list: 'گاہکوں کی فہرست',
    det: 'گاہک کا کھاتہ',
    mon: 'ماہانہ حساب',
    add: editId ? 'ریکارڈ تبدیل کریں' : 'نیا گاہک',
    more: 'ملٹی ڈیوائس سنک اور بیک اپ',
  };

  return (
    <div className="app-shell">
      <aside className="desktop-sidebar">
        <div>
          <div className="brand-lockup">
            <img
              src={appIcon}
              alt="QistNova"
              referrerPolicy="no-referrer"
              className="app-brand-icon"
            />
            <div>
              <div className="brand-title">QistNova</div>
              <div className="brand-sub">قسط نووا · آسان کھاتہ</div>
            </div>
          </div>

          <nav className="side-nav" aria-label="بنیادی مینو">
            <button
              className={`side-nav-btn ${tab === 'home' ? 'on' : ''}`}
              onClick={() => {
                setEditId(null);
                setTab('home');
              }}
            >
              <LayoutDashboard size={18} /> ڈیش بورڈ
            </button>
            <button
              className={`side-nav-btn ${tab === 'list' || tab === 'det' ? 'on' : ''}`}
              onClick={() => {
                setEditId(null);
                setTab('list');
              }}
            >
              <Users size={18} /> گاہک
            </button>
            <button
              className={`side-nav-btn ${tab === 'mon' ? 'on' : ''}`}
              onClick={() => {
                setEditId(null);
                setTab('mon');
              }}
            >
              <CalendarCheck2 size={18} /> ماہانہ
            </button>
            <button
              className={`side-nav-btn ${tab === 'add' ? 'on' : ''}`}
              onClick={() => {
                if (tab !== 'add') openForm(null);
              }}
            >
              <UserPlus size={18} /> نئی قسط
            </button>
            <button
              className={`side-nav-btn ${tab === 'more' ? 'on' : ''}`}
              onClick={() => {
                setEditId(null);
                setTab('more');
              }}
            >
              <CloudCog size={18} /> سنک / بیک اپ
            </button>
          </nav>
        </div>

        <div className="sidebar-foot">
          <div className="k">
            {syncWorkspace
              ? `کلاؤڈ سنک آن · ${syncWorkspace.contactDisplay}`
              : 'مقامی ریکارڈ محفوظ'}
          </div>
          <PWAInstallButton />
          <button
            className="s"
            style={{ width: '100%', minHeight: 38, fontSize: 12.5 }}
            onClick={() => {
              setEditId(null);
              setTab('more');
            }}
          >
            {syncWorkspace ? 'سنک سیٹنگز' : 'دوسرے موبائل سے جوڑیں'}
          </button>
        </div>
      </aside>

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <OfflineIndicator />
        <header className="mobile-topbar">
          <div className="brand-lockup">
            <img
              src={appIcon}
              alt="QistNova"
              referrerPolicy="no-referrer"
              className="app-brand-icon"
            />
            <span className="brand-title" style={{ fontSize: 17 }}>
              QistNova
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <PWAInstallButton compact />
            <button
              className={syncWorkspace ? 's' : ''}
              style={{
                minHeight: 36,
                padding: '6px 11px',
                fontSize: 12,
                maxWidth: 145,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              onClick={() => {
                setEditId(null);
                setTab('more');
              }}
            >
              {syncWorkspace ? 'لائیو سنک ✓' : 'سنک جوڑیں'}
            </button>
          </div>
        </header>

        <main className="main-viewport">
          <header className="desktop-header">
            <h1 className="page-title">{tabTitleMap[tab]}</h1>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <PWAInstallButton compact />
              <button
                onClick={() => {
                  if (tab === 'add') {
                    setEditId(null);
                    setTab('list');
                  } else {
                    openForm(null);
                  }
                }}
              >
                {tab === 'add' ? (
                  'فہرست دیکھیں'
                ) : (
                  <>
                    <Plus size={16} /> نیا گاہک
                  </>
                )}
              </button>
            </div>
          </header>

          {tab === 'home' && renderHome()}
          {tab === 'list' && renderList()}
          {tab === 'det' && renderDetail()}
          {tab === 'mon' && renderMonthly()}
          {tab === 'add' && renderForm()}
          {tab === 'more' && renderMore()}
        </main>
      </div>

      {receiptPreview && (
        <div className="modal-backdrop" onClick={() => setReceiptPreview(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <b>اردو کھاتہ رسید</b>
              <button
                className="s"
                style={{ minHeight: 34, padding: '5px 12px', fontSize: 12 }}
                onClick={() => setReceiptPreview(null)}
              >
                بند کریں
              </button>
            </div>
            {receiptPreview.dataUrl && (
              <img
                src={receiptPreview.dataUrl}
                alt={`${receiptPreview.customer.name} کی رسید`}
                className="receipt-preview-img"
              />
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button onClick={() => handleDownloadPreviewPdf(receiptPreview.customer)}>
                <Download size={15} /> PDF ڈاؤن لوڈ کریں
              </button>
              <button
                className="s"
                onClick={() => {
                  void handleSharePreviewWhatsApp(receiptPreview.customer);
                }}
              >
                <MessageCircle size={15} /> PDF واٹس ایپ پر بھیجیں
              </button>
            </div>
          </div>
        </div>
      )}

      {driveConfirm && (
        <div className="modal-backdrop" onClick={() => setDriveConfirm(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h1 style={{ marginTop: 0 }}>{driveConfirm.title}</h1>
            <p className="k" style={{ fontSize: 14 }}>
              {driveConfirm.message}
            </p>
            <div style={{ display: 'flex', gap: 8, marginTop: 14, justifyContent: 'flex-end' }}>
              <button className="s" onClick={() => setDriveConfirm(null)}>
                منسوخ کریں
              </button>
              <button
                className={driveConfirm.isDanger ? 'd' : ''}
                onClick={async () => {
                  const action = driveConfirm.onConfirm;
                  setDriveConfirm(null);
                  try {
                    await action();
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : 'عمل ناکام ہو گیا');
                  }
                }}
              >
                {driveConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {reminderModalOpen && (() => {
        const monthlyQueue = customers
          .map(buildMonthlyRow)
          .filter((x) => x.due > 0 && (reminderScope === 'all' || !x.isBlue));

        const markSent = (id: string) => {
          setReminderSentMap((prev) => {
            const next = { ...prev, [id]: true };
            try {
              localStorage.setItem(`qist_rem_sent_${mm}`, JSON.stringify(next));
            } catch {
              // Ignore
            }
            return next;
          });
        };

        const openSmsReminder = (phone: string, text: string) => {
          let digits = phone.replace(/[^0-9+]/g, '');
          if (digits.startsWith('0')) digits = `92${digits.slice(1)}`;
          else if (digits.startsWith('3')) digits = `92${digits}`;
          const a = document.createElement('a');
          a.href = `sms:${digits}?body=${encodeURIComponent(text)}`;
          a.click();
        };

        const withPhone = monthlyQueue.filter((x) => Boolean(x.c.phone && x.c.phone.trim()));
        const nextPending = withPhone.find((x) => !reminderSentMap[x.c.id]);
        const sentCount = withPhone.filter((x) => reminderSentMap[x.c.id]).length;

        return (
          <div className="modal-backdrop" onClick={() => setReminderModalOpen(false)}>
            <div className="modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="row">
                <b>ماہانہ قسط یاد دہانی ({monthLabel(mm)})</b>
                <button
                  className="s"
                  style={{ minHeight: 34, padding: '5px 12px', fontSize: 12 }}
                  onClick={() => setReminderModalOpen(false)}
                >
                  بند کریں
                </button>
              </div>

              <label>اردو پیغام</label>
              <textarea
                dir="rtl"
                value={reminderMsg}
                onChange={(e) => setReminderMsg(e.target.value)}
                style={{ height: 92, textAlign: 'right' }}
              />

              <div className="seg-bar">
                <button
                  className={reminderScope === 'pending' ? 'active' : ''}
                  onClick={() => setReminderScope('pending')}
                >
                  صرف باقی ({customers.map(buildMonthlyRow).filter((x) => x.due > 0 && !x.isBlue).length})
                </button>
                <button
                  className={reminderScope === 'all' ? 'active' : ''}
                  onClick={() => setReminderScope('all')}
                >
                  سب فعال ({customers.map(buildMonthlyRow).filter((x) => x.due > 0).length})
                </button>
              </div>

              <div className="c" style={{ marginBottom: 10 }}>
                <div className="k" style={{ marginBottom: 8 }}>
                  فون نمبر موجود: {withPhone.length}/{monthlyQueue.length} · بھیجا گیا:{' '}
                  {sentCount}/{withPhone.length}
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    disabled={!nextPending}
                    onClick={() => {
                      if (!nextPending) return;
                      openWhatsAppUrl(nextPending.c.phone || '', reminderMsg);
                      markSent(nextPending.c.id);
                    }}
                  >
                    {nextPending
                      ? `اگلا واٹس ایپ (${nextPending.c.name})`
                      : 'سب کو بھیج دیا گیا'}
                  </button>
                  <button
                    className="s"
                    onClick={() => {
                      navigator.clipboard
                        ?.writeText(reminderMsg)
                        .then(() => showToast('پیغام کاپی ہو گیا'))
                        .catch(() => showToast('کاپی نہیں ہو سکا'));
                    }}
                  >
                    پیغام کاپی کریں
                  </button>
                  <button
                    className="s"
                    onClick={() => {
                      setReminderSentMap({});
                      try {
                        localStorage.removeItem(`qist_rem_sent_${mm}`);
                      } catch {
                        // Ignore
                      }
                      showToast('فہرست دوبارہ شروع ہو گئی');
                    }}
                  >
                    ری سیٹ
                  </button>
                </div>
              </div>

              <div style={{ maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
                {monthlyQueue.length ? (
                  monthlyQueue.map((x) => {
                    const hasPhone = Boolean(x.c.phone && x.c.phone.trim());
                    const isSent = Boolean(reminderSentMap[x.c.id]);
                    return (
                      <div key={x.c.id} className="c" style={{ padding: 12 }}>
                        <div className="row">
                          <div>
                            <b>{x.c.name}</b>
                            <div className="meta-line">
                              <span>{hasPhone ? x.c.phone : 'فون نمبر درج نہیں'}</span>
                              <span aria-hidden="true">·</span>
                              <span className="num">قسط {formatNum(x.left)}</span>
                            </div>
                          </div>
                          {isSent && <span className="status-label pos">بھیجا گیا ✓</span>}
                        </div>
                        <div className="fl" style={{ marginBottom: 0 }}>
                          {hasPhone ? (
                            <>
                              <button
                                className="s"
                                onClick={() => {
                                  openWhatsAppUrl(x.c.phone || '', reminderMsg);
                                  markSent(x.c.id);
                                }}
                              >
                                واٹس ایپ
                              </button>
                              <button
                                className="s"
                                onClick={() => {
                                  openSmsReminder(x.c.phone || '', reminderMsg);
                                  markSent(x.c.id);
                                }}
                              >
                                میسج
                              </button>
                            </>
                          ) : (
                            <button
                              className="s"
                              onClick={() => {
                                setReminderModalOpen(false);
                                openForm(x.c);
                              }}
                            >
                              فون شامل کریں
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className="k">اس فہرست میں کوئی گاہک نہیں ہے</p>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {toast && <div className="toast">{toast}</div>}

      <nav className="bottom-tabs" aria-label="موبائل نیویگیشن">
        <button
          className={`bottom-tab-btn ${tab === 'home' ? 'on' : ''}`}
          onClick={() => {
            setEditId(null);
            setTab('home');
          }}
        >
          <span className="tab-icon-wrap">
            <LayoutDashboard size={19} />
          </span>
          <span>ڈیش بورڈ</span>
        </button>
        <button
          className={`bottom-tab-btn ${tab === 'list' || tab === 'det' ? 'on' : ''}`}
          onClick={() => {
            setEditId(null);
            setTab('list');
          }}
        >
          <span className="tab-icon-wrap">
            <Users size={19} />
          </span>
          <span>گاہک</span>
        </button>
        <button
          className={`bottom-tab-btn ${tab === 'mon' ? 'on' : ''}`}
          onClick={() => {
            setEditId(null);
            setTab('mon');
          }}
        >
          <span className="tab-icon-wrap">
            <CalendarCheck2 size={19} />
          </span>
          <span>ماہانہ</span>
        </button>
        <button
          className={`bottom-tab-btn ${tab === 'add' ? 'on' : ''}`}
          onClick={() => {
            if (tab !== 'add') openForm(null);
          }}
        >
          <span className="tab-icon-wrap">
            <UserPlus size={19} />
          </span>
          <span>نئی قسط</span>
        </button>
        <button
          className={`bottom-tab-btn ${tab === 'more' ? 'on' : ''}`}
          onClick={() => {
            setEditId(null);
            setTab('more');
          }}
        >
          <span className="tab-icon-wrap">
            <CloudCog size={19} />
          </span>
          <span>سنک</span>
        </button>
      </nav>
    </div>
  );
}
