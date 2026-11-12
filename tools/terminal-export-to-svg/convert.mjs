#!/usr/bin/env node
// Converts a terminal HTML export (Konsole's "Save Output As... HTML") into an
// anonymized SVG that can be put next to a post as a screenshot.
//
// Usage:
//   node tools/terminal-export-to-svg/convert.mjs <in.html> [-o out.svg]
//        [--rules rules.json] [--text] [--max-cols N] [--keep-trailing-blank]
//
//   --text   print the anonymized text instead of writing an SVG (to check rules)
//
// See README.md in this folder for the rules format.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

const CELL_WIDTH = 9;
const CELL_HEIGHT = 18;
const FONT_SIZE = 15;
const PAD_X = 14;
const PAD_Y = 12;
const DEFAULT_BG = '#232627';
const DEFAULT_FG = '#fcfcfc';

function parseArgs(argv) {
	const args = { input: null, output: null, rules: join(here, 'rules.json'), text: false, maxCols: 0, keepTrailingBlank: false };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === '-o' || a === '--output') args.output = argv[++i];
		else if (a === '--rules') args.rules = argv[++i];
		else if (a === '--text') args.text = true;
		else if (a === '--max-cols') args.maxCols = Number(argv[++i]);
		else if (a === '--keep-trailing-blank') args.keepTrailingBlank = true;
		else if (a.startsWith('-')) throw new Error(`Unknown option ${a}`);
		else if (args.input === null) args.input = a;
		else throw new Error(`Unexpected argument ${a}`);
	}
	if (args.input === null) throw new Error('Missing input file');
	if (args.output === null) args.output = args.input.replace(/\.html?$/i, '') + '.svg';
	return args;
}

function decodeEntities(s) {
	return s
		.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
		.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&amp;/g, '&');
}

/** Parses the export into lines of cells: [{ ch, fg, bg, bold }] */
function parseExport(html) {
	const body = html.slice(html.indexOf('<body'));
	const lines = [[]];
	const token = /<br\s*\/?>|<span style="([^"]*)">([\s\S]*?)<\/span>/g;
	let m;
	while ((m = token.exec(body)) !== null) {
		if (m[0].startsWith('<br')) {
			lines.push([]);
			continue;
		}
		const style = m[1];
		const fg = /(?:^|;)color:(#[0-9a-f]{6})/i.exec(style)?.[1] ?? DEFAULT_FG;
		const bg = /background-color:(#[0-9a-f]{6})/i.exec(style)?.[1] ?? DEFAULT_BG;
		const bold = /font-weight:bold/.test(style);
		// Raw newlines in the source are layout whitespace, real line breaks are <br>.
		const text = decodeEntities(m[2].replace(/<[^>]*>/g, '')).replace(/\r?\n/g, '').replace(/\u00a0/g, ' ');
		for (const ch of text) lines[lines.length - 1].push({ ch, fg, bg, bold });
	}
	return lines;
}

function loadRules(path) {
	const raw = JSON.parse(readFileSync(path, 'utf8'));
	const compile = (r) => ({
		re: r.regex ? new RegExp(r.match, r.flags ?? 'g') : new RegExp(r.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), r.flags ?? 'g'),
		replace: r.replace,
	});
	return {
		replacements: (raw.replacements ?? []).map(compile),
		forbidden: (raw.forbidden ?? []).map((p) => new RegExp(p, 'i')),
	};
}

/** Applies the replacements on one line, keeping the style of the first replaced cell. */
function anonymizeLine(cells, replacements) {
	let current = cells;
	for (const { re, replace } of replacements) {
		const text = current.map((c) => c.ch).join('');
		const out = [];
		let last = 0;
		re.lastIndex = 0;
		let m;
		while ((m = re.exec(text)) !== null) {
			if (m[0] === '') {
				re.lastIndex++;
				continue;
			}
			out.push(...current.slice(last, m.index));
			const style = current[m.index];
			const rep = m[0].replace(new RegExp(re.source, re.flags.replace('g', '')), replace);
			for (const ch of rep) out.push({ ...style, ch });
			last = m.index + m[0].length;
		}
		out.push(...current.slice(last));
		current = out;
	}
	return current;
}

function escapeXml(s) {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Groups a line into runs of equal style. */
function runsOf(cells) {
	const runs = [];
	for (let col = 0; col < cells.length; col++) {
		const c = cells[col];
		const prev = runs[runs.length - 1];
		if (prev && prev.fg === c.fg && prev.bg === c.bg && prev.bold === c.bold) prev.text += c.ch;
		else runs.push({ col, text: c.ch, fg: c.fg, bg: c.bg, bold: c.bold });
	}
	return runs;
}

function toSvg(lines, title) {
	const cols = Math.max(1, ...lines.map((l) => l.length));
	const width = cols * CELL_WIDTH + PAD_X * 2;
	const height = lines.length * CELL_HEIGHT + PAD_Y * 2;
	const rects = [];
	const texts = [];
	lines.forEach((cells, row) => {
		const y = PAD_Y + row * CELL_HEIGHT;
		for (const run of runsOf(cells)) {
			const x = PAD_X + run.col * CELL_WIDTH;
			if (run.bg !== DEFAULT_BG) {
				rects.push(`<rect x="${x}" y="${y}" width="${run.text.length * CELL_WIDTH}" height="${CELL_HEIGHT}" fill="${run.bg}"/>`);
			}
			if (run.text.trim() === '') continue;
			const bold = run.bold ? ' font-weight="bold"' : '';
			texts.push(
				`<text x="${x}" y="${y + CELL_HEIGHT - 5}" fill="${run.fg}"${bold} textLength="${run.text.length * CELL_WIDTH}" lengthAdjust="spacing" xml:space="preserve">${escapeXml(run.text)}</text>`,
			);
		}
	});
	return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">
<title>${escapeXml(title)}</title>
<rect width="${width}" height="${height}" rx="6" fill="${DEFAULT_BG}"/>
${rects.join('\n')}
<g font-family="'DejaVu Sans Mono', 'Menlo', 'Consolas', monospace" font-size="${FONT_SIZE}" white-space="pre">
${texts.join('\n')}
</g>
</svg>
`;
}

function main() {
	const args = parseArgs(process.argv.slice(2));
	const rules = loadRules(resolve(args.rules));
	let lines = parseExport(readFileSync(args.input, 'utf8'));
	lines = lines.map((cells) => anonymizeLine(cells, rules.replacements));
	// Trailing spaces only carry the default background.
	lines = lines.map((cells) => {
		let end = cells.length;
		while (end > 0 && cells[end - 1].ch === ' ' && cells[end - 1].bg === DEFAULT_BG) end--;
		return cells.slice(0, end);
	});
	if (!args.keepTrailingBlank) {
		while (lines.length > 0 && lines[lines.length - 1].length === 0) lines.pop();
		while (lines.length > 0 && lines[0].length === 0) lines.shift();
	}
	if (args.maxCols > 0) lines = lines.map((cells) => cells.slice(0, args.maxCols));

	const text = lines.map((cells) => cells.map((c) => c.ch).join('')).join('\n');
	const leaks = rules.forbidden.filter((re) => re.test(text));
	if (leaks.length > 0) {
		console.error(`Refusing to write ${basename(args.input)}: forbidden text still present: ${leaks.map(String).join(', ')}`);
		for (const [i, line] of text.split('\n').entries()) {
			if (leaks.some((re) => re.test(line))) console.error(`  line ${i + 1}: ${line}`);
		}
		process.exit(1);
	}
	if (args.text) {
		console.log(text);
		return;
	}
	writeFileSync(args.output, toSvg(lines, `Terminal screenshot ${basename(args.output, '.svg')}`));
	console.error(`Wrote ${args.output} (${lines.length} lines)`);
}

main();
