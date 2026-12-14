"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";

type SiteContent = {
  id: string;
  page: string;
  section: string | null;
  content_key: string;
  content: string | null;
  sort_order: number;
  visible: boolean;
  created_at?: string;
  updated_at?: string;
};

type Props = {
  initialContents: SiteContent[];
  page: string;
  heroEditor?: ReactNode;
  sectionEditors?: Record<string, ReactNode>;
};

const BLUE = "#1dabff";

const HOME_FIELDS: Record<string, string[]> = {
  hero: ["eyebrow", "title", "description"],
  intro: ["eyebrow", "title", "text_1", "text_2", "link"],
  news: ["eyebrow", "title", "link"],
  references: ["eyebrow", "title", "link", "button"],
  contact: ["eyebrow", "title", "text", "button"],
};

const HOME_ORDER = [
  "hero",
  "intro",
  "news",
  "references",
  "contact",
];

const SECTION_NAMES: Record<string, string> = {
  hero: "Hero / Startbereich",
  intro: "Einleitung",
  services: "Dienstleistungen",
  references: "Referenzen",
  projects: "Projekte",
  news: "News",
  contact: "Kontakt",
  team: "Team",
  values: "Werte",
  footer: "Footer",
  general: "Allgemein",
};

const FIELD_NAMES: Record<string, string> = {
  eyebrow: "Kleine Überschrift",
  title: "Überschrift",
  description: "Beschreibung",
  text: "Text",
  text_1: "Erster Text",
  text_2: "Zweiter Text",
  link: "Link-Beschriftung",
  button: "Button-Beschriftung",
  heading: "Überschrift",
  subheading: "Unterüberschrift",
  image: "Bildpfad",
  intro: "Einleitung",
  mathias: "Mathias",
  evelyne: "Evelyne",
  passion: "Leidenschaft",
  company: "Unternehmen",
  conclusion: "Abschluss",
};

function normalize(items: SiteContent[]): SiteContent[] {
  return items.map((item) => ({
    ...item,
    section: item.section ?? "",
    content: item.content ?? "",
    visible: item.visible !== false,
  }));
}

function fieldName(key: string): string {
  return (
    FIELD_NAMES[key] ||
    key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

function sectionName(section: string): string {
  return SECTION_NAMES[section] || section || "Allgemein";
}

export default function WebsiteContentEditor({
  initialContents,
  page,
  heroEditor,
  sectionEditors,
}: Props) {
  const [contents, setContents] = useState<SiteContent[]>(
    () => normalize(initialContents.filter((item) => item.page === page))
  );

  const [savedContents, setSavedContents] = useState<SiteContent[]>(
    () => normalize(initialContents.filter((item) => item.page === page))
  );

  const [openSections, setOpenSections] = useState<string[]>(
    page === "home" ? ["hero"] : []
  );

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const filtered = normalize(
      initialContents.filter((item) => item.page === page)
    );

    setContents(filtered);
    setSavedContents(filtered);
    setOpenSections(page === "home" ? ["hero"] : []);
    setMessage("");
    setError("");
  }, [initialContents, page]);

  const visibleContents = useMemo(() => {
    if (page !== "home") return contents;

    return contents.filter((item) => {
      const section = item.section || "";
      const allowed = HOME_FIELDS[section];

      return Boolean(allowed?.includes(item.content_key));
    });
  }, [contents, page]);

  const grouped = useMemo(() => {
    const groups: Record<string, SiteContent[]> = {};

    for (const item of visibleContents) {
      const section = item.section || "general";

      if (!groups[section]) groups[section] = [];

      groups[section].push(item);
    }

    return groups;
  }, [visibleContents]);

  const sections = useMemo(() => {
    const keys = Object.keys(grouped);

    if (page === "home") {
      return HOME_ORDER.filter((section) => grouped[section]?.length);
    }

    return keys.sort();
  }, [grouped, page]);

  const changedItems = useMemo(() => {
    return visibleContents.filter((item) => {
      const original = savedContents.find(
        (saved) => saved.id === item.id
      );

      if (!original) return false;

      return (
        item.content !== original.content ||
        item.visible !== original.visible
      );
    });
  }, [visibleContents, savedContents]);

  function updateItem(
    id: string,
    changes: Partial<SiteContent>
  ) {
    setContents((current) =>
      current.map((item) =>
        item.id === id ? { ...item, ...changes } : item
      )
    );

    setMessage("");
    setError("");
  }

  function toggleSection(section: string) {
    setOpenSections((current) =>
      current.includes(section)
        ? current.filter((item) => item !== section)
        : [...current, section]
    );
  }

  async function saveAll() {
    if (saving || changedItems.length === 0) return;

    setSaving(true);
    setMessage("");
    setError("");

    let savedCount = 0;

    try {
      for (const item of changedItems) {
        const response = await fetch("/api/admin/site-content", {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id: item.id,
            content: item.content ?? "",
            visible: item.visible,
          }),
        });

        const result = await response.json();

        if (!response.ok || !result.content) {
          throw new Error(
            result.error ||
              `Speichern fehlgeschlagen: ${fieldName(item.content_key)}`
          );
        }

        const saved = result.content;

        setSavedContents((current) =>
          current.map((entry) =>
            entry.id === item.id
              ? {
                  ...entry,
                  content: saved.content ?? "",
                  visible: saved.visible,
                }
              : entry
          )
        );

        savedCount++;
      }

      setMessage(
        `${savedCount} Änderung${savedCount === 1 ? "" : "en"} gespeichert.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Die Änderungen konnten nicht gespeichert werden."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm md:p-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p
              className="text-xs font-semibold uppercase tracking-widest"
              style={{ color: BLUE }}
            >
              Inhaltsverwaltung
            </p>

            <h2 className="mt-2 text-2xl font-semibold text-neutral-900">
              Texte bearbeiten
            </h2>

            <p className="mt-2 text-sm text-neutral-500">
              Wähle einen Bereich aus und bearbeite seine Inhalte.
            </p>
          </div>

          <button
            type="button"
            onClick={saveAll}
            disabled={saving || changedItems.length === 0}
            className="rounded-xl bg-[#1dabff] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#1597df] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving
              ? "Speichern..."
              : `Änderungen speichern (${changedItems.length})`}
          </button>
        </div>

        {changedItems.length > 0 && (
          <p className="mt-4 text-sm text-amber-700">
            Du hast noch nicht gespeicherte Änderungen.
          </p>
        )}

        {message && (
          <p role="status" className="mt-4 rounded-lg bg-green-50 p-3 text-sm text-green-700">
            {message}
          </p>
        )}

        {error && (
          <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">
            {error}
          </p>
        )}
      </div>

      {sections.map((section) => {
        const items = [...grouped[section]].sort(
          (a, b) => a.sort_order - b.sort_order
        );

        const isOpen = openSections.includes(section);

        return (
          <section
            key={section}
            className="overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-sm"
          >
            <button
              type="button"
              onClick={() => toggleSection(section)}
              aria-expanded={isOpen}
              className="flex w-full items-center justify-between gap-4 p-5 text-left transition hover:bg-neutral-50 md:p-6"
            >
              <div>
                <h3 className="text-xl font-semibold text-neutral-900">
                  {sectionName(section)}
                </h3>

                <p className="mt-1 text-sm text-neutral-500">
                  {items.length} bearbeitbare Inhalte
                </p>
              </div>

              <span
                className="text-2xl font-light text-[#1dabff]"
                aria-hidden="true"
              >
                {isOpen ? "−" : "+"}
              </span>
            </button>

            {isOpen && (
              <div className="space-y-6 border-t border-neutral-100 p-5 md:p-6">
                {items.map((item) => {
                  const value = item.content ?? "";

                  const multiline =
                    value.includes("\n") ||
                    value.length > 120 ||
                    ["text", "text_1", "text_2", "description", "content"].includes(
                      item.content_key
                    );

                  return (
                    <div key={item.id}>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
                        <label
                          htmlFor={`content-${item.id}`}
                          className="text-sm font-semibold text-neutral-800"
                        >
                          {fieldName(item.content_key)}
                        </label>

                        <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-600">
                          <input
                            type="checkbox"
                            checked={item.visible}
                            onChange={(event) =>
                              updateItem(item.id, {
                                visible: event.target.checked,
                              })
                            }
                            className="h-4 w-4 accent-[#1dabff]"
                          />
                          Anzeigen
                        </label>
                      </div>

                      {multiline ? (
                        <textarea
                          id={`content-${item.id}`}
                          value={value}
                          onChange={(event) =>
                            updateItem(item.id, {
                              content: event.target.value,
                            })
                          }
                          rows={Math.min(
                            8,
                            Math.max(3, value.split("\n").length + 1)
                          )}
                          className="w-full rounded-xl border border-neutral-200 px-4 py-3 text-sm leading-6 outline-none focus:border-[#1dabff] focus:ring-2 focus:ring-[#1dabff]/20"
                        />
                      ) : (
                        <input
                          id={`content-${item.id}`}
                          type="text"
                          value={value}
                          onChange={(event) =>
                            updateItem(item.id, {
                              content: event.target.value,
                            })
                          }
                          className="w-full rounded-xl border border-neutral-200 px-4 py-3 text-sm outline-none focus:border-[#1dabff] focus:ring-2 focus:ring-[#1dabff]/20"
                        />
                      )}
                    </div>
                  );
                })}

                {sectionEditors?.[section] && (
                  <div className="border-t border-neutral-200 pt-6">
                    {sectionEditors[section]}
                  </div>
                )}

                {section === "hero" && heroEditor && (
                  <div className="border-t border-neutral-200 pt-6">
                    <h4 className="mb-4 text-lg font-semibold text-neutral-900">
                      Hintergrundbild
                    </h4>
                    {heroEditor}
                  </div>
                )}
              </div>
            )}
          </section>
        );
      })}

      {sections.length === 0 && (
        <div className="rounded-xl border border-neutral-200 bg-white p-8 text-center text-sm text-neutral-500">
          Für diese Seite sind keine bearbeitbaren Inhalte vorhanden.
        </div>
      )}

      <div className="flex justify-end pb-4">
        <button
          type="button"
          onClick={saveAll}
          disabled={saving || changedItems.length === 0}
          className="rounded-xl bg-[#1dabff] px-6 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          {saving ? "Speichern..." : "Änderungen speichern"}
        </button>
      </div>
    </div>
  );
}
