import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Clock,
  Copy,
  FileCode2,
  Guitar,
  Heading2,
  Keyboard,
  ListMusic,
  MessageSquareQuote,
  Music,
  Plus,
  Search,
  Sparkles,
  Timer
} from 'lucide-react';
import { PageBackNav } from '../components/routing/PageBackNav';
import { TabDiagramBlock } from '../components/TabDiagramBlock';
import {
  ParsedTabBlock,
  parseAsciiTabLines,
  parseCompactTabBody,
  parseCompactTabLine
} from '../lib/music/tabNotation';

export interface AuthorGuidePageProps {
  isAuthor?: boolean;
  onOpenNewSong?: () => void;
  onOpenChordDictionary?: () => void;
  onOpenScaleDictionary?: () => void;
}

interface GuideChapterMeta {
  id: string;
  number: string;
  title: string;
  keywords: string;
}

const GUIDE_CHAPTERS: GuideChapterMeta[] = [
  {
    id: 'yaml',
    number: '01',
    title: 'Cabecera YAML y metadatos',
    keywords: 'yaml frontmatter metadatos title status key tempo tuning albumId tags notes spotify youtube lrc'
  },
  {
    id: 'secciones',
    number: '02',
    title: 'Secciones de la canción',
    keywords: 'secciones markdown h2 intro estrofa estribillo puente solo coda outro estructura'
  },
  {
    id: 'acordes',
    number: '03',
    title: 'Acordes sobre sílabas y transposición',
    keywords: 'acordes corchetes silaba barra slash bajo transposicion sostenidos bemoles armonia'
  },
  {
    id: 'tablaturas',
    number: '04',
    title: 'Punteos y tablaturas híbridas',
    keywords: 'tab punteo tablatura svg audio guitarra bajo ukelele ascii compact inline hammer pull slide bend vibrato mute drop d dadgad ritmo tiempo duracion bpm compas figura negra corchea semicorchea tresillo silencio r tap cuadricula cuantizar auto-compases'
  },
  {
    id: 'interpretacion',
    number: '05',
    title: 'Notas de interpretación y dinámica',
    keywords: 'cues dinamica hablado susurrado sincopado pp mf cresc f rit corte nc blockquote chordpro'
  },
  {
    id: 'lrc-metrica',
    number: '06',
    title: 'Sincronización LRC y métrica poética',
    keywords: 'lrc timestamps tap to sync video youtube metrica silabas rima karaoke'
  },
  {
    id: 'plantilla',
    number: '07',
    title: 'Plantilla completa y atajos',
    keywords: 'plantilla ejemplo completo atajos teclado ctrl+s ctrl+b ctrl+p espacio'
  }
];

type TabExampleId =
  | 'guitar-compact'
  | 'rhythm-timed'
  | 'guitar-ascii'
  | 'bass-compact'
  | 'ukulele-compact'
  | 'inline-verse';

interface TabExampleSpec {
  id: TabExampleId;
  label: string;
  caption: string;
  source: string;
  parse: () => ParsedTabBlock | null;
  compact?: boolean;
}

const TAB_EXAMPLES: TabExampleSpec[] = [
  {
    id: 'guitar-compact',
    label: 'Guitarra (compacto)',
    caption: 'Arpegio e introducción en una sola línea dentro del Markdown.',
    source: '{tab "Intro": (6:0+3:0) 2:1-0 3:2h4p2 | (5:3+2:1) 4:2 3:0-2/4~}',
    parse: () =>
      parseCompactTabLine('{tab "Intro": (6:0+3:0) 2:1-0 3:2h4p2 | (5:3+2:1) 4:2 3:0-2/4~}', {
        id: 'guide-guitar-compact'
      })
  },
  {
    id: 'rhythm-timed',
    label: 'Ritmo, Tempo y Silencios',
    caption: 'Fija @BPM y compás en la cabecera, duraciones por nota (@1, @0.5, @0.25, @2) y silencios (r@0.5).',
    source: '{tab "Motivo con tiempo" @96 4/4: (6:0+3:0)@1 2:1@0.5-0@0.5 r@0.5 3:2@0.25h4@0.25p2@1 | (5:3+2:1)@2 4:2@1 3:0~@1}',
    parse: () =>
      parseCompactTabLine(
        '{tab "Motivo con tiempo" @96 4/4: (6:0+3:0)@1 2:1@0.5-0@0.5 r@0.5 3:2@0.25h4@0.25p2@1 | (5:3+2:1)@2 4:2@1 3:0~@1}',
        { id: 'guide-rhythm-timed' }
      )
  },
  {
    id: 'guitar-ascii',
    label: 'Guitarra (ASCII)',
    caption: 'Bloque clásico de 6 cuerdas para fraseos polifónicos largos.',
    source: [
      '```tab guitar "Motivo Estrofa"',
      'e|---0---3p0-----|---0---------|',
      'B|-----1-----1---|-----0h1-----|',
      'G|-2-----------2-|-0-------2~--|',
      'D|---------------|-------------|',
      'A|-0-------------|---2---3-----|',
      'E|---------------|-3-----------|',
      '```'
    ].join('\n'),
    parse: () =>
      parseAsciiTabLines(
        [
          'e|---0---3p0-----|---0---------|',
          'B|-----1-----1---|-----0h1-----|',
          'G|-2-----------2-|-0-------2~--|',
          'D|---------------|-------------|',
          'A|-0-------------|---2---3-----|',
          'E|---------------|-3-----------|'
        ],
        { id: 'guide-guitar-ascii', instrument: 'guitar', title: 'Motivo Estrofa' }
      )
  },
  {
    id: 'bass-compact',
    label: 'Bajo (4 cuerdas)',
    caption: 'Línea de bajo cifrada con notas simultáneas y ligados de paso.',
    source: '{tab bass "Línea de Bajo": E:0-0-3-5 | A:3-2-0 D:2h4-2 | E:3~}',
    parse: () =>
      parseCompactTabLine('{tab bass "Línea de Bajo": E:0-0-3-5 | A:3-2-0 D:2h4-2 | E:3~}', {
        id: 'guide-bass-compact'
      })
  },
  {
    id: 'ukulele-compact',
    label: 'Ukelele (GCEA)',
    caption: 'Arpegio cálido con cuerdas al aire en afinación estándar.',
    source: '{tab ukulele "Arpegio Uke": G:0 C:4 E:3 A:2-3-5p3 | (G:0+C:0+E:1+A:3)}',
    parse: () =>
      parseCompactTabLine('{tab ukulele "Arpegio Uke": G:0 C:4 E:3 A:2-3-5p3 | (G:0+C:0+E:1+A:3)}', {
        id: 'guide-ukulele-compact'
      })
  },
  {
    id: 'inline-verse',
    label: 'Adorno inline',
    caption: 'Inserta un remate breve dentro de la misma línea cantada.',
    source: '[Am]Camino hacia el [G]alba [tab: e:0-3p0 B:1] sin mirar atrás',
    compact: true,
    parse: () =>
      parseCompactTabBody('e:0-3p0 B:1', {
        id: 'guide-inline-verse',
        instrument: 'guitar',
        sourceFormat: 'inline',
        rawSource: '[tab: e:0-3p0 B:1]'
      })
  }
];

const YAML_EXAMPLE = `---
id: "luces-del-puerto"
title: "Luces del Puerto"
status: "published"
year: 2026
month: 4
genre: "Canción de Autor"
key: "Am"
tempo: 92
timeSignature: "4/4"
tuning: "Estándar (EADGBE)"
albumId: "cuaderno-de-marea"
albumTitle: "Cuaderno de Marea"
trackNumber: 3
duration: "3:42"
tags: ["acústico", "fingerpicking", "íntima"]
notes: "Arpegio suave en estrofas; abrir rasgueo en el segundo estribillo."
---`;

const SECTIONS_EXAMPLE = `## Intro
{tab "Intro": (5:0+2:1) 3:2 1:0-3p0 | (6:3+2:0) 3:0 4:2}

## Estrofa 1
[Am]Guardo la llave en el [C]fondo del bolsillo
[G]mientras la lluvia dibuja tu [Em]nombre en el cristal.

## Pre-Estribillo
[F]Y aunque el reloj se empeñe en [G]ir deprisa,

## Estribillo
[C]quedan las [G]luces del [Am]puerto encen[F]didas,
[C]como una [G]cuerda que [F]nunca se ol[G]vida.

## Puente
> Dinámica: bajar a arpegio suave (pp) antes de subir al solo.
[Dm]Solo el silencio [G]sabe esperar...

## Coda
[Am]  [F]  [C]  [G] [*rit.] [Am]`;

const CHORDS_EXAMPLE = `[Am]Ca[G/B]mino hacia el [C]puerto [Cadd9]de ma[Fmaj7]drugada
[Dm7]sin más equi[E7]paje que mi [Am]voz y esta [Am/G]guitarra.

# Solo instrumental en línea (sin letra)
[Am]  [F]  [C]  [G]

# Cambios rápidos consecutivos en una palabra
Y el [C][G/B]viento [Am]vuelve a empu[F]jar.`;

const CUES_EXAMPLE = `## Estrofa 2
[*susurrado] [Am]Si preguntas por mí al caer la [C]tarde,
[*sincopado] [G]di que salí a bus[Em]car otra verdad.
[*hablado] [*N.C.] Y no cierres la puerta todavía.

> Dinámica: entrar con arpegio en pp e ir creciendo hasta mf en el cuarto verso.
> ! Corte seco de guitarra y voz al terminar "todavía".`;

const LRC_EXAMPLE = `## Estrofa 1
[00:12.40] [Am]Guardo la llave en el [C]fondo del bolsillo
[00:18.15] [G]mientras la lluvia dibuja tu [Em]nombre en el cristal.

## Estribillo
[00:24.80] [C]Quedan las [G]luces del [Am]puerto encen[F]didas`;

const FULL_TEMPLATE = `---
id: "nueva-cancion"
title: "Título de la Canción"
status: "draft"
year: 2026
genre: "Canción de Autor"
key: "Am"
tempo: 96
timeSignature: "4/4"
tuning: "Estándar (EADGBE)"
tags: ["acústico", "composición"]
notes: "Notas de interpretación, cejilla o dinámica general."
---
## Intro
{tab "Arpegio Intro": (5:0+3:2+2:1) 1:0-3p0 | (4:2+3:2+2:1) 1:0}

## Estrofa 1
> Dinámica: arpegio suave y voz cercana (pp).
[Am]Primer verso apoyado en la [C]tónica,
[G]segundo verso que abre la ca[Em]dencia.

## Estribillo
[*cresc.] [F]Aquí sube la intensidad [G]del rasgueo
[C]hasta resolver [G/B]en el [Am]centro del tema [tab: e:0-2-3]

## Puente
> ! Corte seco antes del último estribillo.
[Dm]Respiración breve [*rit.] y regreso al [E7]pulso inicial.

## Coda
[Am]  [F]  [C]  [G]  [Am]`;

interface CopySnippetProps {
  label?: string;
  code: string;
  language?: string;
}

const CopySnippet: React.FC<CopySnippetProps> = ({ label, code, language = 'markdown' }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-code)] overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]">
        <div className="flex items-center gap-2 text-[11px] font-mono text-[var(--text-secondary)]">
          <span className="font-semibold text-[var(--text-primary)]">{label || language}</span>
          {label && (
            <>
              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              <span className="uppercase">{language}</span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:border-[var(--accent-border)] transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
              <span className="text-emerald-700 dark:text-emerald-300 font-semibold">Copiado</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copiar</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 sm:p-4 text-xs font-mono text-[var(--text-primary)] leading-relaxed whitespace-pre overflow-x-auto">
        <code>{code}</code>
      </pre>
    </div>
  );
};

export const AuthorGuidePage: React.FC<AuthorGuidePageProps> = ({
  isAuthor = false,
  onOpenNewSong,
  onOpenChordDictionary,
  onOpenScaleDictionary
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTabExampleId, setActiveTabExampleId] = useState<TabExampleId>('guitar-compact');

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchingChapterIds = useMemo(() => {
    if (!normalizedQuery) return new Set(GUIDE_CHAPTERS.map((c) => c.id));
    return new Set(
      GUIDE_CHAPTERS.filter(
        (c) =>
          c.title.toLowerCase().includes(normalizedQuery) ||
          c.keywords.toLowerCase().includes(normalizedQuery)
      ).map((c) => c.id)
    );
  }, [normalizedQuery]);

  const activeTabExample = useMemo(
    () => TAB_EXAMPLES.find((ex) => ex.id === activeTabExampleId) || TAB_EXAMPLES[0],
    [activeTabExampleId]
  );

  const activeParsedTab = useMemo(() => activeTabExample.parse(), [activeTabExample]);

  const scrollToChapter = (id: string) => {
    const el = document.getElementById(`guia-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="max-w-[1240px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 animate-fade-in text-[var(--text-primary)]">
      {/* Top Bar with Back Navigation & Contextual Links */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6 pb-4 border-b border-[var(--border-subtle)]">
        <PageBackNav />

        <div className="flex flex-wrap items-center gap-2">
          {onOpenChordDictionary && (
            <button
              type="button"
              onClick={onOpenChordDictionary}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
            >
              <Guitar className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Diccionario de Acordes</span>
            </button>
          )}
          {onOpenScaleDictionary && (
            <button
              type="button"
              onClick={onOpenScaleDictionary}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
            >
              <Music className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Diccionario de Escalas</span>
            </button>
          )}
          {isAuthor && onOpenNewSong && (
            <button
              type="button"
              onClick={onOpenNewSong}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] transition-colors cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nueva Canción</span>
            </button>
          )}
        </div>
      </div>

      {/* Editorial Page Header */}
      <header className="mb-8 space-y-3">
        <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-[var(--accent-primary)] font-semibold">
          <BookOpen className="w-3.5 h-3.5" />
          <span>Guía rápida del autor · Markdown · Acordes · Tablatura</span>
        </div>

        <h1 className="font-serif text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)]">
          Cómo codificar una canción
        </h1>

        <p className="text-sm sm:text-base text-[var(--text-secondary)] max-w-3xl leading-relaxed">
          Referencia práctica del formato Markdown del cancionero: metadatos YAML, estructura por secciones,
          acordes sobre sílabas, punteos vectoriales para guitarra, bajo o ukelele, indicaciones dinámicas y
          sincronización LRC para Atril, HTML y PDF.
        </p>

        {/* Quick Search / Filter Bar */}
        <div className="pt-2 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar sintaxis (ej: hammer, yaml, lrc, bajo, hablado)..."
              aria-label="Filtrar secciones de la guía de codificación"
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--accent-primary)] focus:outline-none text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>
          {normalizedQuery && (
            <p className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
              {matchingChapterIds.size} de {GUIDE_CHAPTERS.length} capítulos coinciden
            </p>
          )}
        </div>
      </header>

      {/* Mobile Horizontal Quick-Jump Strip */}
      <nav
        aria-label="Índice rápido"
        className="lg:hidden mb-6 flex items-center gap-2 overflow-x-auto pb-2 border-b border-[var(--border-subtle)]"
      >
        {GUIDE_CHAPTERS.map((chap) => {
          const isMatch = matchingChapterIds.has(chap.id);
          return (
            <button
              key={chap.id}
              type="button"
              onClick={() => scrollToChapter(chap.id)}
              className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                isMatch
                  ? 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-border)]'
                  : 'bg-[var(--bg-surface-subtle)] border-transparent text-[var(--text-muted)] opacity-55'
              }`}
            >
              <span className="font-mono text-[10px] text-[var(--accent-primary)] mr-1.5 tabular-nums">
                {chap.number}
              </span>
              {chap.title}
            </button>
          );
        })}
      </nav>

      {/* Main 2-Column Editorial Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-8 items-start">
        {/* Sticky Sidebar Index (Desktop) */}
        <aside className="hidden lg:block sticky top-24 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
          <p className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
            Contenido de la guía
          </p>
          <nav aria-label="Capítulos de referencia" className="space-y-1">
            {GUIDE_CHAPTERS.map((chap) => {
              const isMatch = matchingChapterIds.has(chap.id);
              return (
                <button
                  key={chap.id}
                  type="button"
                  onClick={() => scrollToChapter(chap.id)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-xs flex items-start gap-2 transition-colors cursor-pointer ${
                    isMatch
                      ? 'text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:bg-[var(--bg-hover)]'
                      : 'text-[var(--text-muted)] opacity-45'
                  }`}
                >
                  <span className="font-mono text-[11px] text-[var(--accent-primary)] font-semibold tabular-nums shrink-0 mt-0.5">
                    {chap.number}
                  </span>
                  <span className="leading-snug">{chap.title}</span>
                </button>
              );
            })}
          </nav>

          <div className="pt-3 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] leading-relaxed">
            Todos los archivos se guardan como texto plano en{' '}
            <code className="font-mono text-[var(--text-primary)]">songs/&lt;id&gt;.md</code>.
          </div>
        </aside>

        {/* Reference Chapters */}
        <div className="space-y-8 min-w-0">
          {/* CHAPTER 1: YAML FRONTMATTER */}
          <section
            id="guia-yaml"
            className={`scroll-mt-24 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-7 space-y-5 transition-opacity ${
              matchingChapterIds.has('yaml') ? 'opacity-100' : 'opacity-45'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <FileCode2 className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  01 · Encabezado del archivo .md
                </p>
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                  Cabecera YAML y metadatos
                </h2>
              </div>
            </div>

            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Cada canción empieza entre dos líneas <code className="font-mono bg-[var(--bg-code)] px-1.5 py-0.5 rounded">---</code> con sus datos musicales y editoriales. Al usar el editor visual, esta cabecera se genera sola; si editas el archivo a mano o en tu repositorio Git, respeta estas claves.
            </p>

            <CopySnippet label="Ejemplo de cabecera YAML" language="yaml" code={YAML_EXAMPLE} />

            <div className="overflow-x-auto border border-[var(--border-subtle)] rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)] font-mono uppercase tracking-wider text-[10px]">
                    <th className="py-2.5 px-3">Clave YAML</th>
                    <th className="py-2.5 px-3">Uso y formato</th>
                    <th className="py-2.5 px-3">Ejemplo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-[var(--text-secondary)]">
                  <tr>
                    <td className="py-2.5 px-3 font-mono font-semibold text-[var(--text-primary)]">id / title</td>
                    <td className="py-2.5 px-3">Slug único del archivo y título visible.</td>
                    <td className="py-2.5 px-3 font-mono">"luces-del-puerto"</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-mono font-semibold text-[var(--text-primary)]">status</td>
                    <td className="py-2.5 px-3">
                      Visibilidad: <code className="font-mono">published</code> (publicada con código en plataforma comercial),{' '}
                      <code className="font-mono">private</code> (inédita, visible públicamente) o{' '}
                      <code className="font-mono">draft</code> (borrador privado, solo autor).
                    </td>
                    <td className="py-2.5 px-3 font-mono">"published"</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-mono font-semibold text-[var(--text-primary)]">key / tempo / timeSignature</td>
                    <td className="py-2.5 px-3">Tonalidad base (para transponer), BPM numérico y compás.</td>
                    <td className="py-2.5 px-3 font-mono">Am · 92 · "4/4"</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-mono font-semibold text-[var(--text-primary)]">tuning</td>
                    <td className="py-2.5 px-3">
                      Afinación. Si incluye <code className="font-mono">Drop D</code>,{' '}
                      <code className="font-mono">DADGAD</code>, <code className="font-mono">Eb</code> o{' '}
                      <code className="font-mono">Low-G</code>, las tablaturas ajustan su audio y cuerdas automáticamente.
                    </td>
                    <td className="py-2.5 px-3 font-mono">"Drop D (DADGBE)"</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-mono font-semibold text-[var(--text-primary)]">albumId / trackNumber</td>
                    <td className="py-2.5 px-3">Vincula la canción a un álbum y fija su orden en el cancionero.</td>
                    <td className="py-2.5 px-3 font-mono">trackNumber: 3</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-mono font-semibold text-[var(--text-primary)]">tags / notes</td>
                    <td className="py-2.5 px-3">Lista de etiquetas y notas generales impresas al inicio de la hoja.</td>
                    <td className="py-2.5 px-3 font-mono">["acústico", "íntima"]</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-mono font-semibold text-[var(--text-primary)]">spotifyUrl / youtubeUrl / audioUrl</td>
                    <td className="py-2.5 px-3">Enlaces de escucha o pista de audio para sincronizar LRC.</td>
                    <td className="py-2.5 px-3 font-mono">"https://..."</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* CHAPTER 2: SECTIONS */}
          <section
            id="guia-secciones"
            className={`scroll-mt-24 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-7 space-y-5 transition-opacity ${
              matchingChapterIds.has('secciones') ? 'opacity-100' : 'opacity-45'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Heading2 className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  02 · Arquitectura del texto
                </p>
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                  Secciones de la canción
                </h2>
              </div>
            </div>

            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Usa encabezados Markdown de nivel 2 (<code className="font-mono bg-[var(--bg-code)] px-1.5 py-0.5 rounded">## Nombre</code>) para dividir cada parte. El visor Atril, el HTML imprimible, el PDF y el analizador métrico agrupan automáticamente las estrofas y excluyen estos encabezados del conteo de sílabas.
            </p>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
              {[
                '## Intro',
                '## Estrofa 1',
                '## Pre-Estribillo',
                '## Estribillo',
                '## Puente',
                '## Solo',
                '## Interludio',
                '## Coda / Outro'
              ].map((sec) => (
                <div
                  key={sec}
                  className="px-3 py-2 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
                >
                  {sec}
                </div>
              ))}
            </div>

            <CopySnippet label="Estructura de canción típica" code={SECTIONS_EXAMPLE} />
          </section>

          {/* CHAPTER 3: CHORDS */}
          <section
            id="guia-acordes"
            className={`scroll-mt-24 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-7 space-y-5 transition-opacity ${
              matchingChapterIds.has('acordes') ? 'opacity-100' : 'opacity-45'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Music className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  03 · Armonía sobre el verso
                </p>
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                  Acordes sobre sílabas y transposición
                </h2>
              </div>
            </div>

            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Encierra cada acorde entre corchetes justo antes de la sílaba o letra donde cambia la armonía:{' '}
              <code className="font-mono bg-[var(--bg-code)] px-1.5 py-0.5 rounded">[Acorde]sílaba</code>.
              El sistema extrae automáticamente los diagramas interactivos de guitarra, evita colisiones entre acordes cercanos y los transpone en tiempo real junto con los punteos.
            </p>

            <CopySnippet label="Colocación, bajos invertidos y compases instrumentales" code={CHORDS_EXAMPLE} />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-1">
                <p className="font-semibold text-[var(--text-primary)]">Notación anglosajona</p>
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  Usa <code className="font-mono">C D E F G A B</code> con alteraciones{' '}
                  <code className="font-mono">#</code> o <code className="font-mono">b</code> y sufijos como{' '}
                  <code className="font-mono">m</code>, <code className="font-mono">7</code>,{' '}
                  <code className="font-mono">maj7</code>, <code className="font-mono">sus4</code>,{' '}
                  <code className="font-mono">add9</code> o <code className="font-mono">m7b5</code>.
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-1">
                <p className="font-semibold text-[var(--text-primary)]">Bajos invertidos (Slash)</p>
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  Escribe <code className="font-mono">[G/B]</code> o <code className="font-mono">[Am/G]</code>. Al subir o bajar semitonos, tanto la fundamental como la nota del bajo se transponen juntas.
                </p>
              </div>
              <div className="p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-1">
                <p className="font-semibold text-[var(--text-primary)]">Sostenidos (#) y Bemoles (b)</p>
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  Desde la barra del editor o el Atril puedes alternar en un clic entre escritura en sostenidos o en bemoles sin cambiar la altura sonora.
                </p>
              </div>
            </div>
          </section>

          {/* CHAPTER 4: HYBRID TABLATURE */}
          <section
            id="guia-tablaturas"
            className={`scroll-mt-24 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-7 space-y-6 transition-opacity ${
              matchingChapterIds.has('tablaturas') ? 'opacity-100' : 'opacity-45'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Guitar className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  04 · Cifrado de cuerda-traste y bloques ASCII
                </p>
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                  Punteos y tablaturas híbridas (SVG + Audio)
                </h2>
              </div>
            </div>

            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Puedes escribir arreglos con <strong>cuerda:traste compacto</strong> en una línea, con <strong>adorno inline</strong> en medio de un verso o con un <strong>bloque ASCII clásico</strong>. Todos se dibujan como tablatura vectorial nítida en HTML y PDF, permiten escuchar el punteo con síntesis acústica y se transponen con los acordes.
            </p>

            {/* Interactive Live Tab Preview */}
            <div className="rounded-xl border border-[var(--border-medium)] bg-[var(--bg-surface-subtle)] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-mono uppercase tracking-wider text-[var(--text-secondary)] font-semibold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>Vista previa interactiva en vivo</span>
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {TAB_EXAMPLES.map((ex) => (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() => setActiveTabExampleId(ex.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer border ${
                        activeTabExampleId === ex.id
                          ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-semibold'
                          : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--accent-border)]'
                      }`}
                    >
                      {ex.label}
                    </button>
                  ))}
                </div>
              </div>

              <p className="text-xs text-[var(--text-secondary)]">{activeTabExample.caption}</p>

              <CopySnippet
                label={`Código Markdown · ${activeTabExample.label}`}
                code={activeTabExample.source}
              />

              {activeParsedTab && (
                <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-3">
                  <p className="text-[11px] font-mono text-[var(--text-muted)] mb-1">
                    Resultado renderizado (haz clic en «Oír punteo»):
                  </p>
                  <TabDiagramBlock
                    tab={activeParsedTab}
                    tempo={92}
                    compact={activeTabExample.compact}
                  />
                </div>
              )}
            </div>

            {/* 3 Formats summary */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-1.5">
                <p className="font-semibold text-[var(--text-primary)]">1. Bloque compacto</p>
                <code className="block font-mono text-[11px] bg-[var(--bg-code)] p-2 rounded border border-[var(--border-subtle)] overflow-x-auto">
                  {'{tab "Intro": e:0-2-3 B:1}'}
                </code>
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  Acepta también <code className="font-mono">{'{punteo ...}'}</code> y prefijo de instrumento:{' '}
                  <code className="font-mono">{'{tab bass ...}'}</code> o{' '}
                  <code className="font-mono">{'{tab ukulele ...}'}</code>.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-1.5">
                <p className="font-semibold text-[var(--text-primary)]">2. Adorno en línea</p>
                <code className="block font-mono text-[11px] bg-[var(--bg-code)] p-2 rounded border border-[var(--border-subtle)] overflow-x-auto">
                  {'verso [tab: 1:0-3p0 2:1]'}
                </code>
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  Se inserta en medio de una línea cantada como una cápsula SVG compacta. Se omite al exportar a LRC o medir sílabas.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-1.5">
                <p className="font-semibold text-[var(--text-primary)]">3. Bloque ASCII clásico</p>
                <code className="block font-mono text-[11px] bg-[var(--bg-code)] p-2 rounded border border-[var(--border-subtle)] overflow-x-auto">
                  {'```tab "Solo"\ne|--0--2--3--|\n```'}
                </code>
                <p className="text-[var(--text-secondary)] leading-relaxed">
                  Compatible además con bloques ChordPro{' '}
                  <code className="font-mono">{'{start_of_tab}'}</code> / <code className="font-mono">{'{eot}'}</code>.
                </p>
              </div>
            </div>

            {/* String Mapping & Techniques Tables */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="overflow-x-auto border border-[var(--border-subtle)] rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)] font-mono uppercase tracking-wider text-[10px]">
                      <th className="py-2.5 px-3">Instrumento</th>
                      <th className="py-2.5 px-3">Cuerdas (aguda → grave)</th>
                      <th className="py-2.5 px-3">Afinaciones auto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <tr>
                      <td className="py-2.5 px-3 font-semibold text-[var(--text-primary)]">Guitarra (6)</td>
                      <td className="py-2.5 px-3 font-mono">
                        <span className="text-[var(--text-primary)]">e / 1</span>, B / 2, G / 3, D / 4, A / 5,{' '}
                        <span className="text-[var(--text-primary)]">E / 6</span>
                      </td>
                      <td className="py-2.5 px-3">Estándar, Drop D, DADGAD, Eb</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-semibold text-[var(--text-primary)]">Bajo (4)</td>
                      <td className="py-2.5 px-3 font-mono">G / 1, D / 2, A / 3, E / 4</td>
                      <td className="py-2.5 px-3">Estándar, Drop D</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-semibold text-[var(--text-primary)]">Ukelele (4)</td>
                      <td className="py-2.5 px-3 font-mono">A / 1, E / 2, C / 3, G / 4</td>
                      <td className="py-2.5 px-3">Estándar GCEA, Low-G</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto border border-[var(--border-subtle)] rounded-xl">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)] font-mono uppercase tracking-wider text-[10px]">
                      <th className="py-2.5 px-3">Símbolo</th>
                      <th className="py-2.5 px-3">Significado</th>
                      <th className="py-2.5 px-3">Ejemplo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] text-[var(--text-secondary)]">
                    <tr>
                      <td className="py-2 px-3 font-mono font-bold text-[var(--accent-primary)]">h / p</td>
                      <td className="py-2 px-3">Ligado ascendente (hammer-on) y descendente (pull-off)</td>
                      <td className="py-2 px-3 font-mono">3:2h4p2</td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3 font-mono font-bold text-[var(--accent-primary)]">/  \</td>
                      <td className="py-2 px-3">Arrastre (slide) ascendente o descendente</td>
                      <td className="py-2 px-3 font-mono">2:3/5  3:4\2</td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3 font-mono font-bold text-[var(--accent-primary)]">~  b  x</td>
                      <td className="py-2 px-3">Vibrato, bend (estirado) y nota muteada / percusiva</td>
                      <td className="py-2 px-3 font-mono">1:7~  2:8b10  3:x</td>
                    </tr>
                    <tr>
                      <td className="py-2 px-3 font-mono font-bold text-[var(--accent-primary)]">( + )  |  -</td>
                      <td className="py-2 px-3">Notas simultáneas, barra de compás y pausa rítmica</td>
                      <td className="py-2 px-3 font-mono">(5:3+2:1) | 1:0--3</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Rhythm, Tempo, Time Signature & Interactive Timing Tools */}
            <div className="rounded-xl border border-[var(--border-medium)] bg-[var(--bg-surface-subtle)] p-4 sm:p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                <h3 className="font-serif font-bold text-base text-[var(--text-primary)]">
                  Cómo determinar el tiempo, ritmo y compás de la tablatura
                </h3>
              </div>

              <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                Cada paso de la tablatura admite duración exacta en <strong>tiempos de negra</strong>, silencios explícitos y cabecera opcional de <strong>tempo (@BPM)</strong> y <strong>compás</strong>. El motor dibuja las figuras rítmicas (redonda, blanca, negra, corchea, semicorchea, puntillos y tresillos) debajo del diagrama SVG y reproduce el fraseo con precisión al pulsar «Oír punteo».
              </p>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Markdown Timing Syntax */}
                <div className="p-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2.5 text-xs">
                  <p className="font-semibold text-[var(--text-primary)]">
                    A. Codificación de tiempos en el texto Markdown
                  </p>
                  <ul className="space-y-1.5 text-[var(--text-secondary)] leading-relaxed list-disc pl-4">
                    <li>
                      <strong>Cabecera de pulso y compás (opcional):</strong> añade <code className="font-mono text-[var(--text-primary)]">@BPM</code> y el compás tras el instrumento o título:{' '}
                      <code className="font-mono text-[var(--text-primary)]">{'{tab "Intro" @96 4/4: ...}'}</code> o{' '}
                      <code className="font-mono text-[var(--text-primary)]">{'```tab guitar "Solo" @110 3/4'}</code>. Si se omiten, usa el tempo y compás de la canción.
                    </li>
                    <li>
                      <strong>Duración por nota o acorde (<code className="font-mono">@tiempos</code>):</strong> si no se indica, vale <code className="font-mono">0.5</code> (corchea ♪). Añade <code className="font-mono">@1</code> (negra ♩), <code className="font-mono">@0.25</code> (semicorchea ♬), <code className="font-mono">@0.33</code> (tresillo), <code className="font-mono">@0.75</code> (corchea con puntillo), <code className="font-mono">@1.5</code> (negra con puntillo), <code className="font-mono">@2</code> (blanca), <code className="font-mono">@3</code> o <code className="font-mono">@4</code> (redonda). En notas simultáneas se escribe al final: <code className="font-mono">(5:3+2:1)@2</code>.
                    </li>
                    <li>
                      <strong>Silencios y ligados con tiempo:</strong> usa <code className="font-mono">r</code> (0.5t) o <code className="font-mono">r@1</code> / <code className="font-mono">r@0.25</code> para silencios explícitos, o <code className="font-mono">3:2@0.25h4@0.25p2@1</code> en ligados. En bloques <strong>ASCII</strong>, el número de guiones <code className="font-mono">-</code> entre notas estima la figura (1 paso = semicorchea, 2 = corchea, 4 = negra, 6 = negra con puntillo, 8+ = blanca).
                    </li>
                  </ul>
                </div>

                {/* Interactive Editor Rhythm Tools */}
                <div className="p-3.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2.5 text-xs">
                  <p className="font-semibold text-[var(--text-primary)]">
                    B. Herramientas «Tiempos, Tempo y Compás» en el editor
                  </p>
                  <p className="text-[var(--text-secondary)] leading-relaxed">
                    Disponibles tanto en <strong>«+ Punteo / Tab»</strong> como en <strong>«Solo/Arpegio de Audio»</strong>:
                  </p>
                  <ol className="space-y-1.5 text-[var(--text-secondary)] leading-relaxed list-decimal pl-4">
                    <li>
                      <strong>Fijar BPM y compás:</strong> escribe el BPM, pulsa <strong>Tap BPM</strong> al ritmo o usa <strong>Detectar BPM</strong> (desde el audio en el transcriptor). Elige el compás (<code className="font-mono">4/4</code>, <code className="font-mono">3/4</code>, <code className="font-mono">2/4</code>, <code className="font-mono">6/8</code>, <code className="font-mono">12/8</code>) y marca <strong>«Fijar BPM/compás en punteo»</strong> si quieres estamparlos en la cabecera.
                    </li>
                    <li>
                      <strong>Cuadrícula y Auto-compases:</strong> cuantiza toda la frase a <strong>Libre</strong>, <strong>Corcheas (1/8)</strong>, <strong>Semicorcheas (1/16)</strong> o <strong>Tresillos</strong>, y pulsa <strong>| Auto-compases</strong> para repartir las barras divisorias automáticamente.
                    </li>
                    <li>
                      <strong>Marcar tiempos al vuelo:</strong> pulsa <strong>«Marcar tiempos al vuelo»</strong> y presiona la barra <kbd className="font-mono px-1 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">Espacio</kbd> en cada nota (puedes activar <strong>Pulso guía</strong> u <strong>Oír corte</strong>) para capturar el ritmo real; confirma con <kbd className="font-mono px-1 py-0.5 rounded bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]">Enter</kbd> o <strong>Aplicar</strong>.
                    </li>
                    <li>
                      <strong>Edición paso a paso:</strong> haz clic en cualquier chip de la línea de pasos para cambiar su figura rítmica (<code className="font-mono">4t</code> a <code className="font-mono">¼t</code>), insertar un <strong>Silencio</strong>, añadir un <strong>| Compás</strong> o borrar el paso.
                    </li>
                  </ol>
                </div>
              </div>
            </div>

            <p className="text-xs text-[var(--text-muted)]">
              Consejo: distingue <code className="font-mono text-[var(--text-primary)]">e</code> (1.ª cuerda aguda) de{' '}
              <code className="font-mono text-[var(--text-primary)]">E</code> (6.ª cuerda grave), o usa directamente números del{' '}
              <code className="font-mono text-[var(--text-primary)]">1</code> al{' '}
              <code className="font-mono text-[var(--text-primary)]">6</code> para no dudar nunca. En el editor tienes tanto <strong>«+ Punteo / Tab»</strong> para armarlo sobre el diapasón como <strong>«Solo/Arpegio de Audio»</strong> (o desde el Estudio de Audio con un bucle A-B o stem) para transcribir frases de guitarra directamente desde un archivo de audio.
            </p>
          </section>

          {/* CHAPTER 5: PERFORMANCE CUES */}
          <section
            id="guia-interpretacion"
            className={`scroll-mt-24 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-7 space-y-5 transition-opacity ${
              matchingChapterIds.has('interpretacion') ? 'opacity-100' : 'opacity-45'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <MessageSquareQuote className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  05 · Expresión en directo
                </p>
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                  Notas de interpretación y dinámica
                </h2>
              </div>
            </div>

            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Añade acotaciones escénicas y matices musicales sin ensuciar la letra ni romper la exportación a LRC. Existen dos formatos complementarios: etiquetas puntuales dentro del verso (<code className="font-mono bg-[var(--bg-code)] px-1.5 py-0.5 rounded">[*nota]</code>) y bloques de indicación entre versos (<code className="font-mono bg-[var(--bg-code)] px-1.5 py-0.5 rounded">&gt; nota</code>).
            </p>

            <CopySnippet label="Indicaciones inline, dinámicas y cortes secos" code={CUES_EXAMPLE} />

            <div className="overflow-x-auto border border-[var(--border-subtle)] rounded-xl">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[var(--bg-surface-subtle)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)] font-mono uppercase tracking-wider text-[10px]">
                    <th className="py-2.5 px-3">Sintaxis</th>
                    <th className="py-2.5 px-3">Categoría</th>
                    <th className="py-2.5 px-3">Efecto en Atril y PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-[var(--text-secondary)]">
                  <tr>
                    <td className="py-2 px-3 font-mono text-[var(--text-primary)]">[*hablado] · [*susurrado]</td>
                    <td className="py-2 px-3">Voz</td>
                    <td className="py-2 px-3">Etiqueta discreta sobre el verso indicado.</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-mono text-[var(--text-primary)]">[*pp] · [*mf] · [*cresc.] · [*f]</td>
                    <td className="py-2 px-3">Dinámica</td>
                    <td className="py-2 px-3">Marca cambios puntuales de volumen o intensidad.</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-mono text-[var(--text-primary)]">[*sincopado] · [*rit.] · [*a tempo]</td>
                    <td className="py-2 px-3">Ritmo</td>
                    <td className="py-2 px-3">Señala anticipación rítmica, frenada o retorno al pulso.</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-mono text-[var(--text-primary)]">[*corte] · [*N.C.]</td>
                    <td className="py-2 px-3">Estructura</td>
                    <td className="py-2 px-3">Parada seca de banda o compás sin acorde (No Chord).</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-mono text-[var(--text-primary)]">&gt; Dinámica: texto (o {'{c: texto}'})</td>
                    <td className="py-2 px-3">Nota de sección</td>
                    <td className="py-2 px-3">Línea cursiva de indicación debajo o encima de la estrofa.</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-mono text-[var(--text-primary)]">&gt; ! Alerta (o {'{cb: texto}'})</td>
                    <td className="py-2 px-3">Caja destacada</td>
                    <td className="py-2 px-3">Recuadro de atención rápida para entradas, cambios o cortes clave.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* CHAPTER 6: LRC & POETIC METRICS */}
          <section
            id="guia-lrc-metrica"
            className={`scroll-mt-24 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-7 space-y-5 transition-opacity ${
              matchingChapterIds.has('lrc-metrica') ? 'opacity-100' : 'opacity-45'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Timer className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  06 · Tiempo y verso
                </p>
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                  Sincronización LRC y métrica poética
                </h2>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm text-[var(--text-secondary)]">
              <div className="space-y-2">
                <h3 className="font-serif font-bold text-base text-[var(--text-primary)]">
                  Tiempos LRC y Tap-to-Sync
                </h3>
                <p className="leading-relaxed text-xs sm:text-sm">
                  Para habilitar el modo karaoke, el reproductor sincronizado y el exportador de vídeo para YouTube, carga tu maqueta en el editor y abre el <strong>Asistente Tap-to-Sync</strong> (o escribe marcas <code className="font-mono bg-[var(--bg-code)] px-1 rounded">[mm:ss.xx]</code> en la pestaña <code className="font-mono">sync.lrc</code>).
                </p>
                <ul className="space-y-1 text-xs font-mono text-[var(--text-secondary)] pt-1">
                  <li><span className="text-[var(--accent-primary)] font-bold">Espacio</span> · Sellar verso actual y avanzar</li>
                  <li><span className="text-[var(--accent-primary)] font-bold">1 – 6</span> · Insertar acorde sugerido mientras sellas</li>
                  <li><span className="text-[var(--accent-primary)] font-bold">A / P / ⌫</span> · Atrás 3 s / Pausar / Deshacer último sello</li>
                </ul>
              </div>

              <div className="space-y-2">
                <h3 className="font-serif font-bold text-base text-[var(--text-primary)]">
                  Métrica, sílabas y rima automáticas
                </h3>
                <p className="leading-relaxed text-xs sm:text-sm">
                  El analizador poético calcula sílabas métricas (con sinalefa y ley del acento final) y detecta rimas asonantes y consonantes. Ignora automáticamente encabezados <code className="font-mono">##</code>, acordes <code className="font-mono">[Am]</code>, notas <code className="font-mono">[*...]</code> y todos los bloques o adornos <code className="font-mono">{'{tab}'}</code> / <code className="font-mono">[tab:]</code>.
                </p>
              </div>
            </div>

            <CopySnippet label="Ejemplo de formato LRC sincronizado" language="lrc" code={LRC_EXAMPLE} />
          </section>

          {/* CHAPTER 7: FULL TEMPLATE & SHORTCUTS */}
          <section
            id="guia-plantilla"
            className={`scroll-mt-24 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-7 space-y-5 transition-opacity ${
              matchingChapterIds.has('plantilla') ? 'opacity-100' : 'opacity-45'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <ListMusic className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
              <div>
                <p className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  07 · Hoja de ruta rápida
                </p>
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)]">
                  Plantilla completa y atajos del estudio
                </h2>
              </div>
            </div>

            <CopySnippet
              label="Plantilla completa lista para pegar en songs/nueva-cancion.md"
              code={FULL_TEMPLATE}
            />

            <div className="pt-2">
              <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] mb-3">
                <Keyboard className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                <span>Atajos rápidos del Editor de Canciones</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                {[
                  { keys: 'Ctrl + S', desc: 'Guardar canción (local y Git)' },
                  { keys: 'Ctrl + B', desc: 'Alternar vista dividida Atril' },
                  { keys: 'Ctrl + P', desc: 'Exportar hoja en PDF imprimible' },
                  { keys: 'Espacio', desc: 'Reproducir o pausar maqueta' },
                  { keys: '?', desc: 'Ver atajos globales del sitio' },
                  { keys: 'Esc', desc: 'Cerrar menús y diálogos' }
                ].map((item) => (
                  <div
                    key={item.keys}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]"
                  >
                    <span className="text-[var(--text-secondary)]">{item.desc}</span>
                    <kbd className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono text-[11px] font-bold text-[var(--text-primary)] shrink-0">
                      {item.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
