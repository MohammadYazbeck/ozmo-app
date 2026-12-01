"use client";

import Image from "next/image";
import {
  Fragment,
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";

type ContentType = "reel" | "story" | "post";
type Status = "draft" | "shot" | "production" | "posted";
type Entry = {
  id: string;
  contentType: ContentType;
  code: string;
  displayOrder: number;
  isExtra: boolean;
  extraSlot: number | null;
  date: string | null;
  description: string;
  reference: string;
  status: Status;
  items: string[];
};
type Folder = {
  clientName: string;
  year: number;
  month: number;
  entries: Entry[];
};
type Tab = "all" | ContentType;
type Sort = "order" | "newest" | "oldest";
type View = "grid" | "list";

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
    | "calendar"
    | "search"
    | "filter"
    | "grid"
    | "list"
    | "copy"
    | "check"
    | "chevron"
    | "refresh"
    | "external"
    | "empty";
  size?: number;
}) {
  const paths: Record<typeof name, ReactNode> = {
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M16 3v4M8 3v4M3 10h18" />
      </>
    ),
    search: (
      <>
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-4-4" />
      </>
    ),
    filter: <path d="M4 6h16M7 12h10M10 18h4" />,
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
    copy: (
      <>
        <rect x="8" y="8" width="11" height="11" rx="2" />
        <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    chevron: <path d="m8 10 4 4 4-4" />,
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

function contentParts(description: string) {
  const lines = description.split(/\r?\n/);
  const headingIndex = lines.findIndex((line) =>
    /^#{1,3}\s+\S/.test(line.trim()),
  );
  if (headingIndex < 0) return { title: "", body: description };
  return {
    title: lines[headingIndex].trim().replace(/^#{1,3}\s+/, ""),
    body: lines
      .filter((_, index) => index !== headingIndex)
      .join("\n")
      .trim(),
  };
}

export default function SharedContentView({ token }: { token: string }) {
  const [folder, setFolder] = useState<Folder | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [language, setLanguage] = useState<"en" | "ar">("ar");
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | Status>("all");
  const [sort, setSort] = useState<Sort>("order");
  const [view, setView] = useState<View>("grid");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState("");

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
        all: "الكل",
        reels: "ريلز",
        stories: "ستوري",
        posts: "منشورات",
        total: "إجمالي المحتوى",
        search: "ابحث في المحتوى",
        filters: "التصفية والترتيب",
        allStatuses: "كل الحالات",
        order: "الترتيب الأساسي",
        newest: "الأحدث أولاً",
        oldest: "الأقدم أولاً",
        draft: "مسودة",
        shot: "تم التصوير",
        production: "قيد الإنتاج",
        posted: "تم النشر",
        extra: "إضافي",
        noDate: "لم يحدد تاريخ",
        reference: "المرجع",
        items: "العناصر",
        readMore: "عرض النص كاملاً",
        showLess: "عرض أقل",
        copy: "نسخ النص",
        copied: "تم النسخ",
        empty: "لا يوجد محتوى مضاف بعد",
        noResults: "لا توجد نتائج مطابقة",
        noResultsCopy: "جرّب تغيير البحث أو عوامل التصفية.",
        retry: "إعادة المحاولة",
        unavailable: "الرابط غير متاح",
        language: "English",
        footer: "خطة المحتوى",
      }
    : {
        contentPlan: "Content plan",
        all: "All content",
        reels: "Reels",
        stories: "Stories",
        posts: "Posts",
        total: "Total content",
        search: "Search content",
        filters: "Filters and sorting",
        allStatuses: "All statuses",
        order: "Default order",
        newest: "Newest first",
        oldest: "Oldest first",
        draft: "Draft",
        shot: "Shot",
        production: "Production",
        posted: "Published",
        extra: "Extra",
        noDate: "No date selected",
        reference: "Reference",
        items: "Items",
        readMore: "Read full text",
        showLess: "Show less",
        copy: "Copy text",
        copied: "Copied",
        empty: "No content has been added yet",
        noResults: "No matching content",
        noResultsCopy: "Try changing your search or filters.",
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
    const needle = query.trim().toLocaleLowerCase(ar ? "ar" : "en");
    const result = (folder?.entries ?? []).filter(
      (entry) =>
        (tab === "all" || entry.contentType === tab) &&
        (status === "all" || entry.status === status) &&
        (!needle ||
          [entry.code, entry.description, entry.reference, ...entry.items]
            .join(" ")
            .toLocaleLowerCase(ar ? "ar" : "en")
            .includes(needle)),
    );
    return [...result].sort((a, b) => {
      if (sort === "order") return a.displayOrder - b.displayOrder;
      if (!a.date && !b.date) return a.displayOrder - b.displayOrder;
      if (!a.date) return 1;
      if (!b.date) return -1;
      return sort === "newest"
        ? b.date.localeCompare(a.date)
        : a.date.localeCompare(b.date);
    });
  }, [ar, folder, query, sort, status, tab]);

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
  function toggleExpanded(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  async function copyText(entry: Entry) {
    try {
      await navigator.clipboard.writeText(entry.description);
      setCopied(entry.id);
      window.setTimeout(
        () => setCopied((current) => (current === entry.id ? "" : current)),
        1800,
      );
    } catch {
      setCopied("");
    }
  }
  const statusLabel = (value: Status) => labels[value];
  const typeLabel = (value: ContentType) =>
    value === "reel"
      ? labels.reels
      : value === "post"
        ? labels.posts
        : labels.stories;

  function card(entry: Entry) {
    const parts = contentParts(entry.description);
    const isExpanded = expanded.has(entry.id);
    const referenceLink = safeUrl(entry.reference);
    const isLong =
      entry.description.length > 420 ||
      entry.description.split(/\r?\n/).length > 7;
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
            {parts.title && <h2>{parts.title}</h2>}
            <code dir="ltr">{entry.code}</code>
          </div>
          <span className={`scp-status is-${entry.status}`}>
            {statusLabel(entry.status)}
          </span>
        </header>
        <div className="scp-card-date">
          <Icon name="calendar" size={15} />
          <time dateTime={entry.date ?? undefined}>
            {entry.date
              ? new Intl.DateTimeFormat(ar ? "ar-JO" : "en-GB", {
                  dateStyle: "long",
                }).format(new Date(`${entry.date}T12:00:00`))
              : labels.noDate}
          </time>
        </div>
        {(parts.body || (!parts.title && entry.description)) && (
          <section className={`scp-script ${isExpanded ? "is-expanded" : ""}`}>
            <div className="scp-script-content">
              <MarkdownContent text={parts.body || entry.description} />
            </div>
          </section>
        )}
        {entry.reference && (
          <div className="scp-reference">
            <small>{labels.reference}</small>
            {referenceLink ? (
              <a href={referenceLink} target="_blank" rel="noreferrer">
                <span dir="ltr">{entry.reference}</span>
                <Icon name="external" size={15} />
              </a>
            ) : (
              <span>{entry.reference}</span>
            )}
          </div>
        )}
        {entry.items.length > 0 && (
          <div className="scp-items">
            <small>{labels.items}</small>
            <div>
              {entry.items.map((item, index) => (
                <span key={`${entry.id}-${index}`}>{item}</span>
              ))}
            </div>
          </div>
        )}
        {entry.description && (
          <footer className="scp-card-actions">
            {isLong && (
              <button
                type="button"
                onClick={() => toggleExpanded(entry.id)}
                aria-expanded={isExpanded}
              >
                {isExpanded ? labels.showLess : labels.readMore}
                <Icon name="chevron" size={16} />
              </button>
            )}
            <button
              type="button"
              className={copied === entry.id ? "is-copied" : ""}
              onClick={() => void copyText(entry)}
            >
              <Icon name={copied === entry.id ? "check" : "copy"} size={16} />
              {copied === entry.id ? labels.copied : labels.copy}
            </button>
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
    { value: "all", label: labels.all, count: counts.all },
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
          <span>{labels.contentPlan}</span>
          <h1>{folder.clientName}</h1>
          <p>
            <Icon name="calendar" size={16} /> {monthName} {folder.year}
          </p>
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
          <button
            className="scp-mobile-filter-toggle"
            type="button"
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
          >
            <Icon name="filter" size={18} />
            {labels.filters}
            <Icon name="chevron" size={16} />
          </button>
          <div className={`scp-controls ${filtersOpen ? "is-open" : ""}`}>
            <label className="scp-search">
              <Icon name="search" size={17} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={labels.search}
              />
            </label>
            <select
              value={status}
              onChange={(event) =>
                setStatus(event.target.value as "all" | Status)
              }
              aria-label={labels.filters}
            >
              <option value="all">{labels.allStatuses}</option>
              <option value="draft">{labels.draft}</option>
              <option value="shot">{labels.shot}</option>
              <option value="production">{labels.production}</option>
              <option value="posted">{labels.posted}</option>
            </select>
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as Sort)}
              aria-label={labels.order}
            >
              <option value="order">{labels.order}</option>
              <option value="newest">{labels.newest}</option>
              <option value="oldest">{labels.oldest}</option>
            </select>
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
          </div>
        </section>
        {entries.length > 0 ? (
          <section
            className={`scp-content ${view === "list" ? "is-list" : "is-grid"}`}
            aria-live="polite"
          >
            {entries.map(card)}
          </section>
        ) : (
          <section className="scp-empty">
            <Icon name="empty" size={25} />
            <strong>
              {folder.entries.length === 0 ? labels.empty : labels.noResults}
            </strong>
            {folder.entries.length > 0 && <p>{labels.noResultsCopy}</p>}
          </section>
        )}
      </div>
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
