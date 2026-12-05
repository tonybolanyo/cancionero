# Documentation Index

Quick reference for finding specific documentation topics in Cancionero.

## Need Quick Answers?

### User Questions

- "How do I use the app (catalog, chords, stage mode, author tools)?" → [Getting Started / MANUAL_USUARIO.md](getting-started/MANUAL_USUARIO.md)
- "How do I generate music videos?" → [Features / VIDEO_VISUALIZER.md](features/VIDEO_VISUALIZER.md)
- "How do I create or edit JSON video templates?" → [Features / VIDEO_TEMPLATES.md](features/VIDEO_TEMPLATES.md)
- "How do I get started?" → [Getting Started / QUICKSTART.md](getting-started/QUICKSTART.md)
- "What keyboard shortcuts are available?" → [Getting Started / KEYBOARD_SHORTCUTS_GUIDE.md](getting-started/KEYBOARD_SHORTCUTS_GUIDE.md)
- "How do I use feature X?" → [Features / README.md](features/README.md)
- "I found a bug, how do I report it?" → GitHub Issues on tonybolanyo/cancionero

### Developer Questions

- "How do I set up the development environment?" → [Development / README.md](development/README.md)
- "What is the component architecture and SOLID design?" → [Development / COMPONENT_ARCHITECTURE.md](development/COMPONENT_ARCHITECTURE.md)
- "What are the git commit conventions?" → [Development / COMMIT_GUIDE.md](development/COMMIT_GUIDE.md)
- "How do I add environment variables?" → [Development / SECRETS_CONFIGURATION.md](development/SECRETS_CONFIGURATION.md)
- "Where is the technical architecture documented?" → [Development / IMPLEMENTATION_REPORT.md](development/IMPLEMENTATION_REPORT.md)

### Designer Questions

- "What colors should I use?" → [Styling / CSS_DESIGN_SYSTEM.md](styling/CSS_DESIGN_SYSTEM.md)
- "What CSS variables are available?" → [Styling / CSS_VARIABLES_INDEX.md](styling/CSS_VARIABLES_INDEX.md)
- "What are the CSS best practices?" → [Styling / CSS_BEST_PRACTICES.md](styling/CSS_BEST_PRACTICES.md)

### DevOps Questions

- "How do I deploy to GitHub Pages?" → [Deployment / README_DEPLOYMENT.md](deployment/README_DEPLOYMENT.md)
- "How do I set up Cloudflare?" → [Deployment / GITHUB_PAGES_CLOUDFLARE_SETUP.md](deployment/GITHUB_PAGES_CLOUDFLARE_SETUP.md)
- "How do I optimize for SEO?" → [Deployment / SEO_IMPLEMENTATION.md](deployment/SEO_IMPLEMENTATION.md)

### Accessibility Questions

- "How do I make the app more accessible?" → [Accessibility / ACCESSIBILITY.md](accessibility/ACCESSIBILITY.md)
- "How do I test for accessibility?" → [Accessibility / TESTING_ACCESSIBILITY.md](accessibility/TESTING_ACCESSIBILITY.md)

---

## Maintaining Documentation

### I'm Using GitHub Copilot

See [COPILOT_INSTRUCTIONS.md](COPILOT_INSTRUCTIONS.md) for:
- How to keep docs in sync with code changes
- Templates and patterns to follow
- Quality verification checklist
- Common documentation tasks

### I'm Using Google AI Studio

See [GOOGLE_AI_STUDIO_INSTRUCTIONS.md](GOOGLE_AI_STUDIO_INSTRUCTIONS.md) for:
- How to generate and update documentation
- Prompts to use with AI Studio
- Documentation standards and principles
- Integration with version control

### I Need General Guidance

See [DOCUMENTATION_MAINTENANCE.md](DOCUMENTATION_MAINTENANCE.md) for:
- When to update documentation
- What changes require documentation updates
- Common documentation patterns
- Maintenance schedule

### I Need Style and Formatting Rules

See [DOCUMENTATION_GUIDE.md](DOCUMENTATION_GUIDE.md) for:
- Markdown formatting standards
- File naming conventions
- Cross-reference format
- Emoji and style rules

### I Want to Understand the Structure

See [ORGANIZATION_SUMMARY.md](ORGANIZATION_SUMMARY.md) for:
- Complete directory structure
- All documentation categories explained
- Quick reference by role
- Long-term maintenance tasks

### I Need to Add Screenshots or Videos

See [assets/SCREENSHOTS_AND_VIDEOS_GUIDE.md](assets/SCREENSHOTS_AND_VIDEOS_GUIDE.md) for:
- How to capture screenshots with Playwright
- How to record and edit videos
- Where to store visual assets
- How to reference assets in documentation

---

## Documentation Files by Location

### Root Directory `/docs`

| File | Purpose |
|------|---------|
| `README.md` | Documentation home and navigation |
| `DOCUMENTATION_GUIDE.md` | Style guide and formatting rules |
| `DOCUMENTATION_MAINTENANCE.md` | When and how to update docs |
| `DOCUMENTATION_INDEX.md` | This file - quick reference |
| `COPILOT_INSTRUCTIONS.md` | For GitHub Copilot users |
| `GOOGLE_AI_STUDIO_INSTRUCTIONS.md` | For Google AI Studio users |
| `ORGANIZATION_SUMMARY.md` | Complete structure overview |
| `LYRICS_SYNC_USER_GUIDE.md` | Syllable-level chord insertion & lyrics sync user guide |
| `LYRICS_SYNC_TECHNICAL.md` | Technical architecture & SavedAudioAnalysis persistence |
| `PLAN_MEJORAS_PRECISION_MUSICAL.md` | Roadmap priorizado de mejoras de precisión (detección, sincronización, almacenamiento y representación) |

### Getting Started `/docs/getting-started`

| File | Purpose |
|------|---------|
| `README.md` | Getting started overview |
| `MANUAL_USUARIO.md` | Full application user manual (catalog, song detail, stage mode, author & video tools) |
| `CONFIGURACION_DESDE_CERO.md` | Complete setup from scratch (accounts, GitHub, secrets, Gemini, Spotify, Drive) |
| `QUICKSTART.md` | Setup in 5 minutes (Pages + Cloudflare + SEO) |
| `KEYBOARD_SHORTCUTS_GUIDE.md` | All keyboard shortcuts |
| `CHEATSHEET.md` | Quick reference card |

### Features `/docs/features`

| File | Purpose |
|------|---------|
| `README.md` | Features overview |
| `FOOTER_PREVIEW.md` | Footer preview and usage guide |
| `VIDEO_VISUALIZER.md` | Multi-format Music Video Studio (16:9, 16:10, 4:3, 1:1, 4:5, 9:16), karaoke, chords & Drive export |
| `VIDEO_TEMPLATES.md` | JSON template specification (`cancionero-video-template/v1`), creation and editing guide |

### Development `/docs/development`

| File | Purpose |
|------|---------|
| `README.md` | Development setup overview |
| `COMMIT_GUIDE.md` | Git commit conventions |
| `SECRETS_CONFIGURATION.md` | Environment variables |
| `IMPLEMENTATION_REPORT.md` | Technical architecture |
| `IMPLEMENTATION_SUMMARY.md` | Implementation summary |
| `SPOTIFY_ALBUM_IMPORT.md` | Spotify integration technical |

### Deployment `/docs/deployment`

| File | Purpose |
|------|---------|
| `README.md` | Deployment overview |
| `README_DEPLOYMENT.md` | Detailed deployment guide |
| `GITHUB_PAGES_CLOUDFLARE_SETUP.md` | Hosting configuration |
| `SEO_IMPLEMENTATION.md` | SEO technical guide |
| `SEO_QUICKSTART.md` | Quick SEO setup |
| `SEO_INDEX.md` | SEO best practices index |

### Styling `/docs/styling`

| File | Purpose |
|------|---------|
| `README.md` | Styling overview |
| `CSS_DESIGN_SYSTEM.md` | Design tokens and system |
| `CSS_VARIABLES_QUICK_START.md` | Quick start with CSS variables |
| `CSS_BEST_PRACTICES.md` | CSS best practices |
| `CSS_ARCHITECTURE.md` | CSS organization |
| `CSS_VARIABLES_INDEX.md` | Complete CSS variables reference |
| `CSS_VARIABLES_SUMMARY.md` | CSS variables summary |

### Accessibility `/docs/accessibility`

| File | Purpose |
|------|---------|
| `README.md` | Accessibility overview |
| `ACCESSIBILITY.md` | Complete accessibility guide |
| `ACCESSIBILITY_INDEX.md` | Accessibility features index |
| `TESTING_ACCESSIBILITY.md` | Accessibility testing guide |
| `CONTRIBUTING_ACCESSIBILITY.md` | Contributing to accessibility |

### Automation `/docs/automation`

| File | Purpose |
|------|---------|
| `README.md` | Automation overview |

### Changelog `/docs/changelog`

| File | Purpose |
|------|---------|
| `README.md` | Changelog overview |
| `VERSIONING.md` | Semantic versioning guide |
| `SEMANTIC_VERSIONING_SETUP.md` | Versioning setup |
| `VERSIONING_FLOW_DIAGRAM.md` | Release flow diagram |
| `VERSIONING_VERIFICATION_CHECKLIST.md` | Release verification |
| `CHANGES.md` | Change history |

### Content `/docs/content`

| File | Purpose |
|------|---------|
| `README.md` | Content management guide |

### Assets `/docs/assets`

| File/Directory | Purpose |
|----------------|---------|
| `SCREENSHOTS_AND_VIDEOS_GUIDE.md` | How to create visual assets |
| `images/` | Screenshots and diagrams |
| `videos/` | Screen recordings and demos |

---

## Search Tips

### Finding Documentation by Topic

- **User Manual & Workflows:** [MANUAL_USUARIO.md](getting-started/MANUAL_USUARIO.md)
- **Video Generation & Templates:** [VIDEO_VISUALIZER.md](features/VIDEO_VISUALIZER.md) and [VIDEO_TEMPLATES.md](features/VIDEO_TEMPLATES.md)
- **Chords & Transposition:** Features or Getting Started
- **Search functionality:** Features or Getting Started
- **Git/Version Control:** Development or Changelog
- **Keyboard shortcuts:** Getting Started
- **Colors & Styling:** Styling
- **Deployment:** Deployment
- **SEO:** Deployment
- **Accessibility:** Accessibility
- **Release process:** Changelog or Automation

### Common File Locations

**User-facing feature docs:** `/docs/features/` or `/docs/getting-started/`

**Technical implementation:** `/docs/development/`

**Deployment and DevOps:** `/docs/deployment/`

**Visual design:** `/docs/styling/`

**Accessibility:** `/docs/accessibility/`

---

## Broken Link Found?

If you find a broken link or outdated information:

1. Check the file path in [ORGANIZATION_SUMMARY.md](ORGANIZATION_SUMMARY.md)
2. Verify the documentation file exists
3. Update the link or file
4. Test the link before committing
5. Create an issue if you need help

---

**Last Updated:** 2026-11-07
**Version:** 1.0
