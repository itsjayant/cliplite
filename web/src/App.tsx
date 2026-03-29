import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth'
import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore'
import { type DragEvent, type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { auth, db } from './firebase'
import { supabase, supabaseBucket } from './supabase'
import './App.css'

type PasteKind = 'text' | 'file' | 'image'

type PasteItem = {
  id: string
  ownerId: string
  kind: PasteKind
  content?: string
  fileName?: string
  contentType?: string
  sizeBytes?: number
  storagePath?: string
  burnAfterRead?: boolean
  expiresAt?: Timestamp
  createdAt?: Timestamp
}

type Toast = { id: number; message: string; type: 'success' | 'error' }

const MAX_TEXT_LENGTH = 20_000
const MAX_FILE_BYTES = 512 * 1024
const MAX_IMAGE_BYTES = 256 * 1024
const PUBLIC_STORAGE_NOTICE = 'Pilot mode: uploaded files and images are stored in a public bucket. Do not upload sensitive data.'

const KIND_ICONS: Record<PasteKind, string> = {
  text: '✦',
  file: '⬡',
  image: '◈',
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(value?: Timestamp): string {
  if (!value) return '—'
  const d = new Date(value.toMillis())
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function timeUntil(value?: Timestamp): string {
  if (!value) return ''
  const diff = value.toMillis() - Date.now()
  const days = Math.ceil(diff / 86_400_000)
  if (days <= 0) return 'Expiring now'
  if (days === 1) return '1 day left'
  return `${days} days left`
}

function buildStoragePath(userId: string, pasteId: string, file: File): string {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '-').toLowerCase()
  const randomPart = crypto.randomUUID()
  return `${userId}/${pasteId}/${randomPart}-${safeName}`
}

function getPublicStorageUrl(path: string): string {
  const { data } = supabase.storage.from(supabaseBucket).getPublicUrl(path)
  return data.publicUrl
}

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [kind, setKind] = useState<PasteKind>('text')
  const [text, setText] = useState('')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [expiryDays, setExpiryDays] = useState<7 | 30>(7)
  const [burnAfterRead, setBurnAfterRead] = useState(false)
  const [items, setItems] = useState<PasteItem[]>([])
  const [busy, setBusy] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [previewItem, setPreviewItem] = useState<PasteItem | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [activeTab, setActiveTab] = useState<'compose' | 'library'>('compose')
  const toastCounter = useRef(0)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const pushToast = useCallback((message: string, type: Toast['type'] = 'success') => {
    const id = ++toastCounter.current
    setToasts((prev) => [...prev, { id, message, type }])
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 3200)
  }, [])

  useEffect(() => {
    return onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser)
      setAuthReady(true)
    })
  }, [])

  useEffect(() => {
    if (!user) { setItems([]); return }
    const q = query(
      collection(db, 'pastes'),
      where('ownerId', '==', user.uid),
      orderBy('createdAt', 'desc'),
    )
    return onSnapshot(q, (snapshot) => {
      const now = Date.now()
      const nextItems: PasteItem[] = snapshot.docs
        .map((snap) => ({ id: snap.id, ...(snap.data() as Omit<PasteItem, 'id'>) }))
        .filter((item) => {
          const ea = item.expiresAt as Timestamp | undefined
          return !ea || ea.toMillis() > now
        })
      setItems(nextItems)
    })
  }, [user])

  const stats = useMemo(() => {
    const files = items.filter((i) => i.kind !== 'text').length
    return { total: items.length, files, textItems: items.length - files }
  }, [items])

  async function handleSignIn(): Promise<void> {
    try {
      await signInWithPopup(auth, new GoogleAuthProvider())
      pushToast('Signed in successfully')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sign in failed', 'error')
    }
  }

  async function handleSignOut(): Promise<void> {
    try {
      await signOut(auth)
      setPreviewItem(null)
      pushToast('Signed out')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sign out failed', 'error')
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault()
    setDragOver(false)
    const file = event.dataTransfer.files[0]
    if (!file) return
    const isImage = file.type.startsWith('image/')
    setKind(isImage ? 'image' : 'file')
    setSelectedFile(file)
  }

  async function handleCreatePaste(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!user) { pushToast('Please sign in first', 'error'); return }
    setBusy(true)
    let uploadedPath: string | null = null
    try {
      const expiresAt = Timestamp.fromDate(new Date(Date.now() + expiryDays * 86_400_000))

      if (kind === 'text') {
        const trimmed = text.trim()
        if (!trimmed) throw new Error('Text paste cannot be empty')
        if (trimmed.length > MAX_TEXT_LENGTH) throw new Error(`Text exceeds ${MAX_TEXT_LENGTH} chars`)
        await addDoc(collection(db, 'pastes'), {
          ownerId: user.uid, kind, content: trimmed, burnAfterRead, expiresAt, createdAt: serverTimestamp(),
        })
        setText('')
        pushToast('Paste saved!')
      } else {
        if (!selectedFile) throw new Error('Select a file first')
        const maxBytes = kind === 'image' ? MAX_IMAGE_BYTES : MAX_FILE_BYTES
        if (selectedFile.size > maxBytes)
          throw new Error(`${kind === 'image' ? 'Image' : 'File'} exceeds ${Math.floor(maxBytes / 1024)} KB`)
        const docRef = doc(collection(db, 'pastes'))
        const storagePath = buildStoragePath(user.uid, docRef.id, selectedFile)
        uploadedPath = storagePath
        const uploadResult = await supabase.storage.from(supabaseBucket).upload(storagePath, selectedFile, {
          cacheControl: '3600',
          upsert: false,
          contentType: selectedFile.type || 'application/octet-stream',
        })
        if (uploadResult.error) throw uploadResult.error
        await setDoc(docRef, {
          ownerId: user.uid, kind, fileName: selectedFile.name,
          contentType: selectedFile.type || 'application/octet-stream',
          sizeBytes: selectedFile.size, storagePath, burnAfterRead, expiresAt, createdAt: serverTimestamp(),
        })
        setSelectedFile(null)
        if (fileInputRef.current) fileInputRef.current.value = ''
        pushToast('File uploaded!')
      }
      setActiveTab('library')
    } catch (err) {
      if (uploadedPath) {
        await supabase.storage.from(supabaseBucket).remove([uploadedPath]).catch(() => undefined)
      }
      pushToast(err instanceof Error ? err.message : 'Failed to save', 'error')
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete(item: PasteItem): Promise<void> {
    if (!user) return
    try {
      if (item.storagePath) {
        await supabase.storage.from(supabaseBucket).remove([item.storagePath]).catch(() => undefined)
      }
      await deleteDoc(doc(db, 'pastes', item.id))
      if (previewItem?.id === item.id) setPreviewItem(null)
      pushToast('Deleted')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Delete failed', 'error')
    }
  }

  async function handleOpen(item: PasteItem): Promise<void> {
    try {
      if (item.kind === 'text') {
        if (item.content) await navigator.clipboard.writeText(item.content)
        setCopiedId(item.id)
        setTimeout(() => setCopiedId(null), 2000)
        setPreviewItem(item)
        pushToast('Copied to clipboard!')
      } else if (item.storagePath) {
        const url = getPublicStorageUrl(item.storagePath)
        setPreviewItem({ ...item, content: url })
        window.open(url, '_blank', 'noopener,noreferrer')
        pushToast('Opened file')
      }
      if (item.burnAfterRead) {
        await handleDelete(item)
        pushToast('Burned after read 🔥')
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Open failed', 'error')
    }
  }

  const kindLabel: Record<PasteKind, string> = { text: 'Text', file: 'File', image: 'Image' }

  return (
    <>
      {/* Toast rack */}
      <div className="toast-rack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.type}`}>{t.message}</div>
        ))}
      </div>

      <div className="shell">
        {/* Sidebar */}
        <aside className="sidebar">
          <div className="logo">
            <span className="logo-icon">◈</span>
            <span className="logo-text">ClipLite</span>
          </div>

          <nav className="nav">
            <button
              className={`nav-item${activeTab === 'compose' ? ' active' : ''}`}
              onClick={() => setActiveTab('compose')}
            >
              <span>＋</span> New paste
            </button>
            <button
              className={`nav-item${activeTab === 'library' ? ' active' : ''}`}
              onClick={() => setActiveTab('library')}
            >
              <span>◧</span> Library
              {stats.total > 0 && <span className="badge">{stats.total}</span>}
            </button>
          </nav>

          <div className="sidebar-footer">
            {!authReady && <p className="muted">Checking session…</p>}
            {authReady && !user && (
              <div className="auth-box">
                <button className="btn btn--primary btn--full" onClick={handleSignIn}>
                  Sign in with Google
                </button>
              </div>
            )}
            {authReady && user && (
              <div className="auth-box">
                <p className="user-email" title={user.email ?? ''}>{user.email}</p>
                <button className="btn btn--ghost btn--full" onClick={handleSignOut}>Sign out</button>
              </div>
            )}
          </div>
        </aside>

        {/* Main */}
        <main className="main">
          {/* ── Compose tab ── */}
          {activeTab === 'compose' && (
            <section className="panel panel--compose">
              <div className="panel-heading">
                <h1>New paste</h1>
                <p className="muted">Text, files, or images — synced across all your devices.</p>
              </div>

              <div className="notice-banner" role="note">
                <strong>Public storage notice</strong>
                <span>{PUBLIC_STORAGE_NOTICE}</span>
              </div>

              {/* Kind tabs */}
              <div className="kind-tabs">
                {(['text', 'file', 'image'] as PasteKind[]).map((k) => (
                  <button
                    key={k}
                    className={`kind-tab${kind === k ? ' kind-tab--active' : ''}`}
                    onClick={() => setKind(k)}
                    type="button"
                  >
                    <span className="kind-icon">{KIND_ICONS[k]}</span>
                    {kindLabel[k]}
                  </button>
                ))}
              </div>

              <form className="compose-form" onSubmit={handleCreatePaste}>
                {kind === 'text' ? (
                  <div className="field">
                    <textarea
                      className="textarea"
                      rows={8}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder="Paste or type your snippet here…"
                      spellCheck={false}
                    />
                    <div className="char-count">
                      <span className={text.length > MAX_TEXT_LENGTH * 0.9 ? 'warn' : ''}>
                        {text.length.toLocaleString()}
                      </span>
                      <span className="muted"> / {MAX_TEXT_LENGTH.toLocaleString()}</span>
                    </div>
                  </div>
                ) : (
                  <div
                    className={`dropzone${dragOver ? ' dropzone--over' : ''}${selectedFile ? ' dropzone--filled' : ''}`}
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={kind === 'image' ? 'image/*' : undefined}
                      className="visually-hidden"
                      onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                    />
                    {selectedFile ? (
                      <>
                        <span className="dropzone-icon">✓</span>
                        <p className="dropzone-name">{selectedFile.name}</p>
                        <p className="muted">{formatBytes(selectedFile.size)}</p>
                      </>
                    ) : (
                      <>
                        <span className="dropzone-icon">{KIND_ICONS[kind]}</span>
                        <p>Drag & drop or <u>browse</u></p>
                        <p className="muted">Max {kind === 'image' ? '256 KB' : '512 KB'}</p>
                      </>
                    )}
                  </div>
                )}

                <div className="options-row">
                  <div className="expiry-chips">
                    {([7, 30] as const).map((d) => (
                      <button
                        type="button"
                        key={d}
                        className={`chip${expiryDays === d ? ' chip--active' : ''}`}
                        onClick={() => setExpiryDays(d)}
                      >
                        {d === 7 ? '7 days' : '30 days'}
                      </button>
                    ))}
                  </div>
                  <label className="toggle">
                    <input
                      type="checkbox"
                      checked={burnAfterRead}
                      onChange={(e) => setBurnAfterRead(e.target.checked)}
                    />
                    <span className="toggle-track" />
                    <span className="toggle-label">Burn after read</span>
                  </label>
                </div>

                <button
                  type="submit"
                  className="btn btn--primary btn--submit"
                  disabled={!user || busy}
                >
                  {busy
                    ? <><span className="spinner" /> Saving…</>
                    : <><span>＋</span> Save paste</>}
                </button>

                {!user && authReady && (
                  <p className="hint">Sign in to start saving pastes.</p>
                )}
              </form>
            </section>
          )}

          {/* ── Library tab ── */}
          {activeTab === 'library' && (
            <section className="panel panel--library">
              <div className="panel-heading">
                <div>
                  <h1>Library</h1>
                  <p className="muted">All your active pastes</p>
                </div>
                <div className="stats-chips">
                  <span className="stat-chip">{stats.total} total</span>
                  <span className="stat-chip">{stats.textItems} text</span>
                  <span className="stat-chip">{stats.files} files</span>
                </div>
              </div>

              {items.length === 0 ? (
                <div className="empty-state">
                  <span className="empty-icon">◈</span>
                  <p>No active pastes yet.</p>
                  <button className="btn btn--primary" onClick={() => setActiveTab('compose')}>
                    Create your first paste
                  </button>
                </div>
              ) : (
                <ul className="paste-list">
                  {items.map((item) => (
                    <li
                      key={item.id}
                      className={`paste-card${previewItem?.id === item.id ? ' paste-card--active' : ''}`}
                    >
                      <div className="paste-card__icon">{KIND_ICONS[item.kind]}</div>
                      <div className="paste-card__body">
                        <p className="paste-card__name">
                          {item.kind === 'text'
                            ? (item.content ?? '').slice(0, 60) || 'Empty snippet'
                            : (item.fileName ?? 'File')}
                        </p>
                        <p className="paste-card__meta">
                          <span className={`kind-badge kind-badge--${item.kind}`}>{item.kind}</span>
                          {item.sizeBytes != null && <span>{formatBytes(item.sizeBytes)}</span>}
                          <span>{formatDate(item.createdAt)}</span>
                          <span className="expiry-badge">{timeUntil(item.expiresAt)}</span>
                          {item.burnAfterRead && <span className="burn-badge">🔥 burn</span>}
                        </p>
                      </div>
                      <div className="paste-card__actions">
                        <button
                          className={`btn btn--icon${copiedId === item.id ? ' btn--copied' : ''}`}
                          onClick={() => handleOpen(item)}
                          title={item.kind === 'text' ? 'Copy' : 'Open'}
                        >
                          {copiedId === item.id ? '✓' : item.kind === 'text' ? '⎘' : '↗'}
                        </button>
                        <button
                          className="btn btn--icon btn--danger"
                          onClick={() => handleDelete(item)}
                          title="Delete"
                        >
                          ✕
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              {/* Preview panel */}
              {previewItem && previewItem.kind === 'text' && (
                <div className="preview-panel">
                  <div className="preview-panel__header">
                    <span>Preview</span>
                    <button className="btn btn--ghost btn--sm" onClick={() => setPreviewItem(null)}>✕</button>
                  </div>
                  <pre className="preview-pre">{previewItem.content}</pre>
                </div>
              )}
            </section>
          )}
        </main>
      </div>
    </>
  )
}

export default App
