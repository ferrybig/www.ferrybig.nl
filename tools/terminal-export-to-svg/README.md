# terminal-export-to-svg

Turns a terminal HTML export (Konsole: "Save Output As... HTML") into an
anonymized SVG for use as a screenshot in a post. No dependencies, plain Node.

```bash
node tools/terminal-export-to-svg/convert.mjs export.html -o content/tech/<post>/name.svg
node tools/terminal-export-to-svg/convert.mjs export.html --text   # check the anonymized text only
```

Options: `--rules <file>` (default: `rules.json` next to the script), `--text`,
`--max-cols <n>`, `--keep-trailing-blank`.

## Anonymizing: `rules.json`

* `replacements` are applied in order, **per line** of the terminal. Each is
  `{ "match", "replace" }`, a literal match by default, or a regex with
  `"regex": true` (JS syntax, `$1` in `replace`, optional `"flags"`, default `g`).
  The replacement keeps the colors of the first replaced character.
* `forbidden` is a list of case-insensitive regexes. If one still matches the
  result, nothing is written and the offending lines are printed. Use it as a
  safety net: add every word you do not want to leak.

Because rules work per line, a phrase that the terminal wrapped over two lines
is not matched by the literal rule. The forbidden check will catch this; add a
regex rule for each half, for example `"Foo$"` and `"^(\\s*)bar"`.

Replacement text with a different length does not re-wrap the terminal, so
wrapped lines can end up a bit shorter or longer than in the real terminal.

## Notes

* Exports are expected to be dark (`#232627` is treated as the default background).
* Wide characters are assumed to be one cell wide, text is laid out on a fixed
  grid with `textLength`, so the SVG looks the same with any monospace font.
* Raw exports contain the real paths and names. Keep them outside of git
  (they are not needed after converting), only commit the SVGs.
* To check how an SVG looks: `rsvg-convert in.svg -o out.png`.

## Used for

The screenshots of `content/tech/claude-code-goal-command`. The rules there
translate the Dutch scenario names of the tool under test to English and turn
`/home/<user>/` into `~/`. Rerun the tool for a new run, and extend the rules if
`forbidden` complains.
