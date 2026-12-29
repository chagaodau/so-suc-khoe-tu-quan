import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ROLES,
  type AppData,
  type GrowthFrequency,
  type HealthDocument,
  type Member,
  type Role,
  type VaultEnvelope,
} from './types';
import {
  changeVaultPassword,
  createVault,
  generateRecoveryCode,
  makeBackup,
  restoreBackup,
  unlockVault,
  unlockPayloadWithKey,
  updateVaultPayload,
} from './lib/crypto';
import { loadGoogleAccountHint, loadSyncMetadata, loadVaultEnvelope, saveGoogleAccountHint, saveSyncMetadata, saveVaultEnvelope } from './lib/storage';
import { connectDrive, decideSync, disconnectDrive, hasDriveToken, hashText, inspectDrive, uploadSnapshot, type DrivePointer, type SyncMetadata } from './lib/driveSync';
import { createInitialData, createSampleData, emptyGrowth, makeId } from './lib/sample';
import { getAttachmentBytes, migrateAndUploadAttachments, pendingAttachments } from './lib/attachments';
import { daysUntil, formatDate, growthEligible, nextGrowthDate, todayIso } from './lib/dates';
import type { OcrFields } from './lib/ocr';
import { DEFAULT_GEMINI_MODEL, mapGeminiFields, requestGemini, suggestGeminiMember } from './lib/gemini';

type View = 'dashboard' | 'members' | 'documents' | 'reminders' | 'ai' | 'settings';
type SessionMode = 'loading' | 'welcome' | 'create' | 'recoveryCode' | 'restore' | 'unlock' | 'app' | 'sample';

const AUTO_LOCK_MS = 5 * 60 * 1000;

function downloadText(filename: string, text: string, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(-2).map((part) => part[0]?.toUpperCase()).join('') || '?';
}

function Avatar({ member, large = false }: { member: Member; large?: boolean }) {
  return member.avatarDataUrl ? (
    <img className={`avatar ${large ? 'avatar-large' : ''}`} src={member.avatarDataUrl} alt="" />
  ) : (
    <span className={`avatar avatar-letter ${large ? 'avatar-large' : ''}`}>{initials(member.name)}</span>
  );
}

function DateBar() {
  const ref = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 430));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const now = new Date();
  const weekday = new Intl.DateTimeFormat('vi-VN', { weekday: 'long' }).format(now);
  const capitalized = weekday.charAt(0).toUpperCase() + weekday.slice(1);
  const full = `${capitalized}, ${now.getDate()} tháng ${now.getMonth() + 1} năm ${now.getFullYear()}`;
  const short = `${capitalized}, ${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
  return <div ref={ref} className="date-bar">{wide ? full : short}</div>;
}

export default function App() {
  const [mode, setMode] = useState<SessionMode>('loading');
  const [view, setView] = useState<View>('dashboard');
  const [envelope, setEnvelope] = useState<VaultEnvelope | null>(null);
  const [data, setData] = useState<AppData | null>(null);
  const [dataKey, setDataKey] = useState<CryptoKey | null>(null);
  const [pendingRecovery, setPendingRecovery] = useState('');
  const [recoveryConfirmed, setRecoveryConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [selectedDocumentId, setSelectedDocumentId] = useState('');
  const [syncMeta, setSyncMeta] = useState<SyncMetadata | null>(null);
  const [googleAccountHint, setGoogleAccountHint] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState('Chưa kết nối Google Drive');
  const [syncError, setSyncError] = useState('');
  const [driveTokenVersion, setDriveTokenVersion] = useState(0);
  const attemptedAutoReconnect = useRef(false);
  const [remoteEnvelope, setRemoteEnvelope] = useState<VaultEnvelope | null>(null);
  const [remotePointer, setRemotePointer] = useState<DrivePointer | undefined>();
  const [remoteLocation, setRemoteLocation] = useState<{ folderId: string; pointerId?: string } | null>(null);
  const syncTimer = useRef<number | undefined>(undefined);
  const [driveRestore, setDriveRestore] = useState<VaultEnvelope | null>(null);
  const lockTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    loadVaultEnvelope()
      .then((saved) => {
        setEnvelope(saved);
        setMode('welcome');
      })
      .catch(() => {
        setError('Không đọc được kho dữ liệu trên thiết bị này.');
        setMode('welcome');
      });
    loadSyncMetadata().then(setSyncMeta).catch(() => undefined);
    loadGoogleAccountHint().then(setGoogleAccountHint).catch(() => undefined);
  }, []);

  const lock = useCallback(() => {
    disconnectDrive();
    if (mode === 'sample') {
      setData(null);
      setMode(envelope ? 'unlock' : 'create');
      return;
    }
    setData(null);
    setDataKey(null);
    setPendingRecovery('');
    setMode(envelope ? 'unlock' : 'create');
    setView('dashboard');
  }, [envelope, mode]);

  useEffect(() => {
    if (mode !== 'app') return;
    const reset = () => {
      window.clearTimeout(lockTimer.current);
      lockTimer.current = window.setTimeout(lock, AUTO_LOCK_MS);
    };
    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    events.forEach((event) => window.addEventListener(event, reset, { passive: true }));
    reset();
    return () => {
      window.clearTimeout(lockTimer.current);
      events.forEach((event) => window.removeEventListener(event, reset));
    };
  }, [lock, mode]);

  useEffect(() => {
    if (mode !== 'app' || view !== 'settings' || !data || attemptedAutoReconnect.current ||
        (!googleAccountHint || (data.settings.storageProvider !== 'google-drive' && !syncMeta)) || hasDriveToken()) return;
    attemptedAutoReconnect.current = true;
    let cancelled = false;
    setSyncStatus('Đã thử khôi phục phiên Google Drive…');
    void connectDrive({ prompt: 'none', loginHint: googleAccountHint, includeIdentityScopes: false }).then(() => {
      if (!cancelled) { setDriveTokenVersion((version) => version + 1); setSyncStatus('Đã tự kết nối lại Google Drive'); }
    }).catch(() => { if (!cancelled) setSyncStatus('Không thể tự kết nối. Hãy chọn Kết nối Google Drive để tiếp tục.'); });
    return () => { cancelled = true; };
  }, [mode, view, data?.settings.storageProvider, syncMeta, googleAccountHint]);

  const persistData = useCallback(async (next: AppData) => {
    setData(next);
    if (mode !== 'app' || !envelope || !dataKey) return;
    const updated = await updateVaultPayload(envelope, dataKey, next);
    await saveVaultEnvelope(updated);
    setEnvelope(updated);
    if (hasDriveToken()) {
      setSyncStatus('Có thay đổi đang chờ đồng bộ');
      window.clearTimeout(syncTimer.current);
      syncTimer.current = window.setTimeout(() => { void syncDrive(updated); }, 1200);
    }
  }, [dataKey, envelope, mode]);

  async function connectGoogleDrive() {
    setSyncError(''); setSyncStatus('Đang kết nối Google Drive…');
    try {
      const email = await connectDrive({ prompt: '', loginHint: googleAccountHint ?? undefined, includeIdentityScopes: true });
      setGoogleAccountHint(email);
      await saveGoogleAccountHint(email);
      setDriveTokenVersion((version) => version + 1);
      const remote = await inspectDrive();
      setRemoteLocation({ folderId: remote.folderId, pointerId: remote.pointerId });
      setRemotePointer(remote.pointer); setRemoteEnvelope(remote.snapshot ?? null);
      if (remote.snapshot && !envelope) {
        setDriveRestore(remote.snapshot); setSyncStatus('Đã tìm thấy kho Drive. Nhập mật khẩu hoặc mã khôi phục để mở.'); return;
      }
      if (remote.snapshot && envelope && !syncMeta) {
        setSyncStatus('Đã tìm thấy kho trên thiết bị và Drive. Hãy chọn rõ bản cần giữ.'); return;
      }
      if (!remote.snapshot && envelope) {
        setSyncStatus('Drive chưa có kho. Chọn “Tải bản trên thiết bị lên” để bắt đầu.'); return;
      }
      setSyncStatus(remote.snapshot ? 'Đã kết nối Google Drive' : 'Drive sẵn sàng');
    } catch (caught) { setSyncStatus('Kết nối thất bại'); setSyncError(caught instanceof Error ? caught.message : 'Không kết nối được Google Drive.'); }
  }
  async function syncDrive(local = envelope, force: 'local' | 'remote' | undefined = undefined) {
    if (!local || !hasDriveToken()) return;
    setSyncError(''); setSyncStatus('Đang đồng bộ…');
    try {
      const remote = await inspectDrive(); setRemoteLocation({ folderId: remote.folderId, pointerId: remote.pointerId });
      if (dataKey && data) {
        const migrated = await migrateAndUploadAttachments(data, dataKey, remote.folderId);
        if (migrated !== data) {
          const updated = await updateVaultPayload(local, dataKey, migrated);
          await saveVaultEnvelope(updated); setEnvelope(updated); setData(migrated); local = updated;
        }
      }
      const localText = JSON.stringify(local); const localHash = await hashText(localText);
      if (!remote.snapshot) {
        const pointer = await uploadSnapshot(local, remote.folderId, undefined, undefined);
        const next = { folderId: remote.folderId, pointerId: '', revision: pointer.revision, envelopeUpdatedAt: local.updatedAt, envelopeHash: localHash, lastSyncedAt: new Date().toISOString() };
        const info = await inspectDrive(); next.pointerId = info.pointerId ?? ''; setSyncMeta(next); await saveSyncMetadata(next); setSyncStatus('Đã đồng bộ'); return;
      }
      if (!syncMeta) {
        setRemoteEnvelope(remote.snapshot); setRemotePointer(remote.pointer); setSyncStatus('Hai kho đã tồn tại. Chọn bản cần giữ để tiếp tục.'); return;
      }
      const localChanged = localHash !== syncMeta.envelopeHash;
      const remoteChanged = remote.pointer!.revision !== syncMeta.revision;
      const decision = decideSync(localChanged, remoteChanged);
      if (force === 'remote' || (decision === 'download' && force !== 'local')) {
        if (!dataKey) { setRemoteEnvelope(remote.snapshot); setRemotePointer(remote.pointer); setSyncStatus('Bản Drive mới hơn. Mở kho để chọn dùng bản Drive.'); return; }
        try { await unlockPayloadWithKey(remote.snapshot, dataKey); } catch { setRemoteEnvelope(remote.snapshot); setRemotePointer(remote.pointer); setSyncStatus('Bản Drive dùng khóa khác. Hãy đăng xuất và khôi phục bản Drive bằng mật khẩu.'); return; }
      }
      if (force === 'remote' || decision === 'download') {
        const remoteData = await unlockPayloadWithKey(remote.snapshot, dataKey!);
        setEnvelope(remote.snapshot); await saveVaultEnvelope(remote.snapshot); setData(remoteData);
        const next = { folderId: remote.folderId, pointerId: remote.pointerId!, revision: remote.pointer!.revision, envelopeUpdatedAt: remote.snapshot.updatedAt, envelopeHash: await hashText(JSON.stringify(remote.snapshot)), lastSyncedAt: new Date().toISOString() };
        setSyncMeta(next); await saveSyncMetadata(next); setSyncStatus('Đã tải bản Drive về'); return;
      }
      if (decision === 'conflict' && force !== 'local') { setRemoteEnvelope(remote.snapshot); setRemotePointer(remote.pointer); setSyncStatus('Xung đột: cả thiết bị và Drive đã thay đổi. Chọn phiên bản.'); return; }
      if (decision === 'unchanged') { setSyncStatus('Đã đồng bộ'); return; }
      const pointer = await uploadSnapshot(local, remote.folderId, remote.pointerId, remote.pointer);
      const next = { folderId: remote.folderId, pointerId: remote.pointerId!, revision: pointer.revision, envelopeUpdatedAt: local.updatedAt, envelopeHash: localHash, lastSyncedAt: new Date().toISOString() };
      setSyncMeta(next); await saveSyncMetadata(next); setSyncStatus('Đã đồng bộ'); setRemoteEnvelope(null);
    } catch (caught) { setSyncStatus('Chưa đồng bộ'); setSyncError(caught instanceof Error ? caught.message : 'Đồng bộ thất bại.'); }
  }
  async function chooseDriveVersion() {
    if (!remoteEnvelope || !remotePointer || !remoteLocation) return;
    setDriveRestore(remoteEnvelope); setSyncStatus('Nhập mật khẩu hoặc mã khôi phục của bản Drive để áp dụng.');
  }
  async function chooseLocalVersion() {
    if (!envelope || !remoteLocation) return;
    try {
      const pointer = await uploadSnapshot(envelope, remoteLocation.folderId, remoteLocation.pointerId, remotePointer);
      const next = { folderId: remoteLocation.folderId, pointerId: remoteLocation.pointerId ?? '', revision: pointer.revision, envelopeUpdatedAt: envelope.updatedAt, envelopeHash: await hashText(JSON.stringify(envelope)), lastSyncedAt: new Date().toISOString() };
      setSyncMeta(next); await saveSyncMetadata(next); setRemoteEnvelope(null); setSyncStatus('Bản trên thiết bị đã lưu thành phiên bản Drive mới.');
    } catch (caught) { setSyncError(caught instanceof Error ? caught.message : 'Không lưu được phiên bản mới.'); }
  }
  async function handleDriveRestore(secret: string, method: 'password' | 'recovery') {
    if (!driveRestore || !remoteLocation || !remotePointer) return;
    const unlocked = await unlockVault(driveRestore, secret, method);
    await saveVaultEnvelope(driveRestore); setEnvelope(driveRestore); setData(unlocked.data); setDataKey(unlocked.dataKey); setMode('app');
    const next = { folderId: remoteLocation.folderId, pointerId: remoteLocation.pointerId ?? '', revision: remotePointer.revision, envelopeUpdatedAt: driveRestore.updatedAt, envelopeHash: await hashText(JSON.stringify(driveRestore)), lastSyncedAt: new Date().toISOString() };
    setSyncMeta(next); await saveSyncMetadata(next); setDriveRestore(null); setSyncStatus('Đã khôi phục và đồng bộ kho từ Drive');
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const password = String(form.get('password') ?? '');
    const confirm = String(form.get('confirm') ?? '');
    const role = String(form.get('role') ?? 'Cha') as Role;
    if (password.length < 8) return setError('Mật khẩu chính cần ít nhất 8 ký tự.');
    if (password !== confirm) return setError('Hai lần nhập mật khẩu chưa khớp.');
    setBusy(true);
    try {
      const recoveryCode = generateRecoveryCode();
      const ownerName = String(form.get('ownerName') ?? '').trim();
      const initial = createInitialData(role, ownerName);
      const created = await createVault(initial, password, recoveryCode);
      await saveVaultEnvelope(created.envelope);
      setEnvelope(created.envelope);
      setData(initial);
      setDataKey(created.dataKey);
      setPendingRecovery(recoveryCode);
      setRecoveryConfirmed(false);
      setMode('recoveryCode');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Không tạo được kho mã hóa.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!envelope) return;
    setError('');
    const form = new FormData(event.currentTarget);
    const method = String(form.get('method')) === 'recovery' ? 'recovery' : 'password';
    const secret = String(form.get('secret') ?? '');
    setBusy(true);
    try {
      const unlocked = await unlockVault(envelope, secret, method);
      setData(unlocked.data);
      setDataKey(unlocked.dataKey);
      setMode('app');
    } catch {
      setError(method === 'password'
        ? 'Mật khẩu chưa đúng. Dữ liệu vẫn đang khóa.'
        : 'Mã khôi phục chưa đúng. Dữ liệu vẫn đang khóa.');
    } finally {
      setBusy(false);
    }
  }

  function enterSample() {
    setData(createSampleData());
    setDataKey(null);
    setError('');
    setNotice('');
    setView('dashboard');
    setMode('sample');
  }

  async function handleRestore(file: File, secret: string, method: 'password' | 'recovery') {
    const restored = await restoreBackup(await file.text(), secret, method, saveVaultEnvelope);
    setEnvelope(restored.envelope);
    setData(restored.data);
    setDataKey(restored.dataKey);
    setMode('app');
    setNotice('Đã khôi phục kho dữ liệu từ file sao lưu mã hóa.');
  }

  if (mode === 'loading') return <main className="auth-shell"><section className="auth-card">Đang mở Sổ Sức Khỏe Tự Quản…</section></main>;

  if (mode === 'welcome') {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <div className="brand-mark">♥</div>
          <p className="eyebrow">Sổ Sức Khỏe Tự Quản</p>
          <h1>Tổ Ấm Tin Cậy</h1>
          <p>Hồ sơ sức khỏe được mã hóa và lưu trên thiết bị của gia đình bạn.</p>
          <div className="welcome-choices">
            <button className="primary" onClick={() => { setError(''); setMode(envelope ? 'unlock' : 'create'); }}>
              <strong>{envelope ? 'Mở kho trên thiết bị' : 'Tôi dùng lần đầu'}</strong><span>{envelope ? 'Mở kho hồ sơ đang lưu trên thiết bị này' : 'Tạo kho hồ sơ mã hóa mới'}</span>
            </button>
            <button onClick={() => { setError(''); setSyncError(''); setMode('restore'); }}>
              <strong>Tôi đã có kho hồ sơ</strong><span>Khôi phục từ file sao lưu hoặc Google Drive</span>
            </button>
          </div>
          <div className="divider"><span>hoặc</span></div>
          <button className="sample-button" onClick={enterSample}>Vào xem dữ liệu mẫu — không cần mật khẩu</button>
        </section>
      </main>
    );
  }

  if (mode === 'create' || mode === 'unlock' || mode === 'recoveryCode' || mode === 'restore') {
    return (
      <main className="auth-shell">
        <section className="auth-card">
          <div className="brand-mark">♥</div>
          <p className="eyebrow">Sổ Sức Khỏe Tự Quản</p>
          {mode === 'create' && (
            <>
              <h1>Tạo kho hồ sơ mã hóa</h1>
              <p>Dữ liệu được mã hóa ngay trên thiết bị bằng mật khẩu chính của bạn. Không có máy chủ trung tâm giữ bệnh án.</p>
              <p className="warning">Quên cả mật khẩu lẫn mã khôi phục thì không ai mở lại được dữ liệu.</p>
              <form onSubmit={handleCreate} className="form-stack">
                <label>Mật khẩu chính<input name="password" type="password" autoComplete="new-password" required minLength={8} /></label>
                <label>Nhập lại mật khẩu chính<input name="confirm" type="password" autoComplete="new-password" required minLength={8} /></label>
                <label>Bạn là ai trong gia đình?
                  <select name="role" defaultValue="Cha">{ROLES.map((role) => <option key={role}>{role}</option>)}</select>
                </label>
                <label>Họ tên của bạn<input name="ownerName" autoComplete="name" required /></label>
                {error && <p className="error" role="alert">{error}</p>}
                <button className="primary" disabled={busy}>{busy ? 'Đang tạo kho…' : 'Tạo kho mã hóa'}</button>
              </form>
            </>
          )}
          {mode === 'unlock' && (
            <>
              <h1>Mở kho hồ sơ</h1>
              <p>Nhập mật khẩu chính hoặc mã khôi phục để mở dữ liệu trên thiết bị này.</p>
              <form onSubmit={handleUnlock} className="form-stack">
                <label>Cách mở khóa
                  <select name="method" defaultValue="password">
                    <option value="password">Mật khẩu chính</option>
                    <option value="recovery">Mã khôi phục</option>
                  </select>
                </label>
                <label>Mật khẩu hoặc mã khôi phục<input name="secret" type="password" autoComplete="current-password" required /></label>
                {error && <p className="error" role="alert">{error}</p>}
                <button className="primary" disabled={busy}>{busy ? 'Đang mở…' : 'Mở kho'}</button>
              </form>
            </>
          )}
          {mode === 'recoveryCode' && (
            <>
              <h1>Cất mã khôi phục</h1>
              <p>Mã này chỉ hiện một lần ở bước tạo kho. Hãy in ra giấy hoặc lưu trong trình quản lý mật khẩu, tách khỏi thiết bị.</p>
              <output className="recovery-code">{pendingRecovery}</output>
              <div className="button-row">
                <button onClick={() => navigator.clipboard.writeText(pendingRecovery)}>Sao chép mã</button>
                <button onClick={() => downloadText('ma-khoi-phuc-so-suc-khoe-tu-quan.txt', `Sổ Sức Khỏe Tự Quản\nMã khôi phục: ${pendingRecovery}\nGiữ mã này ở nơi an toàn. Ai có mã đều có thể mở kho dữ liệu.`)}>Tải file .txt</button>
              </div>
              <label className="check-row">
                <input type="checkbox" checked={recoveryConfirmed} onChange={(event) => setRecoveryConfirmed(event.target.checked)} />
                Tôi đã cất mã khôi phục ở nơi an toàn
              </label>
              <button className="primary full" disabled={!recoveryConfirmed} onClick={() => { setPendingRecovery(''); setMode('app'); }}>
                Vào ứng dụng
              </button>
            </>
          )}
          {mode !== 'recoveryCode' && mode !== 'restore' && (
            <>
              <div className="divider"><span>hoặc</span></div>
              <button className="sample-button" onClick={enterSample}>Vào xem dữ liệu mẫu — không cần mật khẩu</button>
              <RestoreBox onRestore={handleRestore} />
            </>
          )}
          {mode === 'restore' && <><h1>Khôi phục kho hồ sơ</h1><p>Chọn file sao lưu mã hóa hoặc kết nối Drive rồi mở bản mã hóa bằng mật khẩu chính hoặc mã khôi phục.</p><DriveRestoreBox onConnect={connectGoogleDrive} envelope={driveRestore ?? remoteEnvelope} error={syncError} onRestore={handleDriveRestore} status={syncStatus} /><RestoreBox onRestore={handleRestore} initiallyOpen /></>}
          <button className="back-button" onClick={() => { setError(''); setMode('welcome'); }}>Quay lại lựa chọn ban đầu</button>
        </section>
      </main>
    );
  }

  if (!data) return null;
  const isSample = mode === 'sample';
  const upcoming = collectReminders(data).filter((item) => {
    const days = daysUntil(item.date);
    return days !== null && days >= 0 && days <= 7;
  });
  const selectedMember = data.members.find((member) => member.id === selectedMemberId) ?? data.members[0];

  return (
    <div className="app-shell">
      <header className="topbar">
        <div>
          <strong>Sổ Sức Khỏe Tự Quản</strong>
          <span>{isSample ? 'Chế độ dữ liệu mẫu' : 'Dữ liệu mã hóa trên thiết bị'}</span>
        </div>
        <button onClick={lock}>{isSample ? 'Thoát chế độ mẫu' : 'Khóa ngay'}</button>
      </header>
      {isSample && <div className="sample-banner">ĐANG XEM DỮ LIỆU MẪU — thay đổi chỉ nằm trong phiên này, không ghi vào kho thật. Không nhập hồ sơ thật tại đây.</div>}
      {notice && <div className="notice">{notice}<button aria-label="Đóng thông báo" onClick={() => setNotice('')}>×</button></div>}
      <main className="content">
        {view === 'dashboard' && (
          <Dashboard
            data={data}
            upcomingCount={upcoming.length}
            onOpenMembers={() => setView('members')}
            onOpenDocuments={() => setView('documents')}
            onOpenDocument={(id) => { setSelectedDocumentId(id); setView('documents'); }}
          />
        )}
        {view === 'members' && (
          <MembersView
            data={data}
            selected={selectedMember}
            onSelect={setSelectedMemberId}
            onChange={persistData}
          />
        )}
        {view === 'documents' && <DocumentsView data={data} onChange={persistData} dataKey={dataKey} selectedDocumentId={selectedDocumentId} onSelectedDocumentChange={setSelectedDocumentId} />}
        {view === 'reminders' && <RemindersView data={data} onOpenMembers={() => setView('members')} />}
        {view === 'ai' && <AiView data={data} />}
        {view === 'settings' && (
          <SettingsView
            data={data}
            isSample={isSample}
            envelope={envelope}
            dataKey={dataKey}
            onChange={persistData}
            onEnvelopeChange={setEnvelope}
            onRestore={handleRestore}
            onNotice={setNotice}
            syncStatus={syncStatus}
            syncError={syncError}
            syncMeta={syncMeta}
            hasToken={hasDriveToken()}
            tokenVersion={driveTokenVersion}
            onConnect={connectGoogleDrive}
            onSync={() => syncDrive()}
            onDisconnect={async () => { disconnectDrive(); setDriveTokenVersion((version) => version + 1); setRemoteEnvelope(null); setSyncStatus('Google Drive đã ngắt kết nối'); await saveSyncMetadata(null); await saveGoogleAccountHint(null); setSyncMeta(null); setGoogleAccountHint(null); }}
            onUseRemote={chooseDriveVersion}
            onKeepLocal={chooseLocalVersion}
            conflict={Boolean(remoteEnvelope)}
            driveRestore={driveRestore}
            onDriveRestore={handleDriveRestore}
          />
        )}
      </main>
      <nav className="bottom-nav" aria-label="Điều hướng chính">
        {([
          ['dashboard', '⌂', 'Tổng quan'],
          ['members', '◎', 'Thành viên'],
          ['documents', '▤', 'Hồ sơ'],
          ['reminders', '◷', 'Nhắc lịch'],
          ['ai', '✦', 'AI'],
          ['settings', '⚙', 'Cài đặt'],
        ] as [View, string, string][]).map(([key, icon, label]) => (
          <button key={key} className={view === key ? 'active' : ''} onClick={() => setView(key)}>
            <span>{icon}</span>{label}
          </button>
        ))}
      </nav>
    </div>
  );

}

function RestoreBox({ onRestore, initiallyOpen = false }: { onRestore: (file: File, secret: string, method: 'password' | 'recovery') => Promise<void>; initiallyOpen?: boolean }) {
  const [message, setMessage] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('backup');
    if (!(file instanceof File) || !file.size) return setMessage('Hãy chọn file sao lưu mã hóa.');
    try {
      await onRestore(file, String(form.get('secret') ?? ''), String(form.get('method')) === 'recovery' ? 'recovery' : 'password');
    } catch {
      setMessage('Không khôi phục được. File, mật khẩu hoặc mã khôi phục chưa đúng.');
    }
  }
  return (
    <details className="restore-box" open={initiallyOpen}>
      <summary>Khôi phục từ file sao lưu mã hóa</summary>
      <form onSubmit={submit} className="form-stack">
        <label>File sao lưu<input name="backup" type="file" accept="application/json,.json" /></label>
        <label>Cách mở file
          <select name="method"><option value="password">Mật khẩu chính</option><option value="recovery">Mã khôi phục</option></select>
        </label>
        <label>Mật khẩu hoặc mã khôi phục<input name="secret" type="password" required /></label>
        {message && <p className="error">{message}</p>}
        <button>Khôi phục kho</button>
      </form>
    </details>
  );
}

function DriveRestoreBox({ onConnect, envelope, error, status, onRestore }: { onConnect: () => Promise<void>; envelope: VaultEnvelope | null; error: string; status: string; onRestore: (secret: string, method: 'password' | 'recovery') => Promise<void> }) {
  const [secret, setSecret] = useState(''); const [method, setMethod] = useState<'password' | 'recovery'>('password'); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) { event.preventDefault(); setBusy(true); setMessage(''); try { await onRestore(secret, method); } catch { setMessage('Không mở được kho Drive. Hãy kiểm tra mật khẩu hoặc mã khôi phục.'); } finally { setBusy(false); } }
  return <section className="restore-box"><h2>Khôi phục từ Google Drive</h2><p>{status}</p>{!envelope ? <button type="button" onClick={() => void onConnect()}>Kết nối Google Drive</button> : <form className="form-stack" onSubmit={submit}><label>Cách mở khóa<select value={method} onChange={(e) => setMethod(e.target.value as 'password' | 'recovery')}><option value="password">Mật khẩu chính</option><option value="recovery">Mã khôi phục</option></select></label><label>Mật khẩu hoặc mã khôi phục<input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} required /></label>{message && <p className="error">{message}</p>}<button className="primary" disabled={busy}>{busy ? 'Đang mở kho…' : 'Mở và lưu kho trên thiết bị'}</button></form>}{error && <p className="error">{error}</p>}</section>;
}

function Dashboard({ data, upcomingCount, onOpenMembers, onOpenDocuments, onOpenDocument }: {
  data: AppData;
  upcomingCount: number;
  onOpenMembers: () => void;
  onOpenDocuments: () => void;
  onOpenDocument: (id: string) => void;
}) {
  const needsReview = data.documents.filter((doc) => doc.needsReview).length;
  return (
    <section className="page">
      <DateBar />
      {data.members.some((member) => member.isOwner && member.name.trim().toLocaleLowerCase('vi') === 'tôi') && <div className="warning"><strong>Hãy cập nhật họ tên chủ tài khoản.</strong><p>Tên chủ tài khoản đang ở giá trị mặc định “Tôi”. Mở Thành viên để nhập họ tên thật.</p><button onClick={onOpenMembers}>Cập nhật họ tên</button></div>}
      {data.settings.showFamilyPhoto && (
        <div className="family-photo">
          {data.settings.familyPhotoDataUrl
            ? <img src={data.settings.familyPhotoDataUrl} alt="Ảnh gia đình" />
            : <div className="family-placeholder"><span>♥</span><strong>Ảnh gia đình</strong><small>Thêm ảnh trong Cài đặt</small></div>}
        </div>
      )}
      <div className="summary-card">
        <div className="upcoming-pill">🔔 {upcomingCount ? `Có ${upcomingCount} lịch sắp đến` : 'Không có lịch sắp đến'}</div>
        <div className="stats">
          <div><strong>{data.documents.length}</strong><span>Hồ sơ</span></div>
          <div><strong>{data.members.length}</strong><span>Thành viên</span></div>
          <div><strong>{needsReview}</strong><span>Cần xem lại</span></div>
        </div>
      </div>
      <div className="section-heading"><h2>Thành viên</h2><button onClick={onOpenMembers}>Quản lý</button></div>
      <div className="member-strip">
        {data.members.map((member) => (
          <article key={member.id} className="member-mini">
            <Avatar member={member} large />
            <strong>{member.isOwner && member.name.trim().toLocaleLowerCase('vi') === 'tôi' ? member.role : member.name}</strong><span>{member.role}</span>
          </article>
        ))}
      </div>
      <div className="section-heading"><h2>Hồ sơ gần đây</h2><button onClick={onOpenDocuments}>Xem tất cả</button></div>
      {data.documents.length === 0
        ? <p className="empty">Chưa có chứng từ nào. Thêm hồ sơ đầu tiên trong mục Hồ sơ.</p>
        : [...data.documents].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3).map((doc) => (
          <DocumentCard key={doc.id} doc={doc} member={data.members.find((member) => member.id === doc.memberId)} onOpen={() => onOpenDocument(doc.id)} />
        ))}
    </section>
  );
}

function DocumentCard({ doc, member, onOpen }: { doc: HealthDocument; member?: Member; onOpen: () => void }) {
  const status = doc.needsReview ? 'Cần xem lại' : doc.attachmentRef?.state === 'pending' ? 'Chờ đồng bộ' : doc.attachmentRef?.state === 'missing' ? 'Thiếu tệp' : doc.attachmentRef?.state === 'synced' ? 'Đã đồng bộ' : doc.attachmentDataUrl ? 'Trên thiết bị' : 'Đã lưu';
  return (
    <button type="button" className="card document-row" onClick={onOpen} aria-label={`Mở ${doc.type}`}>
      <strong className="document-type">{doc.type}</strong>
      <span>{member ? member.isOwner && member.name.trim().toLocaleLowerCase('vi') === 'tôi' ? member.role : member.name : 'Chưa phân loại'}</span>
      <span>{formatDate(doc.date)}</span>
      <span className="document-facility" title={doc.facility}>{doc.facility || 'Chưa có cơ sở'}</span>
      <span className={doc.needsReview ? 'review-badge' : 'document-status'}>{doc.needsReview ? 'Cần xem lại' : status}</span>
      <span className="document-chevron">Chi Tiết</span>
    </button>
  );
}

function MembersView({ data, selected, onSelect, onChange }: {
  data: AppData;
  selected?: Member;
  onSelect: (id: string) => void;
  onChange: (data: AppData) => Promise<void>;
}) {
  const [editing, setEditing] = useState<Member | null>(null);
  const [adding, setAdding] = useState(false);

  async function saveMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const avatarFile = form.get('avatar');
    const current = editing;
    const avatarDataUrl = avatarFile instanceof File && avatarFile.size
      ? await fileToDataUrl(avatarFile)
      : current?.avatarDataUrl;
    const member: Member = {
      id: current?.id ?? makeId(),
      name: String(form.get('name') ?? '').trim(),
      role: String(form.get('role')) as Role,
      dateOfBirth: String(form.get('dateOfBirth') ?? ''),
      avatarDataUrl,
      isOwner: current?.isOwner,
      growth: current?.growth ?? emptyGrowth(),
    };
    const members = current
      ? data.members.map((item) => item.id === member.id ? member : item)
      : [...data.members, member];
    await onChange({ ...data, members });
    onSelect(member.id);
    setEditing(null);
    setAdding(false);
  }

  async function deleteMember(member: Member) {
    if (member.isOwner || !window.confirm(`Xóa thành viên ${member.name}? Hồ sơ liên quan cũng sẽ bị xóa.`)) return;
    await onChange({
      ...data,
      members: data.members.filter((item) => item.id !== member.id),
      documents: data.documents.filter((doc) => doc.memberId !== member.id),
    });
  }

  const formMember = editing;
  const needsOwnerName = data.members.some((member) => member.isOwner && member.name.trim().toLocaleLowerCase('vi') === 'tôi');
  return (
    <section className="page">
      <div className="page-title"><div><p className="eyebrow">Gia đình</p><h1>Thành viên</h1></div><button className="primary" onClick={() => { setAdding(true); setEditing(null); }}>Thêm thành viên</button></div>
      {needsOwnerName && <div className="warning"><strong>Hãy cập nhật họ tên chủ tài khoản.</strong><p>Hồ sơ hiện đang dùng tên mặc định “Tôi”. Chọn chủ tài khoản bên dưới, nhấn “Sửa thông tin” và nhập họ tên để danh sách hồ sơ hiển thị chính xác.</p></div>}
      <div className="member-list">
        {data.members.map((member) => (
          <button key={member.id} className={`member-row ${selected?.id === member.id ? 'selected' : ''}`} onClick={() => onSelect(member.id)}>
            <Avatar member={member} /><span><strong>{member.isOwner && member.name.trim().toLocaleLowerCase('vi') === 'tôi' ? member.role : member.name}</strong><small>{member.role}{member.dateOfBirth ? ` · ${formatDate(member.dateOfBirth)}` : ''}</small></span>
          </button>
        ))}
      </div>
      {(adding || editing) && (
        <form className="card form-stack" onSubmit={saveMember}>
          <h2>{editing ? 'Sửa thành viên' : 'Thêm thành viên'}</h2>
          <label>Họ tên<input name="name" required defaultValue={formMember?.name ?? ''} /></label>
          <label>Quan hệ / vai trò<select name="role" defaultValue={formMember?.role ?? 'Con gái'}>{ROLES.map((role) => <option key={role}>{role}</option>)}</select></label>
          <label>Ngày tháng năm sinh<input name="dateOfBirth" type="date" defaultValue={formMember?.dateOfBirth ?? ''} /></label>
          <label>Ảnh đại diện<input name="avatar" type="file" accept="image/*" /></label>
          <div className="button-row"><button className="primary">Lưu thành viên</button><button type="button" onClick={() => { setAdding(false); setEditing(null); }}>Hủy</button></div>
        </form>
      )}
      {selected && (
        <article className="card member-detail">
          <div className="member-detail-head">
            <Avatar member={selected} large />
            <div><h2>{selected.isOwner && selected.name.trim().toLocaleLowerCase('vi') === 'tôi' ? selected.role : selected.name}</h2><p>{selected.role}{selected.isOwner ? ' · Chủ tài khoản' : ''}</p><p>{selected.dateOfBirth ? `Sinh ngày ${formatDate(selected.dateOfBirth)}` : 'Chưa nhập ngày sinh'}</p></div>
          </div>
          <div className="button-row">
            <button onClick={() => { setEditing(selected); setAdding(false); }}>Sửa thông tin</button>
            {!selected.isOwner && <button className="danger" onClick={() => deleteMember(selected)}>Xóa thành viên</button>}
          </div>
          {growthEligible(selected) && <GrowthPanel data={data} member={selected} onChange={onChange} />}
        </article>
      )}
    </section>
  );
}

function GrowthPanel({ data, member, onChange }: { data: AppData; member: Member; onChange: (data: AppData) => Promise<void> }) {
  const nextDate = nextGrowthDate(member);
  async function updateMember(next: Member) {
    await onChange({ ...data, members: data.members.map((item) => item.id === next.id ? next : item) });
  }
  async function addMeasurement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const measurement = {
      id: makeId(),
      date: String(form.get('date')),
      weightKg: Number(form.get('weightKg')),
      heightCm: Number(form.get('heightCm')),
    };
    await updateMember({ ...member, growth: { ...member.growth, measurements: [...member.growth.measurements, measurement] } });
    event.currentTarget.reset();
  }
  const measurements = [...member.growth.measurements].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <section className="growth-panel">
      <div className="switch-row">
        <div><h3>Cân nặng · Chiều cao</h3><p>{member.growth.enabled && nextDate ? `Lần cân đo kế tiếp: ${formatDate(nextDate)}` : 'Đang tắt theo dõi định kỳ'}</p></div>
        <label className="switch"><input type="checkbox" checked={member.growth.enabled} onChange={(event) => updateMember({ ...member, growth: { ...member.growth, enabled: event.target.checked } })} /><span /></label>
      </div>
      {member.growth.enabled && (
        <>
          <div className="frequency-row" aria-label="Tần suất cân đo">
            {([1, 2, 3, 6] as GrowthFrequency[]).map((frequency) => (
              <button key={frequency} className={member.growth.frequencyMonths === frequency ? 'active' : ''} onClick={() => updateMember({ ...member, growth: { ...member.growth, frequencyMonths: frequency } })}>
                {frequency} tháng/lần
              </button>
            ))}
          </div>
          <form className="measurement-form" onSubmit={addMeasurement}>
            <label>Ngày đo<input name="date" type="date" required defaultValue={todayIso()} /></label>
            <label>Cân nặng (kg)<input name="weightKg" type="number" min="0.1" step="0.1" required /></label>
            <label>Chiều cao (cm)<input name="heightCm" type="number" min="1" step="0.1" required /></label>
            <button className="primary">Lưu số đo</button>
          </form>
          {measurements.length > 0 && (
            <div className="history-list">
              {measurements.map((item, index) => {
                const previous = measurements[index + 1];
                return <div key={item.id}><strong>{formatDate(item.date)}</strong><span>{item.weightKg} kg · {item.heightCm} cm{previous ? ` · thay đổi ${(item.weightKg - previous.weightKg).toFixed(1)} kg, ${(item.heightCm - previous.heightCm).toFixed(1)} cm` : ''}</span></div>;
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function DocumentsView({ data, onChange, dataKey, selectedDocumentId, onSelectedDocumentChange }: { data: AppData; onChange: (data: AppData) => Promise<void>; dataKey: CryptoKey | null; selectedDocumentId: string; onSelectedDocumentChange: (id: string) => void }) {
  const selectedDocument = data.documents.find((doc) => doc.id === selectedDocumentId);
  const [showForm, setShowForm] = useState(false);
  const [fields, setFields] = useState({ memberId: data.members[0]?.id ?? '', type: '', date: '', facility: '', diagnosis: '', medication: '', followUpDate: '', needsReview: false });
  const [attachment, setAttachment] = useState<File | null>(null);
  const [ocrText, setOcrText] = useState('');
  const [ocrStatus, setOcrStatus] = useState('');
  const [ocrError, setOcrError] = useState('');
  const [ocrSuggestedMember, setOcrSuggestedMember] = useState('');
  const [autoFilled, setAutoFilled] = useState<Set<string>>(new Set());
  const [ocrConfidence, setOcrConfidence] = useState<OcrFields['confidence'] | null>(null);
  const [followUpMode, setFollowUpMode] = useState<'none' | 'date'>('none');
  const [showAiConsent, setShowAiConsent] = useState(false);
  const [aiConsent, setAiConsent] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  function updateField(name: keyof typeof fields, value: string | boolean) {
    setFields((current) => ({ ...current, [name]: value }));
    setAutoFilled((current) => { const next = new Set(current); next.delete(name); return next; });
  }
  async function selectAttachment(file?: File) {
    setAttachment(file ?? null); setFields((current) => ({ ...current, type: '', date: '', facility: '', diagnosis: '', medication: '', followUpDate: '', needsReview: false })); setOcrText(''); setOcrError(''); setOcrStatus(''); setOcrSuggestedMember(''); setAutoFilled(new Set()); setOcrConfidence(null); setShowAiConsent(false); setAiConsent(false); setFollowUpMode('none');
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { setOcrError('Chứng từ lớn hơn 8 MB. Hãy nén hoặc chụp lại nhỏ hơn.'); return; }
    setOcrStatus('Đang chuẩn bị OCR trên thiết bị…');
    try {
      const { readDocument, parseMedicalText } = await import('./lib/ocr');
      const text = await readDocument(file, setOcrStatus);
      setOcrText(text);
      const parsed = parseMedicalText(text, data.members);
      const next: Partial<typeof fields> = {};
      const filled = new Set<string>();
      for (const key of ['type', 'date', 'facility', 'diagnosis', 'medication', 'followUpDate'] as const) {
        const value = parsed[key];
        if (value) { next[key] = value; filled.add(key); }
      }
      setFields((current) => ({ ...current, ...next, needsReview: true })); if (next.followUpDate) setFollowUpMode('date');
      setAutoFilled(filled); setOcrSuggestedMember(parsed.memberId ?? ''); setOcrConfidence(parsed.confidence);
      setOcrStatus(text.trim().length >= 20 ? 'Đã đọc xong bằng PaddleOCR v2. Hãy kiểm tra các trường được tự điền.' : 'Không tìm thấy đủ văn bản; bạn vẫn có thể nhập thủ công và lưu tệp đính kèm.');
    } catch (caught) {
      setOcrError(caught instanceof Error ? caught.message : 'OCR không thành công. Bạn vẫn có thể nhập thủ công và lưu tệp.');
      setOcrStatus('OCR gặp lỗi; bạn vẫn có thể nhập thủ công và lưu tệp đính kèm.');
    }
  }
  async function runGemini() {
    if (!attachment || !aiConsent) return;
    const apiKey = data.settings.geminiApiKey?.trim();
    if (!apiKey) { setOcrError('Chưa lưu API key. Hãy thêm key trong Cài đặt → AI đọc chứng từ.'); setShowAiConsent(false); return; }
    setAiBusy(true); setOcrError(''); setOcrStatus('Đang gửi chứng từ trực tiếp đến Google Gemini…');
    try {
      const result = await requestGemini(attachment, apiKey, data.settings.geminiModel?.trim() || DEFAULT_GEMINI_MODEL);
      const mapped = mapGeminiFields(result);
      const filled = new Set<string>();
      const next: Partial<typeof fields> = {};
      for (const [key, value] of Object.entries(mapped) as Array<[keyof typeof mapped, string]>) if (value) { (next as Record<string, unknown>)[key] = value; filled.add(key); }
      setFields((current) => ({ ...current, ...next, needsReview: true })); setFollowUpMode(next.followUpDate ? 'date' : 'none'); setOcrConfidence(null);
      setAutoFilled(filled); setOcrSuggestedMember(suggestGeminiMember(result, data.members)); setOcrText(result.rawText ?? '');
      setOcrStatus('Gemini đã trích xuất. Hãy kiểm tra kỹ mọi trường được tự điền trước khi lưu.'); setShowAiConsent(false); setAiConsent(false);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message.replaceAll(data.settings.geminiApiKey ?? '\u0000', '[đã ẩn]') : 'Không đọc được chứng từ bằng Gemini.';
      setOcrError(message); setOcrStatus('AI đọc chứng từ gặp lỗi; bạn vẫn có thể dùng PaddleOCR hoặc nhập thủ công.');
    } finally { setAiBusy(false); }
  }
  async function addDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    let attachmentDataUrl: string | undefined;
    let attachmentName: string | undefined;
    if (attachment?.size) {
      if (attachment.size > 8 * 1024 * 1024) return window.alert('Chứng từ lớn hơn 8 MB. Hãy nén hoặc chụp lại nhỏ hơn.');
      attachmentDataUrl = await fileToDataUrl(attachment);
      attachmentName = attachment.name;
    }
    const doc: HealthDocument = {
      id: makeId(),
      memberId: fields.memberId,
      type: fields.type.trim(),
      date: fields.date,
      facility: fields.facility.trim(),
      diagnosis: fields.diagnosis.trim(),
      medication: fields.medication.trim(),
      followUpDate: followUpMode === 'date' ? fields.followUpDate : '',
      needsReview: fields.needsReview,
      attachmentName,
      attachmentDataUrl,
      createdAt: new Date().toISOString(),
    };
    await onChange({ ...data, documents: [doc, ...data.documents] });
    setShowForm(false);
  }
  return (
    <section className="page">
      <div className="page-title"><div><p className="eyebrow">Thư viện</p><h1>Hồ sơ & chứng từ</h1></div><button className="primary" onClick={() => setShowForm((value) => !value)}>Thêm chứng từ</button></div>
      {showForm && (
        <form className="card form-stack" onSubmit={addDocument}>
          <label>Thành viên<select value={fields.memberId} onChange={(e) => updateField('memberId', e.target.value)} required>{data.members.map((member) => <option key={member.id} value={member.id}>{member.name} — {member.role}</option>)}</select></label>
          {ocrSuggestedMember && <div className="info-box"><strong>Gợi ý thành viên:</strong> {data.members.find((m) => m.id === ocrSuggestedMember)?.name}. Chỉ áp dụng khi bạn xác nhận. <button type="button" onClick={() => updateField('memberId', ocrSuggestedMember)}>Dùng gợi ý này</button></div>}
          <div className="two-columns">
            <label>Loại chứng từ{autoFilled.has('type') && <small> · Tự điền</small>}<input value={fields.type} onChange={(e) => updateField('type', e.target.value)} required placeholder="Khám bệnh, xét nghiệm, toa thuốc…" /></label>
            <label>Ngày khám{autoFilled.has('date') && <small> · Tự điền</small>}<input value={fields.date} onChange={(e) => updateField('date', e.target.value)} type="date" required /></label>
          </div>
          <label>Cơ sở khám{autoFilled.has('facility') && <small> · Tự điền</small>}<input value={fields.facility} onChange={(e) => updateField('facility', e.target.value)} /></label>
          <label>Chẩn đoán{autoFilled.has('diagnosis') && <small> · Tự điền</small>}<textarea value={fields.diagnosis} onChange={(e) => updateField('diagnosis', e.target.value)} rows={3} /></label>
          <label>Thuốc{autoFilled.has('medication') && <small> · Tự điền</small>}<textarea value={fields.medication} onChange={(e) => updateField('medication', e.target.value)} rows={3} /></label>
          <fieldset className="form-stack"><legend>Ngày tái khám{autoFilled.has('followUpDate') && <small> · Tự điền</small>}</legend><label className="check-row"><input type="radio" name="followUpMode" checked={followUpMode === 'none'} onChange={() => { setFollowUpMode('none'); updateField('followUpDate', ''); }} /> Không tái khám</label><label className="check-row"><input type="radio" name="followUpMode" checked={followUpMode === 'date'} onChange={() => setFollowUpMode('date')} /> Chọn ngày tái khám</label>{followUpMode === 'date' && <input aria-label="Ngày tái khám" value={fields.followUpDate} onChange={(e) => updateField('followUpDate', e.target.value)} type="date" required />}</fieldset>
          <label>Ảnh/file chứng từ<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf" onChange={(e) => void selectAttachment(e.target.files?.[0])} /></label>
          {attachment && <small>Đính kèm: {attachment.name} · {Math.ceil(attachment.size / 1024)} KB</small>}
          {attachment && <div className="form-stack"><button type="button" disabled={attachment.size > 8 * 1024 * 1024} onClick={() => { setShowAiConsent(true); setAiConsent(false); }}>Nhờ AI đọc giúp</button>{showAiConsent && <div className="warning"><strong>Gửi chứng từ cho Google Gemini?</strong><p>Tệp: {attachment.name} · {Math.ceil(attachment.size / 1024)} KB · {attachment.type || 'không rõ loại'}. Mô hình ưu tiên: {data.settings.geminiModel?.trim() || DEFAULT_GEMINI_MODEL}; nếu quá tải, ứng dụng tự thử gemini-3.5-flash-lite rồi gemini-3.1-flash-lite.</p><p>Toàn bộ tệp sẽ được gửi trực tiếp từ trình duyệt đến Google để trích xuất. Tùy loại tài khoản/dịch vụ, Google có thể dùng dữ liệu để cải thiện sản phẩm hoặc con người xem xét; với hồ sơ y tế, nên dùng dự án API trả phí và xem chính sách hiện hành.</p><label className="check-row"><input type="checkbox" checked={aiConsent} onChange={(event) => setAiConsent(event.target.checked)} /> Tôi đồng ý gửi tệp này cho Google Gemini</label><div className="button-row"><button type="button" disabled={!aiConsent || aiBusy} onClick={() => void runGemini()}>{aiBusy ? 'Đang đọc…' : 'Xác nhận gửi và đọc'}</button><button type="button" onClick={() => { setShowAiConsent(false); setAiConsent(false); }}>Hủy</button></div></div>}</div>}
          <div className="info-box">PaddleOCR xử lý ảnh/PDF ngay trên thiết bị; chứng từ không được tải lên. Lần đầu dùng, trình duyệt tải mô hình OCR tiếng Việt từ máy chủ mô hình; kích thước tải xuống thay đổi theo cấu hình và SDK không công bố tổng dung lượng cố định. Mô hình có thể được trình duyệt cache.{ocrStatus && <p role="status">{ocrStatus}</p>}{ocrError && <p className="error" role="alert">{ocrError}</p>}{ocrConfidence && <p>{ocrConfidence === 'low' ? 'Độ tin cậy thấp: vui lòng kiểm tra kỹ hoặc nhập lại.' : 'OCR có thể sai; hãy kiểm tra từng trường trước khi lưu.'}</p>}</div>
          {ocrText && <details><summary>Văn bản OCR thô để đối chiếu</summary><pre className="ocr-text">{ocrText}</pre></details>}
          <label className="check-row"><input checked={fields.needsReview} onChange={(e) => updateField('needsReview', e.target.checked)} type="checkbox" /> Đánh dấu cần xem lại</label>
          <button className="primary">Lưu chứng từ</button>
        </form>
      )}
      {data.documents.length === 0 ? <p className="empty">Chưa có chứng từ nào.</p> : [...data.documents]
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((doc) => <DocumentCard key={doc.id} doc={doc} member={data.members.find((member) => member.id === doc.memberId)} onOpen={() => onSelectedDocumentChange(doc.id)} />)}
      {selectedDocument && <DocumentDetail doc={selectedDocument} member={data.members.find((member) => member.id === selectedDocument.memberId)} onClose={() => onSelectedDocumentChange('')} onDelete={() => { void onChange({ ...data, documents: data.documents.filter((item) => item.id !== selectedDocument.id) }); onSelectedDocumentChange(''); }} onAttachment={(open) => {
        const doc = selectedDocument;
        const preview = open ? window.open('', '_blank') : null;
        void (async () => { try { if (!dataKey) throw new Error('Kho chưa mở khóa.'); const bytes = await getAttachmentBytes(doc, dataKey); const inlineMime = doc.attachmentDataUrl?.match(/^data:([^;,]+)/)?.[1]; const blob = new Blob([bytes.slice().buffer], { type: doc.attachmentRef?.mimeType ?? inlineMime ?? 'application/octet-stream' }); const url = URL.createObjectURL(blob); if (open && preview) preview.location.href = url; else { preview?.close(); const link = document.createElement('a'); link.href = url; link.download = doc.attachmentName ?? 'chung-tu'; link.click(); } window.setTimeout(() => URL.revokeObjectURL(url), 60_000); } catch (caught) { preview?.close(); window.alert(caught instanceof Error ? caught.message : 'Không mở được chứng từ.'); } })();
      }} />}
    </section>
  );
}

function DocumentDetail({ doc, member, onClose, onDelete, onAttachment }: { doc: HealthDocument; member?: Member; onClose: () => void; onDelete: () => void; onAttachment: (open: boolean) => void }) {
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="card document-detail" role="dialog" aria-modal="true" aria-labelledby="document-detail-title">
    <div className="section-heading"><div><p className="eyebrow">Chi tiết chứng từ</p><h2 id="document-detail-title">{doc.type}</h2></div><button type="button" aria-label="Đóng" onClick={onClose}>×</button></div>
    <dl className="document-fields"><div><dt>Thành viên</dt><dd>{member?.name ?? 'Chưa phân loại'}</dd></div><div><dt>Ngày khám</dt><dd>{formatDate(doc.date)}</dd></div><div><dt>Cơ sở khám</dt><dd>{doc.facility || 'Chưa ghi'}</dd></div><div><dt>Trạng thái</dt><dd>{doc.needsReview ? 'Cần xem lại' : 'Đã ghi nhận'}</dd></div><div><dt>Chẩn đoán</dt><dd>{doc.diagnosis || 'Chưa ghi'}</dd></div><div><dt>Thuốc</dt><dd>{doc.medication || 'Chưa ghi'}</dd></div><div><dt>Tái khám</dt><dd>{doc.followUpDate ? formatDate(doc.followUpDate) : 'Không có lịch'}</dd></div></dl>
    {(doc.attachmentDataUrl || doc.attachmentRef) && <div className="form-stack"><strong>Tệp đính kèm: {doc.attachmentName ?? 'Chứng từ'}</strong><div className="button-row"><button type="button" onClick={() => onAttachment(true)}>Xem chứng từ</button><button type="button" onClick={() => onAttachment(false)}>Tải chứng từ</button></div></div>}
    <div className="button-row document-detail-actions"><button type="button" className="danger ghost" onClick={onDelete}>Xóa chứng từ</button><button type="button" onClick={onClose}>Quay lại</button></div>
  </section></div>;
}

interface ReminderItem { id: string; date: string; title: string; detail: string; kind: 'follow-up' | 'growth' }

function collectReminders(data: AppData): ReminderItem[] {
  const followUps = data.settings.remindFollowUps ? data.documents
    .filter((doc) => doc.followUpDate)
    .map((doc) => ({
      id: `doc-${doc.id}`,
      date: doc.followUpDate,
      title: `Tái khám — ${data.members.find((member) => member.id === doc.memberId)?.name ?? 'Thành viên'}`,
      detail: `${doc.type}${doc.facility ? ` · ${doc.facility}` : ''}`,
      kind: 'follow-up' as const,
    })) : [];
  const growth = data.settings.remindGrowth ? data.members.flatMap((member) => {
    const date = nextGrowthDate(member);
    return date ? [{ id: `growth-${member.id}`, date, title: `Cân đo — ${member.name}`, detail: 'Cập nhật cân nặng và chiều cao', kind: 'growth' as const }] : [];
  }) : [];
  return [...followUps, ...growth].sort((a, b) => a.date.localeCompare(b.date));
}

function RemindersView({ data, onOpenMembers }: { data: AppData; onOpenMembers: () => void }) {
  const reminders = collectReminders(data);
  return (
    <section className="page">
      <p className="eyebrow">Lịch gia đình</p><h1>Nhắc lịch</h1>
      {reminders.length === 0 ? <p className="empty">Chưa có lịch tái khám hoặc cân đo.</p> : reminders.map((item) => {
        const days = daysUntil(item.date);
        return (
          <article className="card reminder-card" key={item.id}>
            <div><strong>{item.title}</strong><span>{item.detail}</span><span>{formatDate(item.date)}{days !== null && days < 0 ? ' · Đã đến lịch' : days === 0 ? ' · Hôm nay' : ''}</span></div>
            {item.kind === 'growth' && <button onClick={onOpenMembers}>Cập nhật số đo</button>}
          </article>
        );
      })}
    </section>
  );
}

function AiView({ data }: { data: AppData }) {
  const [memberId, setMemberId] = useState(data.members[0]?.id ?? '');
  const [hideIdentity, setHideIdentity] = useState(true);
  const [consent, setConsent] = useState(false);
  const member = data.members.find((item) => item.id === memberId);
  const docs = data.documents.filter((doc) => doc.memberId === memberId);
  const preview = member ? [
    `Thành viên: ${hideIdentity ? member.role : member.name}`,
    `Số chứng từ trong phạm vi: ${docs.length}`,
    ...docs.slice(0, 5).map((doc) => `- ${formatDate(doc.date)} · ${doc.type} · ${doc.diagnosis || 'Chưa ghi chẩn đoán'}`),
  ].join('\n') : '';
  return (
    <section className="page">
      <p className="eyebrow">Tham vấn trong ứng dụng</p><h1>AI tham vấn</h1>
      <p className="info-box">AI chưa được nối ở bản đầu. Màn hình này chỉ chuẩn bị phạm vi và bản xem trước; ứng dụng không gửi dữ liệu đi đâu.</p>
      <div className="card form-stack">
        <label>Chọn thành viên<select value={memberId} onChange={(event) => setMemberId(event.target.value)}>{data.members.map((item) => <option key={item.id} value={item.id}>{item.name} — {item.role}</option>)}</select></label>
        <label className="check-row"><input type="checkbox" checked={hideIdentity} onChange={(event) => setHideIdentity(event.target.checked)} /> Che tên khi tham vấn</label>
        <label>Dữ liệu dự kiến dùng<textarea readOnly rows={7} value={preview} /></label>
        <label className="check-row"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} /> Tôi đã xem phạm vi dữ liệu và đồng ý khi tính năng AI được nối</label>
        <button className="primary" disabled>AI chưa được nối</button>
        <small>AI không thay thế bác sĩ. Khi nối AI cloud, ứng dụng phải hỏi đồng ý riêng cho từng lần gửi.</small>
      </div>
    </section>
  );
}

function SettingsView({ data, isSample, envelope, dataKey, onChange, onEnvelopeChange, onRestore, onNotice, syncStatus, syncError, syncMeta, hasToken, tokenVersion, onConnect, onSync, onDisconnect, onUseRemote, onKeepLocal, conflict, driveRestore, onDriveRestore }: {
  data: AppData;
  isSample: boolean;
  envelope: VaultEnvelope | null;
  dataKey: CryptoKey | null;
  onChange: (data: AppData) => Promise<void>;
  onEnvelopeChange: (envelope: VaultEnvelope) => void;
  onRestore: (file: File, secret: string, method: 'password' | 'recovery') => Promise<void>;
  onNotice: (notice: string) => void;
  syncStatus: string; syncError: string; syncMeta: SyncMetadata | null; hasToken: boolean; tokenVersion: number;
  onConnect: () => Promise<void>; onSync: () => Promise<void>; onDisconnect: () => Promise<void>;
  onUseRemote: () => Promise<void>; onKeepLocal: () => Promise<void>; conflict: boolean;
  driveRestore: VaultEnvelope | null; onDriveRestore: (secret: string, method: 'password' | 'recovery') => Promise<void>;
}) {
  const [message, setMessage] = useState('');
  const [geminiKeyDraft, setGeminiKeyDraft] = useState(data.settings.geminiApiKey ?? '');
  const [geminiModelDraft, setGeminiModelDraft] = useState(data.settings.geminiModel ?? DEFAULT_GEMINI_MODEL);
  async function updateSettings(patch: Partial<AppData['settings']>) {
    await onChange({ ...data, settings: { ...data.settings, ...patch } });
  }
  async function changeFamilyPhoto(file: File) {
    if (file.size > 8 * 1024 * 1024) return setMessage('Ảnh gia đình lớn hơn 8 MB. Hãy chọn ảnh nhỏ hơn.');
    await updateSettings({ familyPhotoDataUrl: await fileToDataUrl(file), showFamilyPhoto: true });
  }
  function exportBackup() {
    if (!envelope || isSample) return;
    downloadText(
      `so-suc-khoe-tu-quan-sao-luu-${todayIso()}.json`,
      JSON.stringify(makeBackup(envelope), null, 2),
      'application/json;charset=utf-8',
    );
    onNotice('Đã xuất file sao lưu mã hóa. Hãy cất file cùng mật khẩu/mã khôi phục ở nơi an toàn.');
  }
  async function submitPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!envelope || !dataKey || isSample) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get('newPassword') ?? '');
    const confirm = String(form.get('confirmPassword') ?? '');
    if (password.length < 8) return setMessage('Mật khẩu mới cần ít nhất 8 ký tự.');
    if (password !== confirm) return setMessage('Hai lần nhập mật khẩu mới chưa khớp.');
    const updated = await changeVaultPassword(envelope, dataKey, password);
    await saveVaultEnvelope(updated);
    onEnvelopeChange(updated);
    event.currentTarget.reset();
    setMessage('Đã đổi mật khẩu chính. Mã khôi phục cũ vẫn dùng được.');
  }
  return (
    <section className="page">
      <p className="eyebrow">Tùy chọn</p><h1>Cài đặt</h1>
      {message && <p className="info-box">{message}</p>}
      <SettingsGroup title="Hiển thị">
        <div className="switch-row">
          <div><strong>Ảnh gia đình ở đầu trang</strong><span>{data.settings.showFamilyPhoto ? 'Đang bật' : 'Đang tắt'}</span></div>
          <label className="switch"><input type="checkbox" checked={data.settings.showFamilyPhoto} onChange={(event) => updateSettings({ showFamilyPhoto: event.target.checked })} /><span /></label>
        </div>
        {data.settings.showFamilyPhoto && (
          <div className="family-setting">
            {data.settings.familyPhotoDataUrl
              ? <img src={data.settings.familyPhotoDataUrl} alt="Ảnh gia đình đang dùng" />
              : <div className="family-placeholder small"><span>♥</span><strong>Chưa có ảnh gia đình</strong></div>}
            <label className="file-button">Đổi ảnh gia đình<input type="file" accept="image/*" onChange={(event) => event.target.files?.[0] && changeFamilyPhoto(event.target.files[0])} /></label>
          </div>
        )}
      </SettingsGroup>
      <SettingsGroup title="AI đọc chứng từ">
        <p>Gemini là tùy chọn. Tệp chỉ được gửi khi bạn xác nhận riêng trong biểu mẫu chứng từ. Dữ liệu y tế có thể được xử lý theo điều khoản tài khoản Google; free tier có thể dùng dữ liệu để cải thiện sản phẩm và con người xem xét. Khuyến nghị dùng dự án API trả phí cho hồ sơ y tế.</p>
        <p><a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer">Tạo API key trong Google AI Studio</a></p>
        <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void updateSettings({ geminiApiKey: geminiKeyDraft.trim(), geminiModel: geminiModelDraft.trim() || DEFAULT_GEMINI_MODEL }).then(() => setMessage('Đã lưu cài đặt Gemini trong kho mã hóa.')); }}>
          <label>Gemini API key<input type="password" autoComplete="new-password" value={geminiKeyDraft} onChange={(event) => setGeminiKeyDraft(event.target.value)} placeholder="Dán API key của bạn" /></label>
          <label>Tên model<input value={geminiModelDraft} onChange={(event) => setGeminiModelDraft(event.target.value)} placeholder={DEFAULT_GEMINI_MODEL} /></label>
          <div className="button-row"><button type="submit">Lưu cài đặt AI</button><button type="button" disabled={!data.settings.geminiApiKey && !geminiKeyDraft} onClick={() => { setGeminiKeyDraft(''); void updateSettings({ geminiApiKey: '' }).then(() => setMessage('Đã xóa API key khỏi kho mã hóa.')); }}>Xóa API key đã lưu</button></div>
        </form>
        <small>Key được lưu trong payload AppData mã hóa của kho này. Không ghi key vào nhật ký ứng dụng.</small>
      </SettingsGroup>
      <SettingsGroup title="Bảo mật & khóa">
        <p>Kho tự khóa sau 5 phút không thao tác. Dữ liệu được mã hóa AES-GCM 256; mật khẩu được xử lý bằng PBKDF2-SHA256.</p>
        {isSample ? <p className="warning">Chế độ mẫu không đổi mật khẩu và không ghi dữ liệu thật.</p> : (
          <form className="form-stack" onSubmit={submitPassword}>
            <label>Mật khẩu chính mới<input name="newPassword" type="password" autoComplete="new-password" required minLength={8} /></label>
            <label>Nhập lại mật khẩu mới<input name="confirmPassword" type="password" autoComplete="new-password" required minLength={8} /></label>
            <button>Đổi mật khẩu</button>
          </form>
        )}
      </SettingsGroup>
      <SettingsGroup title="Sao lưu & dữ liệu">
        <div className="storage-options">
          <label><input type="radio" name="storage" checked={data.settings.storageProvider === 'local'} onChange={() => updateSettings({ storageProvider: 'local' })} /> Trên thiết bị này <small>Đang dùng IndexedDB mã hóa</small></label>
          <label className={!hasToken ? 'disabled-option' : ''}><input type="radio" name="storage" disabled={!hasToken} checked={data.settings.storageProvider === 'google-drive'} onChange={() => updateSettings({ storageProvider: 'google-drive' })} /> Google Drive <small>{hasToken ? 'Đã kết nối trong phiên này' : 'Kết nối bên dưới để bật'}</small></label>
          <label className="disabled-option"><input type="radio" disabled /> OneDrive <small>Chưa nối đồng bộ</small></label>
        </div>
        <div className="form-stack"><strong>Google Drive · {syncStatus}</strong><small>{pendingAttachments(data).length} chứng từ đang ở thiết bị/chờ tải lên</small>{syncMeta && <small>Lần đồng bộ gần nhất: {new Date(syncMeta.lastSyncedAt).toLocaleString('vi-VN')}</small>}{syncError && <p className="error" role="alert">{syncError}</p>}{!hasToken ? <button type="button" disabled={isSample || !envelope} onClick={() => void onConnect()}>Kết nối Google Drive</button> : <div className="button-row"><button type="button" onClick={() => void onSync()}>Đồng bộ ngay</button><button type="button" onClick={() => { void onDisconnect(); if (data.settings.storageProvider === 'google-drive') void updateSettings({ storageProvider: 'local' }); }}>Ngắt kết nối</button></div>}{conflict && <div className="warning"><p>Hai bản đã thay đổi. Hãy chọn rõ phiên bản cần giữ; bản Drive cũ vẫn được giữ làm snapshot.</p><div className="button-row"><button type="button" onClick={() => void onUseRemote()}>Dùng bản Drive</button><button type="button" onClick={() => void onKeepLocal()}>Giữ bản trên thiết bị thành phiên bản mới</button></div></div>}<small>Snapshot chứa tham chiếu mã hóa; chứng từ được tải lên thành tệp mã hóa riêng trong attachments/.</small><small>Email tài khoản Google được lưu riêng trong metadata đồng bộ trên thiết bị để gợi ý kết nối im lặng, ngoài kho mã hóa.</small></div>
        {conflict && driveRestore && <DriveRestoreBox onConnect={onConnect} envelope={driveRestore} error={syncError} status="Nhập thông tin mở khóa của bản Drive để lưu bản đó trên thiết bị." onRestore={onDriveRestore} />}
        <p>File sao lưu chỉ chứa vault mã hóa. Sau khi chứng từ được chuyển thành blob riêng, hãy giữ Drive khả dụng để khôi phục và tải lại các chứng từ đó; bản sao lưu này không chứa blob riêng.</p>
        <button className="primary" disabled={isSample || !envelope} onClick={exportBackup}>Xuất sao lưu mã hóa</button>
        {!isSample && <RestoreBox onRestore={onRestore} />}
      </SettingsGroup>
      <SettingsGroup title="Thông báo">
        <ToggleRow label="Nhắc tái khám" checked={data.settings.remindFollowUps} onChange={(checked) => updateSettings({ remindFollowUps: checked })} />
        <ToggleRow label="Nhắc cân đo" checked={data.settings.remindGrowth} onChange={(checked) => updateSettings({ remindGrowth: checked })} />
        <p>Nhắc lịch hiện trong ứng dụng. Thông báo đẩy khi đóng ứng dụng sẽ phụ thuộc bản PWA/APK/setup.exe ở mốc sau.</p>
      </SettingsGroup>
      <SettingsGroup title="Thông tin">
        <p><strong>Sổ Sức Khỏe Tự Quản 0.1.0</strong></p>
        <p>Dự án cộng đồng mã nguồn mở AGPL-3.0, độc lập và không liên kết với Bộ Y tế hay VNeID.</p>
        <p>Google Drive dùng thư mục nhìn thấy được và chỉ lưu snapshot mã hóa. OneDrive chưa kết nối.</p>
      </SettingsGroup>
    </section>
  );
}

function SettingsGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="card settings-group"><h2>{title}</h2>{children}</section>;
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="switch-row"><strong>{label}</strong><label className="switch"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><span /></label></div>
  );
}
