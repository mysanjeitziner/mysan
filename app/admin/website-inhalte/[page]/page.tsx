
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { sql } from '@/lib/neon'
import WebsiteContentEditor from '../WebsiteContentEditor'
import PageMediaEditor from '../PageMediaEditor'

/* =========================================================
   SEITEN
========================================================= */

const pages = [
  { slug: 'home', title: 'Home' },
  { slug: 'dienstleistungen', title: 'Dienstleistungen' },
  { slug: 'referenzen', title: 'Referenzen' },
  { slug: 'team', title: 'Team' },
  { slug: 'news', title: 'News' },
  { slug: 'kontakt', title: 'Kontakt' },
  { slug: 'datenschutz', title: 'Datenschutz' },
  { slug: 'impressum', title: 'Impressum' },
  { slug: 'footer', title: 'Footer' },
]

/* =========================================================
   SEITEN-INFORMATIONEN
========================================================= */

const pageInformation: Record<
  string,
  {
    title: string
    description: string
  }
> = {
  home: {
    title: 'Home',
    description: 'Texte, Inhalte und Bilder der Startseite bearbeiten.',
  },
  dienstleistungen: {
    title: 'Dienstleistungen',
    description: 'Texte, Inhalte und Bilder der Dienstleistungsseite bearbeiten.',
  },
  referenzen: {
    title: 'Referenzen',
    description: 'Texte, Inhalte und Bilder der Referenzseite bearbeiten.',
  },
  team: {
    title: 'Team',
    description: 'Texte und Bilder der Teamseite bearbeiten.',
  },
  news: {
    title: 'News',
    description: 'Texte, Inhalte und Bilder der News-Seite bearbeiten.',
  },
  kontakt: {
    title: 'Kontakt',
    description: 'Texte, Kontaktinformationen und Bilder bearbeiten.',
  },
  datenschutz: {
    title: 'Datenschutz',
    description: 'Datenschutzerklärung und Informationen zum Umgang mit personenbezogenen Daten bearbeiten.',
  },
  impressum: {
    title: 'Impressum',
    description: 'Unternehmensangaben und rechtliche Informationen bearbeiten.',
  },
  footer: {
    title: 'Footer',
    description: 'Texte und Inhalte des Footers bearbeiten.',
  },
}

/* =========================================================
   TYPES
========================================================= */

type SiteContent = {
  id: string
  page: string
  section: string | null
  content_key: string
  content: string | null
  sort_order: number
  visible: boolean
  created_at: string
  updated_at: string
}

type PageMedia = {
  id: string
  page: string
  media_type: string
  storage_path: string | null
  public_url: string | null
  alt_text: string | null
  opacity: number
  visible: boolean
  created_at: string
  updated_at: string
}

/* =========================================================
   PAGE
========================================================= */

export default async function WebsiteInhaltPage({
  params,
}: {
  params: Promise<{
    page: string
  }>
}) {
  const { page } = await params

  const information = pageInformation[page]

  if (!information) {
    notFound()
  }

  let contents: SiteContent[] = []
  let media: PageMedia[] = []

  let contentError: string | null = null
  let pageMediaError: string | null = null

  /* =========================================================
     WEBSITE-INHALTE AUS NEON
  ========================================================= */

  try {
    contents = (await sql`
      SELECT
        id,
        page,
        section,
        content_key,
        content,
        sort_order,
        visible,
        created_at,
        updated_at
      FROM public.site_content
      WHERE page = ${page}
      ORDER BY sort_order ASC
    `) as SiteContent[]
  } catch (err) {
    contentError =
      err instanceof Error
        ? err.message
        : 'Unbekannter Fehler beim Laden der Website-Inhalte.'
  }

  /* =========================================================
     PAGE MEDIA AUS NEON

     Die Bilddateien liegen direkt in Neon PostgreSQL.
  ========================================================= */

  try {
    media = (await sql`
      SELECT
        id,
        page,
        media_type,
        storage_path,
        public_url,
        alt_text,
        opacity,
        visible,
        created_at,
        updated_at
      FROM public.page_media
      WHERE page = ${page}
      ORDER BY created_at ASC
    `) as PageMedia[]
  } catch (err) {
    pageMediaError =
      err instanceof Error
        ? err.message
        : 'Unbekannter Fehler beim Laden der Bilder.'
  }

  /* =========================================================
     FEHLER WEBSITE-INHALTE
  ========================================================= */

  if (contentError) {
    return (
      <main className="min-h-screen bg-gray-100 p-6 md:p-8">
        <div className="mx-auto max-w-7xl">
          <WebsitePagesNavigation currentPage={page} />

          <div className="mt-8">
            <div className="mb-4 h-1 w-14 bg-[#1dabff]" />

            <h1 className="text-3xl font-bold md:text-4xl">
              {information.title}
            </h1>

            <div className="mt-6 rounded-xl border border-red-200 bg-red-50 p-5 text-red-700">
              <p className="font-semibold">
                Fehler beim Laden der Website-Inhalte aus Neon
              </p>

              <p className="mt-1 text-sm">
                {contentError}
              </p>
            </div>
          </div>
        </div>
      </main>
    )
  }

  /* =========================================================
     PAGE
  ========================================================= */

  return (
    <main className="min-h-screen bg-gray-100 p-6 md:p-8">
      <div className="mx-auto max-w-7xl">

        {/* SEITENNAVIGATION */}

        <WebsitePagesNavigation currentPage={page} />

        {/* HEADER */}

        <div className="mt-8">
          <div className="mb-4 h-1 w-14 bg-[#1dabff]" />

          <h1 className="text-3xl font-bold md:text-4xl">
            {information.title}
          </h1>

          <p className="mt-2 text-gray-500">
            {information.description}
          </p>
        </div>

        {/* HINWEIS TEXTE */}

        <div className="mt-6 rounded-2xl border border-blue-100 bg-blue-50 p-5">
          <div className="flex gap-4">
            <div
              className="
                flex h-9 w-9 shrink-0 items-center
                justify-center rounded-full bg-[#1dabff]
                text-sm font-bold text-white
              "
            >
              i
            </div>

            <div>
              <h2 className="font-semibold text-gray-900">
                Texte bearbeiten
              </h2>

              <p className="mt-1 text-sm leading-6 text-gray-600">
                Bearbeite hier die Inhalte der Seite{' '}
                <strong>{information.title}</strong>.
              </p>

              <p className="mt-2 text-sm leading-6 text-gray-600">
                Du kannst bei jedem Inhalt festlegen,
                ob er auf der Website angezeigt werden soll.
              </p>
            </div>
          </div>
        </div>

        {/* TEXT EDITOR */}

        <div className="mt-8">
          <WebsiteContentEditor
  initialContents={contents}
  page={page}
  sectionEditors={{
  team: page === 'team' ? (
    <PageMediaEditor
      page={page}
      mediaType="team"
      title="Zusätzliches Team-Bild"
      description="Das zweite Bild auf der Teamseite."
      initialMedia={media.find((item) => item.media_type === 'team') || null}
    />
  ) : null,

  projects: page === 'referenzen' ? (
    <PageMediaEditor
      page={page}
      mediaType="references"
      title="Referenzen-Bild"
      description="Zusätzliches Bild der Referenzseite."
      initialMedia={media.find((item) => item.media_type === 'references') || null}
    />
  ) : null,

  overview: page === 'news' ? (
    <PageMediaEditor
      page={page}
      mediaType="news"
      title="News-Bild"
      description="Zusätzliches Bild der News-Seite."
      initialMedia={media.find((item) => item.media_type === 'news') || null}
    />
  ) : null,

  location: page === 'kontakt' ? (
    <PageMediaEditor
      page={page}
      mediaType="contact"
      title="Kontakt-Bild"
      description="Zusätzliches Bild der Kontaktseite."
      initialMedia={media.find((item) => item.media_type === 'contact') || null}
    />
  ) : null,

  intro: page === 'dienstleistungen' ? (
    <PageMediaEditor
      page={page}
      mediaType="services"
      title="Dienstleistungen-Bild"
      description="Zusätzliches Bild der Dienstleistungsseite."
      initialMedia={media.find((item) => item.media_type === 'services') || null}
    />
  ) : null,
}}
heroEditor={
    page !== 'datenschutz' && page !== 'impressum' && page !== 'footer' ? (
      <PageMediaEditor
        page={page}
        mediaType="hero"
        title="Hero-Bild"
        description="Das Hintergrundbild dieser Seite."
        initialMedia={
          media.find((item) => item.media_type === 'hero') || null
        }
      />
    ) : undefined
  }
/>
        </div>


      </div>
    </main>
  )
}

/* =========================================================
   SEITENNAVIGATION
========================================================= */

function WebsitePagesNavigation({
  currentPage,
}: {
  currentPage: string
}) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">

        <Link
          href="/admin/website-inhalte"
          className="
            rounded-lg px-3 py-2 text-sm font-medium
            text-gray-500 transition hover:bg-gray-100
            hover:text-gray-900
          "
        >
          ← Alle Website-Inhalte
        </Link>

        <div className="hidden h-6 w-px bg-gray-200 md:block" />

        {pages.map((item) => {
          const active = item.slug === currentPage

          return (
            <Link
              key={item.slug}
              href={`/admin/website-inhalte/${item.slug}`}
              className={`
                rounded-lg px-3 py-2 text-sm font-medium
                transition
                ${
                  active
                    ? 'bg-[#1dabff] text-white'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
                }
              `}
            >
              {item.title}
            </Link>
          )
        })}
      </div>
    </div>
  )
}
