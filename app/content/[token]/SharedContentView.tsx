"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";

type Entry = {
  id: string;
  contentType: "reel" | "story" | "post";
  code: string;
  displayOrder: number;
  isExtra: boolean;
  extraSlot: number | null;
  date: string | null;
  description: string;
  reference: string;
  status: "draft" | "shot" | "production" | "posted";
  items: string[];
};
type Folder = {
  clientName: string;
  year: number;
  month: number;
  entries: Entry[];
};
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
const STATUS = {
  draft: ["Draft", "مسودة"],
  shot: ["Shot", "تم التصوير"],
  production: ["Production", "قيد الإنتاج"],
  posted: ["Posted", "تم النشر"],
} as const;

export default function SharedContentView({ token }: { token: string }) {
  const [folder, setFolder] = useState<Folder | null>(null);
  const [error, setError] = useState("");
  const [language, setLanguage] = useState<"en" | "ar">("ar");
  const [tab, setTab] = useState<Entry["contentType"]>("reel");
  useEffect(() => {
    const languageTimer = window.setTimeout(() => {
      if (window.localStorage.getItem("ozmo-content-language") === "en")
        setLanguage("en");
    }, 0);
    void fetch(`/api/content/share/${encodeURIComponent(token)}`, {
      cache: "no-store",
    })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok)
          throw new Error(payload.error || "Content unavailable.");
        return payload;
      })
      .then((payload) => setFolder(payload.folder))
      .catch((reason) =>
        setError(
          reason instanceof Error ? reason.message : "Content unavailable.",
        ),
      );
    return () => window.clearTimeout(languageTimer);
  }, [token]);
  const entries = useMemo(
    () => folder?.entries.filter((entry) => entry.contentType === tab) ?? [],
    [folder, tab],
  );
  const normal = entries.filter((entry) => !entry.isExtra);
  const extras = entries.filter((entry) => entry.isExtra);
  const ar = language === "ar";
  const labels = ar
    ? {
        reels: "ريلز",
        stories: "ستوري",
        posts: "منشورات",
        extras: "محتوى إضافي",
        items: "العناصر",
        ref: "المرجع",
        empty: "لا يوجد محتوى مضاف بعد",
        language: "English",
      }
    : {
        reels: "Reels",
        stories: "Stories",
        posts: "Posts",
        extras: "Extras",
        items: "Items",
        ref: "Reference",
        empty: "No content has been added yet",
        language: "العربية",
      };
  function switchLanguage() {
    const next = ar ? "en" : "ar";
    setLanguage(next);
    window.localStorage.setItem("ozmo-content-language", next);
  }
  function reference(value: string) {
    if (!value) return null;
    try {
      const url = new URL(value);
      if (["http:", "https:"].includes(url.protocol))
        return (
          <a href={url.toString()} target="_blank" rel="noreferrer">
            {ar ? "فتح الرابط" : "Open link"} ↗
          </a>
        );
    } catch {}
    return <span>{value}</span>;
  }
  function card(entry: Entry) {
    return (
      <article className="shared-content-card" key={entry.id}>
        <header>
          <strong>{entry.code}</strong>
          <span className={`shared-status shared-status-${entry.status}`}>
            {STATUS[entry.status][ar ? 1 : 0]}
          </span>
        </header>
        {entry.date && (
          <time>
            {new Intl.DateTimeFormat(ar ? "ar-JO" : "en-GB", {
              dateStyle: "long",
            }).format(new Date(`${entry.date}T12:00:00`))}
          </time>
        )}
        <p>{entry.description || "—"}</p>
        {entry.reference && (
          <div className="shared-reference">
            <small>{labels.ref}</small>
            {reference(entry.reference)}
          </div>
        )}
        {entry.items.length > 0 && (
          <div className="shared-items">
            <small>{labels.items}</small>
            <div>
              {entry.items.map((item, index) => (
                <span key={`${entry.id}-${index}`}>{item}</span>
              ))}
            </div>
          </div>
        )}
      </article>
    );
  }
  if (error)
    return (
      <main className="shared-content-error">
        <Image src="/ozmo-brand.png" alt="OZMO" width={190} height={64} />
        <h1>{ar ? "الرابط غير متاح" : "Link unavailable"}</h1>
        <p>{error}</p>
      </main>
    );
  if (!folder)
    return (
      <main className="shared-content-loading">
        <Image src="/ozmo-brand.png" alt="OZMO" width={190} height={64} />
        <span />
      </main>
    );
  const monthName = ar
    ? MONTH_AR[folder.month - 1]
    : new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" }).format(
        new Date(Date.UTC(folder.year, folder.month - 1, 1)),
      );
  return (
    <main className="shared-content-page" dir={ar ? "rtl" : "ltr"}>
      <header className="shared-content-hero">
        <nav>
          <div className="shared-content-brand">
            <Image src="/ozmo-brand.png" alt="OZMO" width={190} height={64} />
          </div>
          <button type="button" onClick={switchLanguage}>
            {labels.language}
          </button>
        </nav>
        <div>
          <span>{ar ? "خطة المحتوى" : "Content plan"}</span>
          <h1>{folder.clientName}</h1>
          <p>
            {monthName} {folder.year}
          </p>
        </div>
      </header>
      <section className="shared-content-shell">
        <nav className="shared-content-tabs">
          {(["reel", "story", "post"] as const).map((value) => (
            <button
              type="button"
              className={tab === value ? "active" : ""}
              key={value}
              onClick={() => setTab(value)}
            >
              {value === "reel"
                ? labels.reels
                : value === "story"
                  ? labels.stories
                  : labels.posts}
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
        {normal.length ? (
          <div className="shared-content-grid">{normal.map(card)}</div>
        ) : (
          <div className="shared-content-empty">{labels.empty}</div>
        )}
        {extras.length > 0 && (
          <section className="shared-extras">
            <header>
              <span>＋</span>
              <div>
                <strong>{labels.extras}</strong>
                <small>{extras.length}</small>
              </div>
            </header>
            <div className="shared-content-grid">{extras.map(card)}</div>
          </section>
        )}
      </section>
      <footer>OZMO · {folder.clientName}</footer>
    </main>
  );
}
