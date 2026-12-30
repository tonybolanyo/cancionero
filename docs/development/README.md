# 👨‍💻 Development

Configuración, guías de desarrollo y documentos técnicos internos.

## 📖 Contenidos

- **[SECRETS_CONFIGURATION.md](SECRETS_CONFIGURATION.md)** - Configuración de variables secretas
- **[COMMIT_GUIDE.md](COMMIT_GUIDE.md)** - Convenciones de commits
- **[IMPLEMENTATION_SUMMARY.md](IMPLEMENTATION_SUMMARY.md)** - Resumen de implementación
- **[IMPLEMENTATION_REPORT.md](IMPLEMENTATION_REPORT.md)** - Reporte técnico detallado
- **[IMPLEMENTATION_SUMMARY_VERSIONING.md](IMPLEMENTATION_SUMMARY_VERSIONING.md)** - Versionado e implementación

## 🎯 Empieza por Aquí

### Configuración Inicial
1. Lee [SECRETS_CONFIGURATION.md](SECRETS_CONFIGURATION.md) para entender variables de entorno
2. Sigue [../getting-started/QUICKSTART.md](../getting-started/QUICKSTART.md) para setup del desarrollo

### Escribir Código
1. Revisa [COMMIT_GUIDE.md](COMMIT_GUIDE.md) antes de hacer commits
2. Consulta [IMPLEMENTATION_SUMMARY.md](IMPLEMENTATION_SUMMARY.md) para entender la arquitectura
3. Lee [IMPLEMENTATION_REPORT.md](IMPLEMENTATION_REPORT.md) para detalles técnicos

### Versionado
- Consulta [IMPLEMENTATION_SUMMARY_VERSIONING.md](IMPLEMENTATION_SUMMARY_VERSIONING.md)
- Revisa [../changelog/](../changelog/) para el flujo completo de versionado

## 🔧 Herramientas Necesarias

```bash
node >= 18.x
npm >= 9.x (o bun)
git >= 2.30.x
```

## 📁 Estructura de Desarrollo

```
src/
├── components/     # Componentes React
├── context/        # Contextos globales
├── hooks/          # Hooks personalizados
├── services/       # Lógica de negocio
├── types/          # Definiciones TypeScript
├── utils/          # Utilidades
└── index.css       # Estilos con variables CSS
```

## 🧪 Testing

Actualmente hay tests de dominio en `test/`:
- `keyAnalysis.test.ts`
- `meter.test.ts`

Para agregar más tests: revisar [../changelog/](../changelog/) para flujos de versionado.

## 📦 Scripts Disponibles

### Desarrollo y Build
```bash
npm run dev      # Desarrollo local (TSX Server)
npm start        # Alias para npm run dev
npm run build    # Compilación producción
npm run preview  # Previsualizar build localmente
npm run clean    # Limpiar carpeta build
npm run lint     # Verificar tipos (tsc --noEmit)
npm test         # Ejecutar tests unitarios
npm run test:e2e # Ejecutar tests end-to-end (Playwright)
```

### Generación de Contenido y SEO
```bash
npm run generate-version        # Generar versión y build number
npm run generate-changelog      # Generar CHANGELOG desde commits
npm run generate-catalog        # Generar catálogo de canciones
npm run generate-sitemap        # Generar sitemap.xml
npm run generate-sitemap-index  # Generar sitemap index
npm run generate-robots         # Generar robots.txt
npm run generate-feed           # Generar RSS feed
npm run generate-og             # Generar imágenes Open Graph
npm run generate-textbook       # Generar PDF (Fundamentos)
npm run generate-textbook-full  # Generar PDF completo
npm run audit:metadata          # Auditar metadatos de canciones
npm run verify:dist             # Verificar SEO en dist
```

### Utilidades
```bash
npm run copy-dictionaries       # Copiar diccionarios de acordes
npm run prerender-seo           # Prerendizar páginas para SEO
```
