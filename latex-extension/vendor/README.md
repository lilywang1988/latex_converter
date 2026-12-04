# Vendored libraries

Bundled locally because Manifest V3 extensions cannot load remote code.

| File | Library | Version | License |
|---|---|---|---|
| `katex.min.js` | [KaTeX](https://katex.org) (`dist/katex.min.js`) | 0.19.1 | MIT (`LICENSE-katex.txt`) |
| `marked.umd.js` | [marked](https://marked.js.org) (`lib/marked.umd.js`) | 18.2.0 | MIT (`LICENSE-marked.md`) |
| `fflate.min.js` | [fflate](https://github.com/101arrowz/fflate) (`umd/index.js`) | 0.8.3 | MIT (`LICENSE-fflate`) |

All are unmodified copies from the npm packages. KaTeX is used with `output: 'mathml'`,
so no KaTeX CSS or font files are needed; the browser renders the MathML natively.

fflate is used only for `unzipSync`, to read .xlsx files (zip archives) in the Sheet view;
its Web Worker code (async API) is never called.
