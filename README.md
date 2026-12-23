<div align="center">

<img src="static/icons/128.png" alt="Cinnabar icon: a white pilcrow on a red square" width="96" height="96">

# Cinnabar

**Marks the lines that matter in any article.**

[Install](#install) · [Connect](#choose-how-it-connects) · [How it works](docs/highlight-pipeline.md) · [Contributing](CONTRIBUTING.md) · [Issues](https://github.com/KrishBakshi/cinnabar/issues)

[![CI](https://github.com/KrishBakshi/cinnabar/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/KrishBakshi/cinnabar/actions/workflows/ci.yml)
[![E2E](https://github.com/KrishBakshi/cinnabar/actions/workflows/e2e.yml/badge.svg?branch=main)](https://github.com/KrishBakshi/cinnabar/actions/workflows/e2e.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache_2.0-C23B22)](LICENSE)
[![Chrome 128 or later](https://img.shields.io/badge/Chrome-128%2B-4285F4?logo=googlechrome&logoColor=white)](#install)
[![Manifest V3](https://img.shields.io/badge/manifest-V3-555555)](static/manifest.json)

</div>

A Chrome extension that marks the lines that matter in an article: the **thesis**, the **evidence**, the
**references**, the **definitions** and the **takeaways**. A model reads the page, and Cinnabar highlights its
picks in place.

- **One shortcut.** Press **⌘⇧S** (Mac) or **Ctrl+Shift+S** on any article. Press it again to open or fold the note.
- **Or let it run by itself.** Automatic mode reads the articles you actually read and leaves inboxes, shops and
  search alone.
- **PDFs too.** In Chrome's PDF viewer it gives the gist, and Cinnabar reader draws the highlights on the PDF.
- **Yours to control.** Choose the model and the effort, set a daily spending limit, and keep a Library of
  everything it has read. Only the article's sentences leave your browser, sent to the model you chose.

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/example-dark.webp">
  <img alt="A paragraph with its thesis, evidence, reference, definition and takeaway highlighted by Cinnabar." width="720" src="docs/example-light.webp">
</picture>

</div>

## Choose how it connects

- **Bring your own key (OpenRouter).** Connect your [OpenRouter](https://openrouter.ai) account or paste a key,
  pick any model on it, and pay OpenRouter directly for what you use.
- **Cinnabar Cloud (managed).** Nothing to set up: no key and no model to pick. Coming soon.

## Install

```bash
bun install
bun run build
```

1. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select `dist/`.
2. Settings opens at **Connection**. To bring your own key, press **Connect with OpenRouter** or paste a key.
3. Open an article and press **⌘⇧S** / **Ctrl+Shift+S**.

| Key | Does |
|---|---|
| ⌘⇧S / Ctrl+Shift+S | Read the page; after that, open or fold the note |
| J / K | Next / previous highlight |
| Esc | Fold the note |
| ⌘⇧X / Ctrl+Shift+X | Remove Cinnabar from the page |

Working on the code? See [CONTRIBUTING.md](CONTRIBUTING.md) and [CLAUDE.md](CLAUDE.md). How the key and models work: [docs/openrouter-byok.md](docs/openrouter-byok.md).

## Citation

If you use Cinnabar in your work, please cite it:

```bibtex
@software{bakshi_cinnabar_2026,
  author  = {Bakshi, Krish},
  title   = {Cinnabar: marks the lines that matter in any article},
  year    = {2026},
  version = {0.1.0},
  license = {Apache-2.0},
  url     = {https://github.com/KrishBakshi/cinnabar}
}
```

## License

Copyright 2026 Krish Bakshi. Licensed under the [Apache License 2.0](LICENSE). Bundled fonts and libraries keep their
own licenses: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
