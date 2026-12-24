# User guide

[← Back to the README](../README.md)

- [Output formats](#output-formats)
- [The Convert tab](#the-convert-tab)
- [Describing a formula](#describing-a-formula)
- [Cut-off images](#cut-off-images)
- [Preview](#preview)
- [Refining with follow-ups](#refining-with-follow-ups)
- [The window](#the-window)

## Output formats

On the Table and Formula tabs, the **LaTeX | Markdown | HTML** switch sets the format. The Convert tab has its own **To** menu.

| Format | Tables | Math | Works in |
|---|---|---|---|
| LaTeX | `tabular`, with colors, lines and merged cells | `equation`, `align`, `$…$` | Any LaTeX editor |
| Markdown | GitHub-style pipe tables | `$…$` and `$$…$$` | GitHub, Jupyter, Obsidian, Typora |
| HTML | `<table>` with merged cells and inline styles | MathML, no MathJax needed | Chrome, Firefox, Safari |

Markdown has no merged cells, colors or border lines, so those are simplified.

The **⇄** buttons above a result convert it to another format. You can keep refining it afterwards. Tables the Sheet view can read are converted on your computer, instantly; everything else goes through the AI.

## The Convert tab

This tab converts any mix of paragraphs, headings, lists, formulas and tables.

- **Image:** drop, paste or browse for a picture, such as a screenshot of a page. The content is transcribed in reading order. Photos and charts inside it are left out, with a note in the chat.
- **Text:** paste LaTeX, Markdown, HTML, plain text or a mix. The format is detected automatically. If it guesses wrong, choose the format under **From**.
- **Files:** `.tex`, `.md`, `.html` and `.txt` files load into the text box. Spreadsheets open on the Table tab.

If there is both an image and text, the image is converted. Clear the image to convert the text.

## Describing a formula

On the Formula tab you can type a description instead of adding an image. If you do both, the text is sent along as extra context for the image.

Press Tab in the box to fill in an example, and Tab again for the next one. If you have typed the start of an example, Tab completes it. Otherwise Tab moves to the next control as usual.

## Cut-off images

On every tab, the AI is told to leave out rows, columns, lines or formulas cut off by the edge of an image instead of guessing them, and to say in the chat what it left out.

## Preview

Switch the output from **Code** to **Preview** to see the rendered result.

The LaTeX preview covers what this extension produces: tables, equations, sections and lists. It is not a full LaTeX engine, so compile the code in your own editor for the final look.

Links in a preview open in a new browser tab. The preview is isolated and cleaned first: scripts, forms, embedded frames and remote images are removed.

## Refining with follow-ups

Type a change under **Refine with follow-up**, such as "add a row", "make the header bold" or "add a caption".

- **Only what you asked for should change.** If values or labels disappear without being asked for, you get a warning.
- **Replies are checked before they replace your result.** A reply with broken code or stray chat text is retried once. If that fails too, your result is kept and the reply appears in the chat as "Not applied".
- **Questions are fine.** "What does `\midrule` do?" is answered in the chat and leaves the result unchanged.
- **↶ / ↷** step through all versions: the first result, each change and each ⇄ switch. The next follow-up edits the version on screen.

## The window

Clicking the toolbar icon opens the converter in a floating window. Move it by its title bar and resize it from its edges. It stays open when you click elsewhere, remembers its size and position, and comes back to the front when you click the icon again. From 640 px wide it shows two columns.

**Using the attached popup instead.** Right-click the icon and untick **Open as a floating window**.

- Drag a bottom corner to resize the popup, up to Chrome's limit of 800 × 600. Double-click a corner to reset it. The arrow keys work when a corner is focused.
- Click **⧉** to move your work from the popup to the window.

**Your work carries over.** Images, results, the chat and unsent text survive closing the window or popup. They are cleared when Chrome quits.
