import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  parsePathToRoute,
  parseHashToRoute,
  routeToPath
} from '../src/context/NavigationContext';
import {
  compareDocNames,
  extractDocMetadata,
  getDocRoutePath,
  normalizeDocSlug,
  rewriteDocHref
} from '../src/lib/docs/fundamentosMeta';
import { renderFundamentosMarkdownToHtml } from '../src/lib/docs/markdownHtml';

const docsDir = path.resolve(process.cwd(), 'doc', 'fundamentos');

describe('Fundamentos MIR & DSP documentation integration', () => {
  it('parses and serializes public documentation routes cleanly', () => {
    assert.deepEqual(parsePathToRoute('/cancionero/fundamentos/', '/cancionero/'), {
      name: 'docs'
    });
    assert.deepEqual(parsePathToRoute('/cancionero/fundamentos/README.md', '/cancionero/'), {
      name: 'docs'
    });
    assert.deepEqual(
      parsePathToRoute('/cancionero/fundamentos/01-arquitectura-dsp-y-senal/', '/cancionero/'),
      { name: 'docs', slug: '01-arquitectura-dsp-y-senal' }
    );
    assert.deepEqual(
      parsePathToRoute(
        '/cancionero/fundamentos/01-arquitectura-dsp-y-senal/#6-puntos-fuertes-debilidades-y-opciones-de-mejora',
        '/cancionero/'
      ),
      { name: 'docs', slug: '01-arquitectura-dsp-y-senal' }
    );
    assert.deepEqual(parseHashToRoute('#/fundamentos/glosario'), {
      name: 'docs',
      slug: 'glosario'
    });

    assert.equal(routeToPath({ name: 'docs' }, '/cancionero/'), '/cancionero/fundamentos/');
    assert.equal(
      routeToPath({ name: 'docs', slug: 'glosario' }, '/cancionero/'),
      '/cancionero/fundamentos/glosario/'
    );
    assert.equal(
      getDocRoutePath('02-deteccion-tempo-bpm-y-pulso.md', '/cancionero/', 'algo'),
      '/cancionero/fundamentos/02-deteccion-tempo-bpm-y-pulso/#algo'
    );
  });

  it('normalizes slugs, sorts chapters deterministically, and rewrites internal .md links', () => {
    assert.equal(normalizeDocSlug('README.md'), '');
    assert.equal(normalizeDocSlug('./03-cromagramas-y-deteccion-tonalidad.md'), '03-cromagramas-y-deteccion-tonalidad');

    const sorted = ['glosario.md', '02-deteccion-tempo-bpm-y-pulso.md', 'README.md', '01-arquitectura-dsp-y-senal.md'].sort(
      compareDocNames
    );
    assert.deepEqual(sorted, [
      'README.md',
      '01-arquitectura-dsp-y-senal.md',
      '02-deteccion-tempo-bpm-y-pulso.md',
      'glosario.md'
    ]);

    const internal = rewriteDocHref('01-arquitectura-dsp-y-senal.md#6-puntos', '/cancionero/');
    assert.equal(internal.isInternalDoc, true);
    assert.equal(internal.slug, '01-arquitectura-dsp-y-senal');
    assert.equal(internal.href, '/cancionero/fundamentos/01-arquitectura-dsp-y-senal/#6-puntos');

    const external = rewriteDocHref('https://essentia.upf.edu/', '/cancionero/');
    assert.equal(external.isExternal, true);
    assert.equal(external.isInternalDoc, false);
  });

  it('renders all 10 single-source markdown files to HTML with valid internal anchors & math/mermaid', () => {
    const filenames = fs
      .readdirSync(docsDir)
      .filter((f) => f.endsWith('.md'))
      .sort(compareDocNames);

    assert.equal(filenames.length, 10);

    const renderedBySlug = new Map<string, { html: string; ids: Set<string> }>();
    for (const filename of filenames) {
      const md = fs.readFileSync(path.join(docsDir, filename), 'utf-8');
      const meta = extractDocMetadata(md, filename);
      assert.ok(meta.title.length > 5);
      assert.ok(meta.description.length > 20);

      const html = renderFundamentosMarkdownToHtml(md, {
        baseUrl: '/cancionero/',
        omitFirstH1: true
      });
      assert.ok(html.length > 500);
      assert.equal(/<h1>/i.test(html), false, `${filename} should omit duplicate H1`);

      const ids = new Set<string>();
      for (const match of html.matchAll(/<h[2-6][^>]*\sid="([^"]+)"/g)) {
        ids.add(match[1]);
      }
      renderedBySlug.set(meta.slug, { html, ids });
    }

    // Verify README renders Mermaid figure and KaTeX HTML
    const readme = renderedBySlug.get('');
    assert.ok(readme);
    assert.ok(readme.html.includes('class="doc-mermaid-figure"'));
    assert.ok(readme.html.includes('<pre class="mermaid">'));

    // Verify Chapter 1 internal anchor link matches actual heading ID
    const ch1 = renderedBySlug.get('01-arquitectura-dsp-y-senal');
    assert.ok(ch1);
    assert.ok(ch1.html.includes('katex'));
    assert.ok(ch1.ids.has('6-puntos-fuertes-debilidades-y-opciones-de-mejora'));
    assert.ok(ch1.html.includes('href="#6-puntos-fuertes-debilidades-y-opciones-de-mejora"'));
  });

  it('exposes documentation link publicly in Footer and un-gated route in AppRouter', () => {
    const footerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Footer.tsx'), 'utf-8');
    assert.ok(footerSrc.includes('href={docsHref}'));
    assert.ok(footerSrc.includes('Documentación MIR'));

    const routerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/routing/AppRouter.tsx'),
      'utf-8'
    );
    assert.ok(routerSrc.includes("case 'docs':"));
    assert.ok(routerSrc.includes('<DocsPage'));
    const protectedSection = routerSrc.slice(
      routerSrc.indexOf('const isProtectedAuthorRoute'),
      routerSrc.indexOf('if (isVerifyingSession')
    );
    assert.equal(protectedSection.includes("'docs'"), false);
  });
});
