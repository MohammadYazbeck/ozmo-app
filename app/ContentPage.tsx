"use client";
/* eslint-disable react-hooks/set-state-in-effect -- effects hydrate server-backed content folders and row drafts */

import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type Role =
  | "admin"
  | "editor"
  | "designer"
  | "account_manager"
  | "content_creator"
  | "content_manager"
  | "task_manager";
type Client = { id: string; name: string; contentShortcut?: string | null };
type Entry = {
  id: string;
  folderId: string;
  contentType: "reel" | "story" | "post";
  code: string;
  sequence: number;
  displayOrder: number;
  isExtra: boolean;
  extraSlot: number | null;
  date: string | null;
  description: string;
  title: string;
  clientNotes: string;
  caption: string;
  reference: string;
  driveLink: string;
  note: string;
  status: "draft" | "shot" | "production" | "posted" | "rejected";
  items: string[];
};
type FolderSummary = {
  id: string;
  clientId: string;
  clientName: string;
  clientShortcut: string | null;
  year: number;
  month: number;
  sharingEnabled: boolean;
  entryCount: number;
  updatedAt: string;
};
type Folder = FolderSummary & {
  shareToken: string;
  shareUrl: string;
  createdAt: string;
  entries: Entry[];
};
type EntryEditorState = {
  entryId: string;
  mode: "view" | "edit";
  isNew: boolean;
};
type EntrySaveState = "saved" | "unsaved" | "saving" | "error";

function ContentStatus({ status }: { status: Entry["status"] }) {
  return (
    <span className={`shared-status shared-status-${status}`}>
      {status[0].toUpperCase() + status.slice(1)}
    </span>
  );
}
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const TABS = [
  ["reel", "Reels"],
  ["story", "Stories"],
  ["post", "Posts"],
] as const;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const payload = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok) throw new Error(payload.error || "Something went wrong.");
  return payload;
}

function referenceUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function setContentFolderLocation(folderId: string | null) {
  const url = new URL(window.location.href);
  if (folderId) url.searchParams.set("contentFolder", folderId);
  else url.searchParams.delete("contentFolder");
  window.history.replaceState(window.history.state, "", url);
}

function ExternalLinkIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M14 5h5v5M19 5l-8 8" />
      <path d="M18 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </svg>
  );
}

function ContentToolbarIcon({
  name,
}: {
  name: "copy" | "pause" | "refresh" | "trash" | "link";
}) {
  const paths = {
    copy: <><rect x="8" y="8" width="11" height="11" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
    pause: <><path d="M9 8v8M15 8v8" /><circle cx="12" cy="12" r="9" /></>,
    refresh: <><path d="M20 6v5h-5" /><path d="M18.5 16a8 8 0 1 1 .8-9.2L20 11" /></>,
    trash: <><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5" /></>,
    link: <><path d="M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1" /><path d="M14 11a5 5 0 0 0-7.1-.1l-2 2A5 5 0 0 0 12 20l1.1-1.1" /></>,
  } as const;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

export default function ContentPage({
  userRole,
  clients,
}: {
  userRole: Role;
  clients: Client[];
}) {
  const canCreateFolder = [
    "admin",
    "account_manager",
    "task_manager",
    "content_manager",
  ].includes(userRole);
  const canManageSharing = [
    "admin",
    "account_manager",
    "task_manager",
  ].includes(userRole);
  const canDeleteFolder = userRole === "admin";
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
  const [entryEditor, setEntryEditor] = useState<EntryEditorState | null>(null);
  const [entrySaveStates, setEntrySaveStates] = useState<
    Record<string, EntrySaveState>
  >({});
  const dirtyEntryIds = useRef(new Set<string>());
  const restoredFolder = useRef(false);

  const loadFolders = useCallback(async () => {
    try {
      const result = await request<{ folders: FolderSummary[] }>(
        "/api/content",
      );
      setFolders(result.folders);
    } catch (reason) {
      setError((reason as Error).message);
    }
  }, []);
  const openFolder = useCallback(async (folderId: string) => {
    setBusy("folder");
    setError("");
    setMessage("");
    try {
      const result = await request<{ folder: Folder }>(
        `/api/content?folderId=${encodeURIComponent(folderId)}`,
      );
      dirtyEntryIds.current.clear();
      setFolder(result.folder);
      setDrafts(
        Object.fromEntries(
          result.folder.entries.map((entry) => [entry.id, entry]),
        ),
      );
      setContentFolderLocation(result.folder.id);
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy("");
    }
  }, []);
  useEffect(() => {
    void loadFolders();
  }, [loadFolders]);
  useEffect(() => {
    if (restoredFolder.current) return;
    restoredFolder.current = true;
    const folderId = new URL(window.location.href).searchParams.get("contentFolder");
    if (folderId && /^\d+$/.test(folderId)) void openFolder(folderId);
  }, [openFolder]);
  useEffect(() => {
    if (folder) {
      setDrafts((current) =>
        Object.fromEntries(
          folder.entries.map((entry) => [
            entry.id,
            dirtyEntryIds.current.has(entry.id)
              ? (current[entry.id] ?? entry)
              : entry,
          ]),
        ),
      );
    }
  }, [folder]);

  const grouped = useMemo(() => {
    const result = new Map<string, FolderSummary[]>();
    folders.forEach((item) => {
      const key = `${item.clientName}|${item.year}`;
      result.set(key, [...(result.get(key) ?? []), item]);
    });
    return [...result.entries()];
  }, [folders]);
  const entries =
    folder?.entries.filter(
      (entry) => entry.contentType === tab && !entry.isExtra,
    ) ?? [];
  const extras =
    folder?.entries.filter(
      (entry) => entry.contentType === tab && entry.isExtra,
    ) ?? [];
  const editorEntry = entryEditor
    ? (folder?.entries.find((entry) => entry.id === entryEditor.entryId) ??
      null)
    : null;
  const editorDraft = editorEntry
    ? (drafts[editorEntry.id] ?? editorEntry)
    : null;

  async function createFolder(event: FormEvent) {
    event.preventDefault();
    setBusy("create");
    setError("");
    setMessage("");
    try {
      const result = await request<{ folder: Folder; existing: boolean }>(
        "/api/content",
        {
          method: "POST",
          body: JSON.stringify({
            action: "create_folder",
            clientId,
            year,
            month,
          }),
        },
      );
      dirtyEntryIds.current.clear();
      setFolder(result.folder);
      setContentFolderLocation(result.folder.id);
      setCreateOpen(false);
      setMessage(
        result.existing
          ? "This content folder already existed, so it was opened."
          : "Monthly content folder created.",
      );
      await loadFolders();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function addEntry(isExtra: boolean) {
    if (!folder) return;
    setBusy(`add-${isExtra}`);
    setError("");
    try {
      const previousIds = new Set(folder.entries.map((entry) => entry.id));
      const result = await request<{ folder: Folder }>("/api/content", {
        method: "POST",
        body: JSON.stringify({
          action: "create_entry",
          folderId: folder.id,
          contentType: tab,
          isExtra,
        }),
      });
      setFolder(result.folder);
      const created = result.folder.entries.find(
        (entry) => !previousIds.has(entry.id),
      );
      if (created) {
        setEntrySaveStates((current) => ({
          ...current,
          [created.id]: "unsaved",
        }));
        setEntryEditor({ entryId: created.id, mode: "edit", isNew: true });
      }
      await loadFolders();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function saveEntry(entryId: string): Promise<boolean> {
    const draft = drafts[entryId];
    if (!draft) return false;
    setBusy(entryId);
    setEntrySaveStates((current) => ({
      ...current,
      [entryId]: "saving",
    }));
    setError("");
    try {
      const result = await request<{ folder: Folder }>("/api/content", {
        method: "PATCH",
        body: JSON.stringify({
          action: "update_entry",
          entryId,
          date: draft.date,
          description: draft.description,
          title: draft.title,
          clientNotes: draft.clientNotes,
          caption: draft.caption,
          reference: draft.reference,
          driveLink: draft.driveLink,
          note: draft.note,
          status: draft.status,
          items: draft.items,
        }),
      });
      dirtyEntryIds.current.delete(entryId);
      setEntrySaveStates((current) => ({
        ...current,
        [entryId]: "saved",
      }));
      setFolder(result.folder);
      setMessage(`${draft.code} saved.`);
      return true;
    } catch (reason) {
      setEntrySaveStates((current) => ({
        ...current,
        [entryId]: "error",
      }));
      setError((reason as Error).message);
      return false;
    } finally {
      setBusy("");
    }
  }
  async function entryAction(
    action: "reorder" | "move_extra",
    entry: Entry,
    direction?: "up" | "down",
  ) {
    setBusy(entry.id);
    setError("");
    try {
      const result = await request<{ folder?: Folder; sourceFolder?: Folder }>(
        "/api/content",
        {
          method: "PATCH",
          body: JSON.stringify({ action, entryId: entry.id, direction }),
        },
      );
      setFolder(result.folder ?? result.sourceFolder ?? null);
      await loadFolders();
      if (action === "move_extra")
        setMessage(
          `${entry.code} moved to the next month as a normal ${entry.contentType}.`,
        );
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function removeEntry(entry: Entry) {
    if (!window.confirm(`Delete ${entry.code}?`)) return;
    setBusy(entry.id);
    try {
      const result = await request<{ folder: Folder }>("/api/content", {
        method: "DELETE",
        body: JSON.stringify({ entryId: entry.id }),
      });
      dirtyEntryIds.current.delete(entry.id);
      setFolder(result.folder);
      await loadFolders();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function removeFolder() {
    if (!folder || !canDeleteFolder) return;
    if (
      !window.confirm(
        `Delete the ${MONTHS[folder.month - 1]} ${folder.year} content folder for ${folder.clientName}? All rows and its client share link will be permanently removed.`,
      )
    )
      return;
    setBusy("delete-folder");
    setError("");
    try {
      await request<{ ok: boolean; deletedFolderId: string }>("/api/content", {
        method: "DELETE",
        body: JSON.stringify({ folderId: folder.id }),
      });
      dirtyEntryIds.current.clear();
      setFolder(null);
      setContentFolderLocation(null);
      setDrafts({});
      setEntryEditor(null);
      setMessage("Content folder deleted.");
      await loadFolders();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function share(enabled: boolean, regenerate = false) {
    if (!folder) return;
    setBusy("share");
    try {
      const result = await request<{ folder: Folder }>("/api/content", {
        method: "PATCH",
        body: JSON.stringify({
          action: "share",
          folderId: folder.id,
          enabled,
          regenerate,
        }),
      });
      setFolder(result.folder);
      await loadFolders();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy("");
    }
  }
  function patchEntry(entryId: string, patch: Partial<Entry>) {
    dirtyEntryIds.current.add(entryId);
    setEntrySaveStates((current) => ({
      ...current,
      [entryId]: "unsaved",
    }));
    setDrafts((current) => ({
      ...current,
      [entryId]: { ...current[entryId], ...patch },
    }));
  }
  function addItem(entry: Entry) {
    const value = (itemDrafts[entry.id] ?? "").trim();
    if (!value) return;
    const current = drafts[entry.id] ?? entry;
    patchEntry(entry.id, { items: [...current.items, value] });
    setItemDrafts((values) => ({ ...values, [entry.id]: "" }));
  }
  function openEntryEditor(entry: Entry, mode: "view" | "edit" = "view") {
    setDrafts((current) => ({
      ...current,
      [entry.id]: current[entry.id] ?? entry,
    }));
    setItemDrafts((current) => ({ ...current, [entry.id]: "" }));
    setEntryEditor({ entryId: entry.id, mode, isNew: false });
  }
  async function cancelEntryEditor() {
    if (!entryEditor || !editorEntry) return;
    if (!entryEditor.isNew) {
      dirtyEntryIds.current.delete(editorEntry.id);
      setEntrySaveStates((current) => ({
        ...current,
        [editorEntry.id]: "saved",
      }));
      setDrafts((current) => ({
        ...current,
        [editorEntry.id]: editorEntry,
      }));
      setItemDrafts((current) => ({ ...current, [editorEntry.id]: "" }));
      setEntryEditor(null);
      return;
    }
    setBusy(editorEntry.id);
    setError("");
    try {
      const result = await request<{ folder: Folder }>("/api/content", {
        method: "DELETE",
        body: JSON.stringify({ entryId: editorEntry.id }),
      });
      dirtyEntryIds.current.delete(editorEntry.id);
      setEntrySaveStates((current) => {
        const next = { ...current };
        delete next[editorEntry.id];
        return next;
      });
      setFolder(result.folder);
      setEntryEditor(null);
      await loadFolders();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function saveEntryEditor() {
    if (!entryEditor) return;
    if (await saveEntry(entryEditor.entryId)) {
      setEntryEditor((current) =>
        current ? { ...current, mode: "view", isNew: false } : current,
      );
    }
  }
  function getEntrySaveState(entryId: string): EntrySaveState {
    if (busy === entryId) return "saving";
    return entrySaveStates[entryId] ?? "saved";
  }
  function renderSaveState(state: EntrySaveState) {
    if (state === "saved") return null;
    return (
      <span className={`content-save-state is-${state}`} aria-live="polite">
        <i aria-hidden="true" />
        {state === "unsaved"
            ? "Unsaved changes"
            : state === "saving"
              ? "Saving…"
              : "Save failed"}
      </span>
    );
  }
  function renderSheet(rows: Entry[], isExtras = false) {
    return (
      <div className={`content-sheet-frame ${isExtras ? "is-extras" : ""}`}>
        <div className="content-sheet-scroll">
          <table className="content-sheet">
            <thead>
              <tr>
                <th className="content-sheet-identity">Content</th>
                <th className="content-sheet-date">Date</th>
                <th className="content-sheet-description">Description</th>
                <th className="content-sheet-caption">Caption</th>
                <th className="content-sheet-reference">Reference</th>
                <th className="content-sheet-drive">Drive link</th>
                <th className="content-sheet-items">Items</th>
                <th className="content-sheet-note">Internal note</th>
                <th className="content-sheet-actions">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((entry) => {
                const draft = drafts[entry.id] ?? entry;
                const isSaving = busy === entry.id;
                const saveState = getEntrySaveState(entry.id);
                const entryReferenceUrl = referenceUrl(draft.reference);
                const entryDriveUrl = referenceUrl(draft.driveLink);
                return (
                  <tr
                    key={entry.id}
                    className="content-sheet-row"
                    onClick={(event) => {
                      if (
                        (event.target as HTMLElement).closest(
                          "button,input,textarea,select",
                        )
                      )
                        return;
                      openEntryEditor(entry);
                    }}
                  >
                    <td className="content-sheet-identity" data-label="Content">
                      <div className="content-sheet-code">
                        <span className="content-sheet-sequence">
                          {entry.isExtra
                            ? `Extra ${entry.extraSlot}`
                            : `#${entry.sequence}`}
                        </span>
                        <strong dir="auto">
                          {draft.title || entry.code}
                          {draft.title && <small dir="ltr">{entry.code}</small>}
                        </strong>
                        <ContentStatus status={draft.status} />
                        <button
                          type="button"
                          className="content-code-date"
                          aria-label={`Edit date for ${entry.code}: ${draft.date || "No date selected"}`}
                          onClick={() => openEntryEditor(entry, "edit")}
                        >
                          {draft.date || "No date selected"}
                        </button>
                        {renderSaveState(saveState)}
                      </div>
                      <div className="content-sheet-order">
                        <button
                          type="button"
                          aria-label={`Move ${entry.code} up`}
                          title="Move up"
                          onClick={(event) => {
                            event.stopPropagation();
                            void entryAction("reorder", entry, "up");
                          }}
                          disabled={isSaving}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          aria-label={`Move ${entry.code} down`}
                          title="Move down"
                          onClick={(event) => {
                            event.stopPropagation();
                            void entryAction("reorder", entry, "down");
                          }}
                          disabled={isSaving}
                        >
                          ↓
                        </button>
                      </div>
                    </td>
                    <td className="content-sheet-mobile-date" data-label="Date">
                      <input
                        className="content-sheet-input"
                        aria-label={`Date for ${entry.code}`}
                        type="date"
                        value={draft.date ?? ""}
                        readOnly
                        onClick={() => openEntryEditor(entry, "edit")}
                      />
                    </td>
                    <td className="content-sheet-mobile-detail" data-label="Description">
                      <textarea
                        className="content-sheet-textarea"
                        aria-label={`Description for ${entry.code}`}
                        rows={2}
                        value={draft.description}
                        readOnly
                        onClick={() => openEntryEditor(entry, "edit")}
                        placeholder="Content idea and execution details"
                      />
                    </td>
                    <td className="content-sheet-mobile-detail" data-label="Caption">
                      <textarea
                        className="content-sheet-textarea"
                        aria-label={`Caption for ${entry.code}`}
                        rows={2}
                        value={draft.caption}
                        readOnly
                        onClick={() => openEntryEditor(entry, "edit")}
                        placeholder="Optional client caption"
                      />
                    </td>
                    <td className="content-sheet-mobile-detail" data-label="Reference">
                      <div className="content-reference-field">
                        <input
                          className="content-sheet-input"
                          aria-label={`Reference for ${entry.code}`}
                          value={draft.reference}
                          readOnly
                          onClick={() => openEntryEditor(entry, "edit")}
                          placeholder="Link or short reference"
                        />
                        {entryReferenceUrl && (
                          <a
                            href={entryReferenceUrl}
                            target="_blank"
                            rel="noreferrer"
                            title={`Open reference for ${entry.code}`}
                            aria-label={`Open reference for ${entry.code} in a new tab`}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <ExternalLinkIcon />
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="content-sheet-mobile-detail" data-label="Drive link">
                      <div className="content-reference-field">
                        <input
                          className="content-sheet-input"
                          aria-label={`Drive link for ${entry.code}`}
                          value={draft.driveLink}
                          readOnly
                          onClick={() => openEntryEditor(entry, "edit")}
                          placeholder="Optional Drive link"
                        />
                        {entryDriveUrl && (
                          <a
                            href={entryDriveUrl}
                            target="_blank"
                            rel="noreferrer"
                            title={`Open Drive link for ${entry.code}`}
                            aria-label={`Open Drive link for ${entry.code} in a new tab`}
                            onClick={(event) => event.stopPropagation()}
                          >
                            <ExternalLinkIcon />
                          </a>
                        )}
                      </div>
                    </td>
                    <td className="content-sheet-mobile-detail" data-label="Items">
                      <div className="content-sheet-item-list">
                        {draft.items.map((item, index) => (
                          <button
                            type="button"
                            title="Open content editor"
                            key={`${item}-${index}`}
                            onClick={() => openEntryEditor(entry, "edit")}
                          >
                            {item}
                            <b>×</b>
                          </button>
                        ))}
                      </div>
                      <div className="content-sheet-item-add">
                        <input
                          maxLength={120}
                          aria-label={`New item for ${entry.code}`}
                          value=""
                          readOnly
                          onClick={() => openEntryEditor(entry, "edit")}
                          placeholder="Add item"
                        />
                        <button
                          type="button"
                          onClick={() => openEntryEditor(entry, "edit")}
                        >
                          +
                        </button>
                      </div>
                    </td>
                    <td className="content-sheet-mobile-detail" data-label="Internal note">
                      <textarea
                        className="content-sheet-textarea"
                        aria-label={`Internal note for ${entry.code}`}
                        rows={2}
                        value={draft.note}
                        readOnly
                        onClick={() => openEntryEditor(entry, "edit")}
                        placeholder="Hidden from client"
                      />
                    </td>
                    <td className="content-sheet-mobile-actions" data-label="Actions">
                      <div className="content-sheet-row-actions">
                        <button
                          className="content-sheet-save"
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            openEntryEditor(entry);
                          }}
                          disabled={isSaving}
                        >
                          {isSaving ? "Opening…" : "Open"}
                        </button>
                        <button
                          className="content-sheet-edit"
                          type="button"
                          aria-label={`Edit ${entry.code}`}
                          onClick={() => openEntryEditor(entry, "edit")}
                          disabled={isSaving}
                        >
                          Edit
                        </button>
                        {entry.isExtra && (
                          <button
                            className="content-sheet-move"
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              void entryAction("move_extra", entry);
                            }}
                            disabled={isSaving}
                          >
                            Move to next month
                          </button>
                        )}
                        <button
                          className="content-sheet-delete"
                          type="button"
                          aria-label={`Delete ${entry.code}`}
                          title="Delete row"
                          onClick={(event) => {
                            event.stopPropagation();
                            void removeEntry(entry);
                          }}
                          disabled={isSaving}
                        >
                          <span className="content-delete-symbol" aria-hidden="true">×</span>
                          <span className="content-delete-label">Delete</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <footer className="content-sheet-footer">
          <span>
            <strong>{rows.length}</strong> {rows.length === 1 ? "row" : "rows"}
          </span>
          <span>
            Open any row to view or edit · changes are tracked per row
          </span>
        </footer>
      </div>
    );
  }

  function renderEntryEditor() {
    if (!entryEditor || !editorEntry || !editorDraft) return null;
    const editing = entryEditor.mode === "edit";
    const editorSaveState = getEntrySaveState(editorEntry.id);
    const editorReferenceUrl = referenceUrl(editorDraft.reference);
    const editorDriveUrl = referenceUrl(editorDraft.driveLink);
    return (
      <div className="content-editor-backdrop" role="presentation">
        <section
          className="content-editor-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="content-editor-title"
        >
          <header>
            <div>
              <span>
                {entryEditor.isNew ? "New content" : "Content details"}
              </span>
              <h2 id="content-editor-title">{editorEntry.code}</h2>
              {renderSaveState(editorSaveState)}
            </div>
            <button
              type="button"
              aria-label={editing ? "Cancel editing" : "Close content details"}
              onClick={() =>
                editing ? void cancelEntryEditor() : setEntryEditor(null)
              }
            >
              ×
            </button>
          </header>

          {editing ? (
            <form
              className="content-editor-form"
              onSubmit={(event) => {
                event.preventDefault();
                void saveEntryEditor();
              }}
            >
              <div className="content-editor-grid">
                <label className="wide">
                  <span>Title</span>
                  <input
                    type="text"
                    dir="auto"
                    maxLength={160}
                    autoFocus
                    value={editorDraft.title ?? ""}
                    onChange={(event) => patchEntry(editorEntry.id, { title: event.target.value })}
                  />
                </label>
                <label>
                  <span>Date</span>
                  <input
                    type="date"
                    value={editorDraft.date ?? ""}
                    onChange={(event) =>
                      patchEntry(editorEntry.id, {
                        date: event.target.value || null,
                      })
                    }
                  />
                </label>
                <label>
                  <span>Status</span>
                  <select
                    value={editorDraft.status}
                    onChange={(event) =>
                      patchEntry(editorEntry.id, {
                        status: event.target.value as Entry["status"],
                      })
                    }
                  >
                    <option value="draft">Draft</option>
                    <option value="shot">Shot</option>
                    <option value="production">Production</option>
                    <option value="posted">Posted</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </label>
                <label className="wide">
                  <span>Description</span>
                  <textarea
                    rows={5}
                    value={editorDraft.description}
                    onChange={(event) =>
                      patchEntry(editorEntry.id, {
                        description: event.target.value,
                      })
                    }
                    placeholder="Content idea and execution details"
                  />
                </label>
                <label className="wide">
                  <span>Caption · optional</span>
                  <textarea
                    rows={4}
                    value={editorDraft.caption}
                    onChange={(event) =>
                      patchEntry(editorEntry.id, {
                        caption: event.target.value,
                      })
                    }
                    placeholder="Caption shown to the client"
                  />
                </label>
                <label className="wide">
                  <span>Client Notes</span>
                  <textarea
                    dir="auto"
                    rows={3}
                    maxLength={4000}
                    value={editorDraft.clientNotes ?? ""}
                    onChange={(event) => patchEntry(editorEntry.id, { clientNotes: event.target.value })}
                  />
                </label>
                <label className="wide">
                  <span>Reference · link or text</span>
                  <div className="content-reference-field is-editor">
                    <input
                      value={editorDraft.reference}
                      onChange={(event) =>
                        patchEntry(editorEntry.id, {
                          reference: event.target.value,
                        })
                      }
                      placeholder="https://… or a short reference"
                    />
                    {editorReferenceUrl && (
                      <a
                        href={editorReferenceUrl}
                        target="_blank"
                        rel="noreferrer"
                        title="Open reference"
                        aria-label="Open reference in a new tab"
                      >
                        <ExternalLinkIcon />
                      </a>
                    )}
                  </div>
                </label>
                <label className="wide">
                  <span>Google Drive link · optional</span>
                  <div className="content-reference-field is-editor">
                    <input
                      type="url"
                      value={editorDraft.driveLink}
                      onChange={(event) =>
                        patchEntry(editorEntry.id, {
                          driveLink: event.target.value,
                        })
                      }
                      placeholder="https://drive.google.com/…"
                    />
                    {editorDriveUrl && (
                      <a
                        href={editorDriveUrl}
                        target="_blank"
                        rel="noreferrer"
                        title="Open Drive link"
                        aria-label="Open Drive link in a new tab"
                      >
                        <ExternalLinkIcon />
                      </a>
                    )}
                  </div>
                </label>
                <label className="wide">
                  <span>Internal note · hidden from client</span>
                  <textarea
                    rows={3}
                    value={editorDraft.note}
                    onChange={(event) =>
                      patchEntry(editorEntry.id, { note: event.target.value })
                    }
                    placeholder="Only the OZMO team can see this note"
                  />
                </label>
              </div>

              <section className="content-editor-items">
                <header>
                  <strong>Items</strong>
                  <small>Add each short item separately</small>
                </header>
                {editorDraft.items.length > 0 && (
                  <div>
                    {editorDraft.items.map((item, index) => (
                      <button
                        type="button"
                        key={`${item}-${index}`}
                        onClick={() =>
                          patchEntry(editorEntry.id, {
                            items: editorDraft.items.filter(
                              (_, itemIndex) => itemIndex !== index,
                            ),
                          })
                        }
                      >
                        {item}
                        <b>×</b>
                      </button>
                    ))}
                  </div>
                )}
                <div className="content-editor-item-add">
                  <input
                    maxLength={120}
                    value={itemDrafts[editorEntry.id] ?? ""}
                    onChange={(event) =>
                      setItemDrafts((current) => ({
                        ...current,
                        [editorEntry.id]: event.target.value,
                      }))
                    }
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        addItem(editorEntry);
                      }
                    }}
                    placeholder="Add a short item"
                  />
                  <button type="button" onClick={() => addItem(editorEntry)}>
                    Add item
                  </button>
                </div>
              </section>

              <footer>
                <button
                  className="button"
                  type="button"
                  onClick={() => void cancelEntryEditor()}
                  disabled={busy === editorEntry.id}
                >
                  Cancel
                </button>
                <button
                  className="button button-primary"
                  type="submit"
                  disabled={
                    busy === editorEntry.id || editorSaveState === "saved"
                  }
                >
                  {editorSaveState === "saving"
                    ? "Saving…"
                    : editorSaveState === "error"
                      ? "Try saving again"
                      : "Save content"}
                </button>
              </footer>
            </form>
          ) : (
            <div className="content-editor-view">
              <div className="content-editor-view-meta">
                <ContentStatus status={editorEntry.status} />
                <time>{editorEntry.date || "No date selected"}</time>
              </div>
              {editorEntry.title && (
                <section>
                  <small>Title</small>
                  <p dir="auto">{editorEntry.title}</p>
                </section>
              )}
              <section>
                <small>Description</small>
                <p>{editorEntry.description || "No description yet."}</p>
              </section>
              {editorEntry.caption && (
                <section>
                  <small>Caption</small>
                  <p>{editorEntry.caption}</p>
                </section>
              )}
              {editorEntry.clientNotes && (
                <section>
                  <small>Client Notes</small>
                  <p dir="auto">{editorEntry.clientNotes}</p>
                </section>
              )}
              {editorEntry.reference && (
                <section>
                  <small>Reference</small>
                  {referenceUrl(editorEntry.reference) ? (
                    <a
                      className="content-editor-reference-link"
                      href={referenceUrl(editorEntry.reference) ?? undefined}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <span>{editorEntry.reference}</span>
                      <ExternalLinkIcon />
                    </a>
                  ) : (
                    <p>{editorEntry.reference}</p>
                  )}
                </section>
              )}
              {editorEntry.driveLink && (
                <section>
                  <small>Google Drive</small>
                  <a
                    className="content-editor-reference-link"
                    href={editorEntry.driveLink}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span>{editorEntry.driveLink}</span>
                    <ExternalLinkIcon />
                  </a>
                </section>
              )}
              {editorEntry.items.length > 0 && (
                <section>
                  <small>Items</small>
                  <div className="content-editor-view-items">
                    {editorEntry.items.map((item, index) => (
                      <span key={`${item}-${index}`}>{item}</span>
                    ))}
                  </div>
                </section>
              )}
              {editorEntry.note && (
                <section className="internal-note">
                  <small>Internal note · hidden from client</small>
                  <p>{editorEntry.note}</p>
                </section>
              )}
              <footer>
                <button
                  className="button"
                  type="button"
                  onClick={() => setEntryEditor(null)}
                >
                  Close
                </button>
                <button
                  className="button button-primary"
                  type="button"
                  onClick={() =>
                    setEntryEditor((current) =>
                      current ? { ...current, mode: "edit" } : current,
                    )
                  }
                >
                  Edit content
                </button>
              </footer>
            </div>
          )}
        </section>
      </div>
    );
  }

  if (folder)
    return (
      <div className="page-stack content-plan-page">
        <div className="content-folder-navigation">
          <button
            className="content-folder-back"
            type="button"
            onClick={() => {
              setFolder(null);
              setContentFolderLocation(null);
              setMessage("");
            }}
          >
            <span aria-hidden="true">←</span>
            All content
          </button>
        </div>
        <header className="content-folder-heading">
          <div>
            <span>
              {folder.clientShortcut} · {folder.year}
            </span>
            <h1
              className={
                folder.clientName.length > 14
                  ? "is-long"
                  : folder.clientName.length > 9
                    ? "is-medium"
                    : undefined
              }
            >
              {folder.clientName}
            </h1>
            <p>
              {MONTHS[folder.month - 1]} {folder.year}
            </p>
          </div>
          {canManageSharing && (
            <div className="content-folder-toolbar">
              <div className={`content-folder-visibility ${folder.sharingEnabled ? "active" : ""}`}>
                <i />
                <span>
                  <b>{folder.sharingEnabled ? "Shared" : "Private"}</b>
                  <small>{folder.sharingEnabled ? "Client link is active" : "Only your team can view"}</small>
                </span>
              </div>
              <div className="content-folder-link-actions">
                {folder.sharingEnabled ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(`${window.location.origin}${folder.shareUrl}`)
                          .then(() => setMessage("Share link copied."));
                      }}
                    >
                      <ContentToolbarIcon name="copy" />
                      <span>Copy link</span>
                    </button>
                    <button type="button" onClick={() => void share(false)}>
                      <ContentToolbarIcon name="pause" />
                      <span>Disable</span>
                    </button>
                    <button type="button" onClick={() => void share(true, true)}>
                      <ContentToolbarIcon name="refresh" />
                      <span>New link</span>
                    </button>
                  </>
                ) : (
                  <button className="is-enable" type="button" onClick={() => void share(true)}>
                    <ContentToolbarIcon name="link" />
                    <span>Enable client link</span>
                  </button>
                )}
              </div>
              {canDeleteFolder && (
                <button
                  className="content-folder-delete-action"
                  type="button"
                  onClick={() => void removeFolder()}
                  disabled={busy === "delete-folder"}
                >
                  <ContentToolbarIcon name="trash" />
                  <span>{busy === "delete-folder" ? "Deleting…" : "Delete"}</span>
                </button>
              )}
            </div>
          )}
        </header>
        {error && <div className="form-error">{error}</div>}
        {message && <div className="form-success">{message}</div>}
        <nav className="content-plan-tabs">
          {TABS.map(([value, label]) => (
            <button
              type="button"
              className={tab === value ? "active" : ""}
              key={value}
              onClick={() => setTab(value)}
            >
              {label}
              <span>
                {
                  folder.entries.filter(
                    (entry) => entry.contentType === value && !entry.isExtra,
                  ).length
                }
              </span>
            </button>
          ))}
        </nav>
        <section className="content-plan-section">
          <header>
            <div>
              <span className="eyebrow">
                {TABS.find(([value]) => value === tab)?.[1]}
              </span>
              <h2>Scheduled content</h2>
            </div>
            <button
              className="button button-primary"
              type="button"
              onClick={() => void addEntry(false)}
              disabled={Boolean(busy)}
            >
              ＋ Add row
            </button>
          </header>
          {entries.length ? (
            renderSheet(entries)
          ) : (
            <div className="empty-state compact">
              <strong>No {tab}s yet</strong>
              <p>Add the first row for this month.</p>
            </div>
          )}
        </section>
        <section className="content-plan-section content-extras-section">
          <header>
            <div>
              <span className="eyebrow">Carry-forward ideas</span>
              <h2>Extras</h2>
              <p>
                Up to five complete Extra rows. Move any Extra into next month
                when it is approved.
              </p>
            </div>
            <button
              className="button"
              type="button"
              onClick={() => void addEntry(true)}
              disabled={Boolean(busy) || extras.length >= 5}
            >
              ＋ Add Extra
            </button>
          </header>
          {extras.length ? (
            renderSheet(extras, true)
          ) : (
            <div className="empty-state compact">
              <strong>No Extras</strong>
              <p>Optional overflow content appears here.</p>
            </div>
          )}
        </section>
        {renderEntryEditor()}
      </div>
    );

  return (
    <div className="page-stack content-library-page">
      <header className="page-heading">
        <div>
          <span className="eyebrow">Content workspace</span>
          <h1>Content folders</h1>
          <p>
            Organized by client, year and month. Open an existing plan or start
            a new one.
          </p>
        </div>
        {canCreateFolder && (
          <button
            className="button button-primary"
            type="button"
            onClick={() => setCreateOpen(true)}
          >
            ＋ New monthly content
          </button>
        )}
      </header>
      {error && <div className="form-error">{error}</div>}
      {message && <div className="form-success">{message}</div>}
      {folders.length ? (
        <div className="content-folder-groups">
          {grouped.map(([key, items]) => {
            const [name, groupYear] = key.split("|");
            return (
              <section key={key}>
                <header>
                  <div>
                    <strong>{name}</strong>
                    <span>{items[0]?.clientShortcut || "Shortcut needed"}</span>
                  </div>
                  <b>{groupYear}</b>
                </header>
                <div>
                  {items.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      onClick={() => void openFolder(item.id)}
                    >
                      <span>{MONTHS[item.month - 1].slice(0, 3)}</span>
                      <div>
                        <strong>{MONTHS[item.month - 1]}</strong>
                        <small>
                          {item.entryCount} rows ·{" "}
                          {item.sharingEnabled ? "Shared" : "Private"}
                        </small>
                      </div>
                      <b>→</b>
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="content-card empty-state">
          <strong>No content folders yet</strong>
          <p>Create the first client month to begin planning.</p>
        </div>
      )}
      {createOpen && (
        <div className="modal-backdrop">
          <form className="content-folder-modal" onSubmit={createFolder}>
            <header>
              <div>
                <span className="eyebrow">New content folder</span>
                <h2>Choose client and period</h2>
              </div>
              <button type="button" onClick={() => setCreateOpen(false)}>
                ×
              </button>
            </header>
            <label>
              Client
              <select
                value={clientId}
                onChange={(event) => setClientId(event.target.value)}
              >
                {clients.map((client) => (
                  <option key={client.id} value={client.id}>
                    {client.name}
                    {client.contentShortcut
                      ? ` · ${client.contentShortcut}`
                      : " · shortcut required"}
                  </option>
                ))}
              </select>
            </label>
            <div>
              <label>
                Month
                <select
                  value={month}
                  onChange={(event) => setMonth(Number(event.target.value))}
                >
                  {MONTHS.map((label, index) => (
                    <option value={index + 1} key={label}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Year
                <input
                  type="number"
                  min={2020}
                  max={2100}
                  value={year}
                  onChange={(event) => setYear(Number(event.target.value))}
                />
              </label>
            </div>
            <p>
              If this client and month already exist, OZMO will open the
              existing folder instead of creating a duplicate.
            </p>
            <footer>
              <button
                className="button"
                type="button"
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </button>
              <button
                className="button button-primary"
                disabled={busy === "create"}
              >
                {busy === "create" ? "Opening…" : "Create or open"}
              </button>
            </footer>
          </form>
        </div>
      )}
    </div>
  );
}
