"use client";

import Image from "next/image";
import {
  Fragment,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type ContentType = "reel" | "story" | "post";
type Status = "draft" | "shot" | "production" | "posted" | "rejected";
type Entry = {
  id: string;
  contentType: ContentType;
  code: string;
  displayOrder: number;
  isExtra: boolean;
  extraSlot: number | null;
  date: string | null;
  title: string;
  description: string;
  caption: string;
  reference: string;
  driveLink: string;
  status: Status;
  items: string[];
};
type Folder = {
  clientName: string;
  logoUrl?: string | null;
  year: number;
  month: number;
  entries: Entry[];
};
type Tab = ContentType;
type View = "grid" | "list";
type Detail = "description" | "caption" | "items" | "reference";

const MONTH_AR = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];

function Icon({
  name,
  size = 18,
}: {
  name:
    "calendar" | "grid" | "list" | "description" | "caption" | "refresh" | "external" | "empty";
  size?: number;
}) {
  const paths: Record<typeof name, ReactNode> = {
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M16 3v4M8 3v4M3 10h18" />
      </>
    ),
    grid: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>
    ),
    list: (
      <>
        <path d="M9 6h12M9 12h12M9 18h12" />
        <path d="M4 6h.01M4 12h.01M4 18h.01" />
      </>
    ),
    description: <path d="M5 3h10l4 4v14H5zM14 3v5h5M9 12h6M9 16h4" />,
    caption: <path d="M4 4h16v13H9l-5 4zM8 9h8M8 13h5" />,
    refresh: (
      <>
        <path d="M20 6v5h-5" />
        <path d="M18.5 16a8 8 0 1 1 .8-9.2L20 11" />
      </>
    ),
    external: (
      <>
        <path d="M14 5h5v5M19 5l-8 8" />
        <path d="M18 13v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
      </>
    ),
    empty: (
      <>
        <path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z" />
        <path d="m4.5 7.5 7.5 4 7.5-4M12 12v9" />
      </>
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

function safeUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function InlineMarkdown({ text }: { text: string }) {
  const pattern =
    /(\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s]+)/g;
  return (
    <>
      {text.split(pattern).map((part, index) => {
        if (part.startsWith("**") && part.endsWith("**"))
          return <strong key={index}>{part.slice(2, -2)}</strong>;
        const markdownLink = part.match(
          /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/,
        );
        if (markdownLink)
          return (
            <a
              key={index}
              href={markdownLink[2]}
              target="_blank"
              rel="noreferrer"
            >
              {markdownLink[1]}
            </a>
          );
        const url = safeUrl(part);
        if (url)
          return (
            <a key={index} href={url} target="_blank" rel="noreferrer">
              {part}
            </a>
          );
        return <Fragment key={index}>{part}</Fragment>;
      })}
    </>
  );
}

function MarkdownContent({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const nodes: ReactNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index].trim();
    if (!line) {
      index += 1;
      continue;
    }
    const heading = line.match(/^#{1,3}\s+(.+)$/);
    if (heading) {
      nodes.push(
        <h3 key={`h-${index}`}>
          <InlineMarkdown text={heading[1]} />
        </h3>,
      );
      index += 1;
      continue;
    }
    const unordered = /^[-*]\s+/.test(line);
    const ordered = /^\d+[.)]\s+/.test(line);
    if (unordered || ordered) {
      const items: string[] = [];
      while (index < lines.length) {
        const current = lines[index].trim();
        const match = unordered
          ? current.match(/^[-*]\s+(.+)$/)
          : current.match(/^\d+[.)]\s+(.+)$/);
        if (!match) break;
        items.push(match[1]);
        index += 1;
      }
      const List = ordered ? "ol" : "ul";
      nodes.push(
        <List key={`l-${index}`}>
          {items.map((item, itemIndex) => (
            <li key={itemIndex}>
              <InlineMarkdown text={item} />
            </li>
          ))}
        </List>,
      );
      continue;
    }
    const paragraph = [line];
    index += 1;
    while (index < lines.length) {
      const current = lines[index].trim();
      if (
        !current ||
        /^#{1,3}\s+/.test(current) ||
        /^[-*]\s+/.test(current) ||
        /^\d+[.)]\s+/.test(current)
      )
        break;
      paragraph.push(current);
      index += 1;
    }
    nodes.push(
      <p key={`p-${index}`}>
        <InlineMarkdown text={paragraph.join(" ")} />
      </p>,
    );
  }
  return <div className="scp-markdown">{nodes}</div>;
}

export default function SharedContentView({ token }: { token: string }) {
  const [folder, setFolder] = useState<Folder | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [language, setLanguage] = useState<"en" | "ar">("ar");
  const [tab, setTab] = useState<Tab>("reel");
  const [view, setView] = useState<View>("grid");
  const dialog = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<{ entry: Entry; field: Detail } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/content/share/${encodeURIComponent(token)}`,
        { cache: "no-store" },
      );
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error || "Content unavailable.");
      setFolder(payload.folder);
      const availableEntries = (payload.folder as Folder).entries;
      if (!availableEntries.some((entry) => entry.contentType === "reel")) {
        setTab(
          availableEntries.some((entry) => entry.contentType === "post")
            ? "post"
            : "story",
        );
      }
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Content unavailable.",
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    const languageTimer = window.setTimeout(() => {
      if (window.localStorage.getItem("ozmo-content-language") === "en")
        setLanguage("en");
    }, 0);
    const loadTimer = window.setTimeout(() => void load(), 0);
    return () => {
      window.clearTimeout(languageTimer);
      window.clearTimeout(loadTimer);
    };
  }, [load]);

  const ar = language === "ar";
  const labels = ar
    ? {
        contentPlan: "خطة المحتوى",
        reels: "ريلز",
        stories: "ستوري",
        posts: "منشورات",
        total: "إجمالي المحتوى",
        draft: "مسودة",
        shot: "تم التصوير",
        production: "قيد الإنتاج",
        posted: "تم النشر",
        rejected: "مرفوض",
        extra: "إضافي",
        noDate: "لم يحدد تاريخ",
        title: "العنوان",
        publishDate: "تاريخ النشر",
        reference: "المرجع",
        caption: "الكابشن",
        driveLink: "ملفات Google Drive",
        items: "العناصر",
        description: "الوصف",
        close: "إغلاق",
        empty: "لا يوجد محتوى مضاف بعد",
        noResults: "لا يوجد محتوى في هذا القسم",
        noResultsCopy: "اختر نوع محتوى آخر لعرضه.",
        retry: "إعادة المحاولة",
        unavailable: "الرابط غير متاح",
        language: "English",
        footer: "خطة المحتوى",
      }
    : {
        contentPlan: "Content plan",
        reels: "Reels",
        stories: "Stories",
        posts: "Posts",
        total: "Total content",
        draft: "Draft",
        shot: "Shot",
        production: "Production",
        posted: "Published",
        rejected: "Rejected",
        extra: "Extra",
        noDate: "No date selected",
        title: "Title",
        publishDate: "Publish Date",
        reference: "Reference",
        caption: "Caption",
        driveLink: "Google Drive files",
        items: "Items",
        description: "Description",
        close: "Close",
        empty: "No content has been added yet",
        noResults: "No content in this category",
        noResultsCopy: "Choose another content type to view it.",
        retry: "Try again",
        unavailable: "Link unavailable",
        language: "العربية",
        footer: "Content plan",
      };

  const counts = useMemo(() => {
    const all = folder?.entries ?? [];
    return {
      all: all.length,
      reel: all.filter((e) => e.contentType === "reel").length,
      post: all.filter((e) => e.contentType === "post").length,
      story: all.filter((e) => e.contentType === "story").length,
    };
  }, [folder]);
  const entries = useMemo(() => {
    return (folder?.entries ?? [])
      .filter((entry) => entry.contentType === tab)
      .sort((a, b) => a.displayOrder - b.displayOrder);
  }, [folder, tab]);
  const regularEntries = useMemo(
    () => entries.filter((entry) => !entry.isExtra),
    [entries],
  );
  const extraEntries = useMemo(
    () => entries.filter((entry) => entry.isExtra),
    [entries],
  );

  const monthName = folder
    ? ar
      ? MONTH_AR[folder.month - 1]
      : new Intl.DateTimeFormat("en", {
          month: "long",
          timeZone: "UTC",
        }).format(new Date(Date.UTC(folder.year, folder.month - 1, 1)))
    : "";
  function switchLanguage() {
    const next = ar ? "en" : "ar";
    setLanguage(next);
    window.localStorage.setItem("ozmo-content-language", next);
  }
  useEffect(() => {
    if (detail && !dialog.current?.open) dialog.current?.showModal();
  }, [detail]);

  function openDetail(entry: Entry, field: Detail) {
    setDetail({ entry, field });
  }
  const statusLabel = (value: Status) => labels[value];
  const typeLabel = (value: ContentType) =>
    value === "reel"
      ? labels.reels
      : value === "post"
        ? labels.posts
        : labels.stories;

  function card(entry: Entry) {
    const referenceLink = safeUrl(entry.reference);
    const driveLink = safeUrl(entry.driveLink);
    const fields = (["description", "caption"] as const).filter(
      (field) => entry[field]?.trim(),
    );
    return (
      <article className="scp-card" key={entry.id}>
        <header className="scp-card-head">
          <div className="scp-card-identity">
            <div className="scp-card-kicker">
              <span>{typeLabel(entry.contentType)}</span>
              <b>·</b>
              <span>
                {entry.isExtra
                  ? `${labels.extra} ${entry.extraSlot ?? ""}`
                  : String(entry.displayOrder).padStart(2, "0")}
              </span>
            </div>
            {entry.title?.trim() && (
              <div className="scp-card-title">
                <small>{labels.title}</small>
                <h2><bdi>{entry.title}</bdi></h2>
              </div>
            )}
            <code dir="ltr">{entry.code}</code>
          </div>
          <span className={`scp-status is-${entry.status}`}>
            {statusLabel(entry.status)}
          </span>
        </header>
        <div className="scp-card-date">
          <Icon name="calendar" size={15} />
          <span>{labels.publishDate}</span>
          <b aria-hidden="true">·</b>
          <time dateTime={entry.date ?? undefined}>
            {entry.date
              ? new Intl.DateTimeFormat(ar ? "ar-JO" : "en-GB", {
                  dateStyle: "long",
                }).format(new Date(`${entry.date}T12:00:00`))
              : labels.noDate}
          </time>
        </div>
        {(entry.reference?.trim() || driveLink || entry.items.length > 0) && (
          <div className="scp-resources">
            {referenceLink ? (
              <a href={referenceLink} target="_blank" rel="noreferrer" title={entry.reference}>
                {labels.reference} <Icon name="external" size={18} />
              </a>
            ) : entry.reference?.trim() ? (
              <button type="button" aria-haspopup="dialog" onClick={() => openDetail(entry, "reference")}>
                {labels.reference}
              </button>
            ) : null}
            {driveLink && (
              <a className="scp-drive-link" href={driveLink} target="_blank" rel="noreferrer">
                {labels.driveLink} <Icon name="external" size={18} />
              </a>
            )}
            {entry.items.length > 0 && (
              <button type="button" aria-haspopup="dialog" onClick={() => openDetail(entry, "items")}>
                {labels.items} ({entry.items.length})
              </button>
            )}
          </div>
        )}
        {fields.length > 0 && (
          <footer className="scp-card-actions">
            {fields.map((field) => (
              <button key={field} type="button" aria-haspopup="dialog"
                aria-label={labels[field] + " · " + entry.code}
                onClick={() => openDetail(entry, field)}>
                <Icon name={field} size={17} />
                {labels[field]}
              </button>
            ))}
          </footer>
        )}
      </article>
    );
  }

  if (loading)
    return (
      <main className="scp-state-page" aria-busy="true">
        <div className="scp-state-nav">
          <span />
          <span />
        </div>
        <div className="scp-skeleton-shell">
          <span className="scp-skeleton-title" />
          <span className="scp-skeleton-subtitle" />
          <div className="scp-skeleton-grid">
            <span />
            <span />
            <span />
            <span />
          </div>
          <div className="scp-skeleton-cards">
            <span />
            <span />
          </div>
        </div>
      </main>
    );
  if (error || !folder)
    return (
      <main className="scp-message-page" dir={ar ? "rtl" : "ltr"}>
        <Image
          src="/ozmo-brand.png"
          alt="OZMO"
          width={190}
          height={64}
          priority
        />
        <div className="scp-message-icon">
          <Icon name="empty" size={24} />
        </div>
        <h1>{labels.unavailable}</h1>
        <p>{error}</p>
        <button type="button" onClick={() => void load()}>
          <Icon name="refresh" size={17} />
          {labels.retry}
        </button>
      </main>
    );

  const tabs: Array<{ value: Tab; label: string; count: number }> = [
    { value: "reel", label: labels.reels, count: counts.reel },
    { value: "post", label: labels.posts, count: counts.post },
    { value: "story", label: labels.stories, count: counts.story },
  ];
  return (
    <main className="scp-page" dir={ar ? "rtl" : "ltr"} lang={language}>
      <header className="scp-nav">
        <div>
          <Image
            src="/ozmo-brand.png"
            alt="OZMO"
            width={190}
            height={64}
            priority
          />
          <button type="button" onClick={switchLanguage}>
            {labels.language}
          </button>
        </div>
      </header>
      <div className="scp-shell">
        <section className="scp-client-head">
          {folder.logoUrl && (
            <div className="scp-client-logo">
              <Image
                src={folder.logoUrl}
                alt={`${folder.clientName} logo`}
                width={120}
                height={80}
                unoptimized
              />
            </div>
          )}
          <div className="scp-client-copy">
            <span>{labels.contentPlan}</span>
            <h1>{folder.clientName}</h1>
            <p>
              <Icon name="calendar" size={16} /> {monthName} {folder.year}
            </p>
          </div>
        </section>
        <section className="scp-overview" aria-label={labels.total}>
          <div>
            <span>{labels.total}</span>
            <strong>{counts.all}</strong>
          </div>
          <div>
            <span>{labels.reels}</span>
            <strong>{counts.reel}</strong>
          </div>
          <div>
            <span>{labels.posts}</span>
            <strong>{counts.post}</strong>
          </div>
          <div>
            <span>{labels.stories}</span>
            <strong>{counts.story}</strong>
          </div>
        </section>
        <section className="scp-toolbar">
          <div
            className="scp-tabs"
            role="tablist"
            aria-label={labels.contentPlan}
          >
            {tabs.map((item) => (
              <button
                type="button"
                role="tab"
                aria-selected={tab === item.value}
                className={tab === item.value ? "active" : ""}
                key={item.value}
                onClick={() => setTab(item.value)}
              >
                {item.label}
                <span>{item.count}</span>
              </button>
            ))}
          </div>
          <div className="scp-view-toggle" aria-label="View" role="group">
            <button
              type="button"
              className={view === "grid" ? "active" : ""}
              onClick={() => setView("grid")}
              aria-label="Grid view"
            >
              <Icon name="grid" size={17} />
            </button>
            <button
              type="button"
              className={view === "list" ? "active" : ""}
              onClick={() => setView("list")}
              aria-label="List view"
            >
              <Icon name="list" size={18} />
            </button>
          </div>
        </section>
        {regularEntries.length > 0 ? (
          <section
            className={`scp-content ${view === "list" ? "is-list" : "is-grid"}`}
            aria-live="polite"
          >
            {regularEntries.map(card)}
          </section>
        ) : extraEntries.length === 0 ? (
          <section className="scp-empty">
            <Icon name="empty" size={25} />
            <strong>
              {folder.entries.length === 0 ? labels.empty : labels.noResults}
            </strong>
            {folder.entries.length > 0 && <p>{labels.noResultsCopy}</p>}
          </section>
        ) : null}
        {extraEntries.length > 0 && (
          <section className="scp-extras-section" aria-live="polite">
            <header className="scp-extras-heading">
              <h2>{labels.extra}</h2>
              <span>{extraEntries.length}</span>
            </header>
            <div
              className={`scp-content ${view === "list" ? "is-list" : "is-grid"}`}
            >
              {extraEntries.map(card)}
            </div>
          </section>
        )}
      </div>
      <dialog
        ref={dialog}
        className="scp-reader"
        aria-labelledby="scp-reader-heading"
        onClose={(event) => {
          if (!event.currentTarget.open) setDetail(null);
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
      >
        {detail && (
          <div className="scp-reader-panel">
            <header>
              <div>
                <h2 id="scp-reader-heading">{labels[detail.field]}</h2>
                <bdi dir="ltr">{detail.entry.code}</bdi>
              </div>
              <button type="button" onClick={() => dialog.current?.close()}>{labels.close}</button>
            </header>
            <div className="scp-reader-body" tabIndex={0}>
              {(detail.field === "items" || detail.field === "reference") && detail.entry.title && (
                <h3><bdi>{detail.entry.title}</bdi></h3>
              )}
              {detail.field === "items" ? (
                <ul>{detail.entry.items.map((item, index) => <li key={index} dir="auto">{item}</li>)}</ul>
              ) : detail.field === "reference" ? (
                <p dir="auto">{detail.entry.reference}</p>
              ) : (
                <MarkdownContent text={detail.entry[detail.field]} />
              )}
            </div>
          </div>
        )}
      </dialog>
      <footer className="scp-footer">
        <div>
          <Image src="/ozmo-brand.png" alt="OZMO" width={120} height={40} />
          <span>{folder.clientName}</span>
          <small>
            {labels.footer} · {monthName} {folder.year}
          </small>
        </div>
      </footer>
    </main>
  );
}
