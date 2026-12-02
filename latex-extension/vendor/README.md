# Vendored libraries

Bundled locally because Manifest V3 extensions cannot load remote code.

| File | Library | Version | License |
|---|---|---|---|
| `katex.min.js` | [KaTeX](https://katex.org) (`dist/katex.min.js`) | 0.19.1 | MIT (`LICENSE-katex.txt`) |
| `marked.umd.js` | [marked](https://marked.js.org) (`lib/marked.umd.js`) | 18.2.0 | MIT (`LICENSE-marked.md`) |

Both are unmodified copies from the npm packages. KaTeX is used with `output: 'mathml'`,
so no KaTeX CSS or font files are needed; the browser renders the MathML natively.
