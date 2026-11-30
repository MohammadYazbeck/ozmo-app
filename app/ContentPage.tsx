"use client";
/* eslint-disable react-hooks/set-state-in-effect -- effects hydrate server-backed content folders and row drafts */

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type Role = "admin" | "editor" | "designer" | "account_manager" | "content_creator" | "content_manager" | "task_manager";
type Client = { id: string; name: string; contentShortcut?: string | null };
type Entry = { id: string; folderId: string; contentType: "reel" | "story" | "post"; code: string; sequence: number; displayOrder: number; isExtra: boolean; extraSlot: number | null; date: string | null; description: string; reference: string; note: string; status: "draft" | "shot" | "production" | "posted"; items: string[] };
type FolderSummary = { id: string; clientId: string; clientName: string; clientShortcut: string | null; year: number; month: number; sharingEnabled: boolean; entryCount: number; updatedAt: string };
type Folder = FolderSummary & { shareToken: string; shareUrl: string; createdAt: string; entries: Entry[] };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const TABS = [["reel", "Reels"], ["story", "Stories"], ["post", "Posts"]] as const;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const payload = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || "Something went wrong.");
  return payload;
}

export default function ContentPage({ userRole, clients }: { userRole: Role; clients: Client[] }) {
  const canCreateFolder = ["admin", "account_manager", "task_manager"].includes(userRole);
  const [folders, setFolders] = useState<FolderSummary[]>([]);
  const [folder, setFolder] = useState<Folder | null>(null);
  const [tab, setTab] = useState<Entry["contentType"]>("reel");
  const [createOpen, setCreateOpen] = useState(false);
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Entry>>({});
  const [itemDrafts, setItemDrafts] = useState<Record<string, string>>({});

  const loadFolders = useCallback(async () => {
    try { const result = await request<{ folders: FolderSummary[] }>("/api/content"); setFolders(result.folders); }
    catch (reason) { setError((reason as Error).message); }
  }, []);
  const openFolder = useCallback(async (folderId: string) => {
    setBusy("folder"); setError(""); setMessage("");
    try { const result = await request<{ folder: Folder }>(`/api/content?folderId=${encodeURIComponent(folderId)}`); setFolder(result.folder); setDrafts(Object.fromEntries(result.folder.entries.map((entry) => [entry.id, entry]))); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(""); }
  }, []);
  useEffect(() => { void loadFolders(); }, [loadFolders]);
  useEffect(() => { if (folder) setDrafts(Object.fromEntries(folder.entries.map((entry) => [entry.id, entry]))); }, [folder]);

  const grouped = useMemo(() => {
    const result = new Map<string, FolderSummary[]>();
    folders.forEach((item) => { const key = `${item.clientName}|${item.year}`; result.set(key, [...(result.get(key) ?? []), item]); });
    return [...result.entries()];
  }, [folders]);
  const entries = folder?.entries.filter((entry) => entry.contentType === tab && !entry.isExtra) ?? [];
  const extras = folder?.entries.filter((entry) => entry.contentType === tab && entry.isExtra) ?? [];

  async function createFolder(event: FormEvent) {
    event.preventDefault(); setBusy("create"); setError(""); setMessage("");
    try { const result = await request<{ folder: Folder; existing: boolean }>("/api/content", { method: "POST", body: JSON.stringify({ action: "create_folder", clientId, year, month }) }); setFolder(result.folder); setCreateOpen(false); setMessage(result.existing ? "This content folder already existed, so it was opened." : "Monthly content folder created."); await loadFolders(); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(""); }
  }
  async function addEntry(isExtra: boolean) {
    if (!folder) return; setBusy(`add-${isExtra}`); setError("");
    try { const result = await request<{ folder: Folder }>("/api/content", { method: "POST", body: JSON.stringify({ action: "create_entry", folderId: folder.id, contentType: tab, isExtra }) }); setFolder(result.folder); await loadFolders(); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(""); }
  }
  async function saveEntry(entryId: string) {
    const draft = drafts[entryId]; if (!draft) return; setBusy(entryId); setError("");
    try { const result = await request<{ folder: Folder }>("/api/content", { method: "PATCH", body: JSON.stringify({ action: "update_entry", entryId, date: draft.date, description: draft.description, reference: draft.reference, note: draft.note, status: draft.status, items: draft.items }) }); setFolder(result.folder); setMessage(`${draft.code} saved.`); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(""); }
  }
  async function entryAction(action: "reorder" | "move_extra", entry: Entry, direction?: "up" | "down") {
    setBusy(entry.id); setError("");
    try { const result = await request<{ folder?: Folder; sourceFolder?: Folder }>("/api/content", { method: "PATCH", body: JSON.stringify({ action, entryId: entry.id, direction }) }); setFolder(result.folder ?? result.sourceFolder ?? null); await loadFolders(); if (action === "move_extra") setMessage(`${entry.code} moved to the next month as a normal ${entry.contentType}.`); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(""); }
  }
  async function removeEntry(entry: Entry) {
    if (!window.confirm(`Delete ${entry.code}?`)) return; setBusy(entry.id);
    try { const result = await request<{ folder: Folder }>("/api/content", { method: "DELETE", body: JSON.stringify({ entryId: entry.id }) }); setFolder(result.folder); await loadFolders(); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(""); }
  }
  async function share(enabled: boolean, regenerate = false) {
    if (!folder) return; setBusy("share");
    try { const result = await request<{ folder: Folder }>("/api/content", { method: "PATCH", body: JSON.stringify({ action: "share", folderId: folder.id, enabled, regenerate }) }); setFolder(result.folder); await loadFolders(); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(""); }
  }
  function patchEntry(entryId: string, patch: Partial<Entry>) { setDrafts((current) => ({ ...current, [entryId]: { ...current[entryId], ...patch } })); }
  function addItem(entry: Entry) { const value = (itemDrafts[entry.id] ?? "").trim(); if (!value) return; const current = drafts[entry.id] ?? entry; patchEntry(entry.id, { items: [...current.items, value] }); setItemDrafts((values) => ({ ...values, [entry.id]: "" })); }
  function renderEntry(entry: Entry) { const draft = drafts[entry.id] ?? entry; return <article className={`content-plan-row ${entry.isExtra ? "is-extra" : ""}`} key={entry.id}><header><div><span>{entry.isExtra ? `Extra ${entry.extraSlot}` : `#${entry.sequence}`}</span><strong>{entry.code}</strong></div><div className="content-row-order"><button type="button" onClick={() => void entryAction("reorder", entry, "up")} disabled={busy === entry.id}>↑</button><button type="button" onClick={() => void entryAction("reorder", entry, "down")} disabled={busy === entry.id}>↓</button><button className="danger" type="button" onClick={() => void removeEntry(entry)} disabled={busy === entry.id}>×</button></div></header><div className="content-row-grid"><label><span>Date</span><input type="date" value={draft.date ?? ""} onChange={(event) => patchEntry(entry.id, { date: event.target.value || null })} /></label><label><span>Status</span><select value={draft.status} onChange={(event) => patchEntry(entry.id, { status: event.target.value as Entry["status"] })}><option value="draft">Draft</option><option value="shot">Shot</option><option value="production">Production</option><option value="posted">Posted</option></select></label><label className="wide"><span>Description</span><textarea rows={3} value={draft.description} onChange={(event) => patchEntry(entry.id, { description: event.target.value })} placeholder="Content idea and execution details" /></label><label className="wide"><span>Reference · link or text</span><input value={draft.reference} onChange={(event) => patchEntry(entry.id, { reference: event.target.value })} placeholder="https://… or a short reference" /></label><label className="wide"><span>Internal note · hidden from client</span><textarea rows={2} value={draft.note} onChange={(event) => patchEntry(entry.id, { note: event.target.value })} /></label></div><section className="content-row-items"><span>Items</span><div className="content-item-chips">{draft.items.map((item, index) => <button type="button" key={`${item}-${index}`} onClick={() => patchEntry(entry.id, { items: draft.items.filter((_, itemIndex) => itemIndex !== index) })}>{item}<b>×</b></button>)}</div><div><input maxLength={120} value={itemDrafts[entry.id] ?? ""} onChange={(event) => setItemDrafts((values) => ({ ...values, [entry.id]: event.target.value }))} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addItem(entry); } }} placeholder="Add a short item" /><button type="button" onClick={() => addItem(entry)}>Add</button></div></section><footer>{entry.isExtra && <button className="button" type="button" onClick={() => void entryAction("move_extra", entry)} disabled={busy === entry.id}>Move to next month</button>}<button className="button button-primary" type="button" onClick={() => void saveEntry(entry.id)} disabled={busy === entry.id}>{busy === entry.id ? "Saving…" : "Save row"}</button></footer></article>; }

  if (folder) return <div className="page-stack content-plan-page"><header className="content-folder-heading"><button type="button" onClick={() => { setFolder(null); setMessage(""); }}>← All content</button><div><span>{folder.clientShortcut} · {folder.year}</span><h1>{folder.clientName}</h1><p>{MONTHS[folder.month - 1]} {folder.year}</p></div>{canCreateFolder && <div className="content-share-actions"><span className={folder.sharingEnabled ? "active" : ""}>{folder.sharingEnabled ? "Shared" : "Private"}</span>{folder.sharingEnabled && <button type="button" onClick={() => void navigator.clipboard.writeText(`${window.location.origin}${folder.shareUrl}`)}>Copy link</button>}<button type="button" onClick={() => void share(!folder.sharingEnabled)}>{folder.sharingEnabled ? "Disable" : "Enable sharing"}</button>{folder.sharingEnabled && <button type="button" onClick={() => void share(true, true)}>New link</button>}</div>}</header>{error && <div className="form-error">{error}</div>}{message && <div className="form-success">{message}</div>}<nav className="content-plan-tabs">{TABS.map(([value, label]) => <button type="button" className={tab === value ? "active" : ""} key={value} onClick={() => setTab(value)}>{label}<span>{folder.entries.filter((entry) => entry.contentType === value && !entry.isExtra).length}</span></button>)}</nav><section className="content-plan-section"><header><div><span className="eyebrow">{TABS.find(([value]) => value === tab)?.[1]}</span><h2>Scheduled content</h2></div><button className="button button-primary" type="button" onClick={() => void addEntry(false)} disabled={Boolean(busy)}>＋ Add row</button></header>{entries.length ? <div className="content-plan-rows">{entries.map(renderEntry)}</div> : <div className="empty-state compact"><strong>No {tab}s yet</strong><p>Add the first row for this month.</p></div>}</section><section className="content-plan-section content-extras-section"><header><div><span className="eyebrow">Carry-forward ideas</span><h2>Extras</h2><p>Up to five complete Extra rows. Move any Extra into next month when it is approved.</p></div><button className="button" type="button" onClick={() => void addEntry(true)} disabled={Boolean(busy) || extras.length >= 5}>＋ Add Extra</button></header>{extras.length ? <div className="content-plan-rows">{extras.map(renderEntry)}</div> : <div className="empty-state compact"><strong>No Extras</strong><p>Optional overflow content appears here.</p></div>}</section></div>;

  return <div className="page-stack content-library-page"><header className="page-heading"><div><span className="eyebrow">Content workspace</span><h1>Content folders</h1><p>Organized by client, year and month. Open an existing plan or start a new one.</p></div>{canCreateFolder && <button className="button button-primary" type="button" onClick={() => setCreateOpen(true)}>＋ New monthly content</button>}</header>{error && <div className="form-error">{error}</div>}{message && <div className="form-success">{message}</div>}{folders.length ? <div className="content-folder-groups">{grouped.map(([key, items]) => { const [name, groupYear] = key.split("|"); return <section key={key}><header><div><strong>{name}</strong><span>{items[0]?.clientShortcut || "Shortcut needed"}</span></div><b>{groupYear}</b></header><div>{items.map((item) => <button type="button" key={item.id} onClick={() => void openFolder(item.id)}><span>{MONTHS[item.month - 1].slice(0, 3)}</span><div><strong>{MONTHS[item.month - 1]}</strong><small>{item.entryCount} rows · {item.sharingEnabled ? "Shared" : "Private"}</small></div><b>→</b></button>)}</div></section>; })}</div> : <div className="content-card empty-state"><strong>No content folders yet</strong><p>Create the first client month to begin planning.</p></div>}{createOpen && <div className="modal-backdrop"><form className="content-folder-modal" onSubmit={createFolder}><header><div><span className="eyebrow">New content folder</span><h2>Choose client and period</h2></div><button type="button" onClick={() => setCreateOpen(false)}>×</button></header><label>Client<select value={clientId} onChange={(event) => setClientId(event.target.value)}>{clients.map((client) => <option key={client.id} value={client.id}>{client.name}{client.contentShortcut ? ` · ${client.contentShortcut}` : " · shortcut required"}</option>)}</select></label><div><label>Month<select value={month} onChange={(event) => setMonth(Number(event.target.value))}>{MONTHS.map((label, index) => <option value={index + 1} key={label}>{label}</option>)}</select></label><label>Year<input type="number" min={2020} max={2100} value={year} onChange={(event) => setYear(Number(event.target.value))} /></label></div><p>If this client and month already exist, OZMO will open the existing folder instead of creating a duplicate.</p><footer><button className="button" type="button" onClick={() => setCreateOpen(false)}>Cancel</button><button className="button button-primary" disabled={busy === "create"}>{busy === "create" ? "Opening…" : "Create or open"}</button></footer></form></div>}</div>;
}
