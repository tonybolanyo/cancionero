import {
  compareDocNames,
  extractDocMetadata,
  normalizeDocSlug,
  type DocNavLink,
  type FundamentosDocSummary
} from './fundamentosMeta';

export interface FundamentosDocEntry extends FundamentosDocSummary {
  markdown: string;
  prev?: DocNavLink;
  next?: DocNavLink;
}

const rawDocModules = import.meta.glob<string>('../../../doc/fundamentos/*.md', {
  query: '?raw',
  import: 'default',
  eager: true
});

let cachedEntries: FundamentosDocEntry[] | null = null;

function buildDocsCatalog(): FundamentosDocEntry[] {
  const rawList = Object.entries(rawDocModules)
    .map(([filePath, markdown]) => {
      const filename = filePath.split('/').pop() || 'README.md';
      return { filename, markdown };
    })
    .sort((a, b) => compareDocNames(a.filename, b.filename));

  const summaries: FundamentosDocEntry[] = rawList.map(({ filename, markdown }) => ({
    ...extractDocMetadata(markdown, filename),
    markdown
  }));

  for (let i = 0; i < summaries.length; i++) {
    const prevItem = i > 0 ? summaries[i - 1] : undefined;
    const nextItem = i < summaries.length - 1 ? summaries[i + 1] : undefined;
    if (prevItem) {
      summaries[i].prev = {
        slug: prevItem.slug,
        title: prevItem.title,
        shortTitle: prevItem.shortTitle
      };
    }
    if (nextItem) {
      summaries[i].next = {
        slug: nextItem.slug,
        title: nextItem.title,
        shortTitle: nextItem.shortTitle
      };
    }
  }

  return summaries;
}

export function getAllFundamentosDocs(): FundamentosDocEntry[] {
  if (!cachedEntries) {
    cachedEntries = buildDocsCatalog();
  }
  return cachedEntries;
}

export function getFundamentosDocBySlug(rawSlug?: string | null): FundamentosDocEntry | undefined {
  const docs = getAllFundamentosDocs();
  const cleanSlug = normalizeDocSlug(rawSlug);
  return docs.find((d) => d.slug === cleanSlug) || (cleanSlug === '' ? docs[0] : undefined);
}
