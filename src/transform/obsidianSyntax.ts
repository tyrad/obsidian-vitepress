// Obsidian 语法 → VitePress 兼容 Markdown 的纯文本转换模块
// 设计约束：
// 1. 围栏感知——代码块(```/~~~)、行内 code span(`...`)与 frontmatter 内的内容一律不转换，避免误伤语法示例；
// 2. 解析不到的 wiki 链接目标保留原文，避免产生死链；
// 3. note/tip/important/warning/caution 属于 GitHub Alert 类型，VitePress 原生支持，原样保留。
import {CodeLangStats, rewriteFenceOpenLine} from './codeLang';

export interface ObsidianSyntaxContext {
	byName: Map<string, string>;   // 小写文件名（不含 .md）→ 仓库相对路径
	byRel: Map<string, string>;    // 小写相对路径 → 相对路径
	current: string;               // 当前文件自身的相对路径（用于 [[#锚点]] 形式）
	titleByRel?: Map<string, string>;  // 小写相对路径 → 笔记 frontmatter 的 title（链接默认显示值）
}

// 从 markdown 正文提取顶层 frontmatter 的 title 值（不依赖 yaml 解析，容忍非法 YAML）；无则返回 ''
export function extractFrontmatterTitle(content: string): string {
	const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
	if (!match) {
		return '';
	}
	// 只认顶层键（无前导缩进），避免误取嵌套结构里的 title
	const line = match[1].match(/^title:[ \t]*(.*)$/m);
	if (!line) {
		return '';
	}
	let value = (line[1] || '').trim();
	// 以 YAML 标量指示符开头（块标量 |/>、锚点&/别名*、标签!、保留字符%/@、流式映射/序列）时，
	// 正则法无法得到真实字面值，返回空回退到 metadataCache 一侧的提取，避免两处显示值不一致
	if (/^[|>&*!%@[{]/.test(value)) {
		return '';
	}
	// 去掉成对引号；行尾注释不处理（yaml 里 # 前无空格时不算注释，代价大于收益）
	if ((value.startsWith('"') && value.endsWith('"') && value.length >= 2)
		|| (value.startsWith("'") && value.endsWith("'") && value.length >= 2)) {
		value = value.slice(1, -1);
	}
	return value.trim();
}

// 插件保留的 frontmatter 键：仅供读取站点配置，不随笔记产物进入站点
export const FRONTMATTER_CONFIG_KEY = 'config';

/**
 * 移除 frontmatter 中指定的顶层键及其完整子行（嵌套映射、块标量、列表项）。
 * 按行删除而非重新序列化，保留其余键的原格式与注释；若删完已无内容，连 --- 分隔符一起移除。
 */
export function stripFrontmatterKeys(content: string, keys: string[]): string {
	const wanted = keys.filter(k => !!k);
	if (!wanted.length) {
		return content;
	}
	const match = content.match(/^(---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/);
	if (!match) {
		return content;
	}
	const kept: string[] = [];
	// 按 frontmatter 首行的实际行尾回填，避免 CRLF 文件删键后出现混合行尾
	const eol = match[1].endsWith('\r\n') ? '\r\n' : '\n';
	let dropping = false;
	for (const line of match[2].split(/\r?\n/)) {
		// 顶层键：无前导缩进、非列表项、非注释、形如 "key:"；注释行不参与键判定，避免重置删除状态残留孤儿子行
		if (line.trim() && !/^[ \t#]/.test(line) && !/^-/.test(line)) {
			const key = line.match(/^([^:\s#]+)\s*:/);
			const rawKey = key?.[1] || '';
			const normalizedKey = rawKey.length >= 2
				&& ((rawKey.startsWith('"') && rawKey.endsWith('"')) || (rawKey.startsWith("'") && rawKey.endsWith("'")))
				? rawKey.slice(1, -1)
				: rawKey;
			dropping = !!key && wanted.indexOf(normalizedKey) >= 0;
		}
		if (!dropping) {
			kept.push(line);
		}
	}
	while (kept.length && !kept[0].trim()) {
		kept.shift();
	}
	while (kept.length && !kept[kept.length - 1].trim()) {
		kept.pop();
	}
	if (!kept.length) {
		return content.slice(match[0].length);
	}
	return match[1] + kept.join(eol) + match[3] + content.slice(match[0].length);
}

const GITHUB_ALERT_TYPES: string[] = ['note', 'tip', 'important', 'warning', 'caution'];

// Obsidian 专有 callout 类型 → VitePress 容器类型
const CALLOUT_TYPE_MAP: { [key: string]: string } = {
	abstract: 'info',
	summary: 'info',
	tldr: 'info',
	info: 'info',
	todo: 'info',
	success: 'tip',
	question: 'warning',
	bug: 'warning',
	failure: 'danger',
	example: 'details',
	quote: 'details',
};

const IMAGE_EXT_REGEX = /\.(png|jpe?g|gif|svg|webp|bmp)$/i;

export function createSyntaxContext(relPaths: string[], current: string, titleByRel?: Map<string, string>): ObsidianSyntaxContext {
	const byName = new Map<string, string>();
	const byRel = new Map<string, string>();
	for (const rel of relPaths) {
		byRel.set(rel.toLowerCase(), rel);
		const base = rel.split('/').pop() || rel;
		const key = base.toLowerCase().replace(/\.md$/i, '');
		// 同名冲突时保留先出现的（发布列表顺序优先），避免随机覆盖
		if (!byName.has(key)) {
			byName.set(key, rel);
		}
	}
	return {byName, byRel, current, titleByRel};
}

interface Segment {
	code: boolean;
	text: string;
	inlineCodes?: string[];   // 行内 code span 原文暂存；text 中已替换为 NUL 占位符，转换后回填
	protectedFences?: ProtectedFence[]; // 引用/列表容器内的围栏暂存，避免 callout 转换拆散其上下文
}

interface ProtectedFence {
	marker: string;
	text: string;
	quoteDepth: number;
}

const FENCE_MARKER_PREFIX = '\uE000VPP_FENCE_';
const FENCE_MARKER_SUFFIX = '\uE001';
const FENCE_OPEN = /^( {0,3}(?:(?:>[ \t]{0,3})+)?(?:[-+*][ \t]+|\d+[.)][ \t]+)?)(`{3,}|~{3,})([^\x0d\x0a]*)\r?$/;
const FENCE_CLOSE = /^( {0,3}(?:>[ \t]{0,3})*)(`{3,}|~{3,})[ \t]*\r?$/;

interface FenceOpenMatch {
	prefix: string;
	markerText: string;
	quoteDepth: number;
	listIndent?: number;
}

interface FenceCloseMatch {
	prefix: string;
	markerText: string;
}

interface QuoteParts {
	prefix: string;
	rest: string;
	depth: number;
}

function leadingWhitespace(line: string): {text: string; columns: number} {
	let i = 0;
	let columns = 0;
	while (i < line.length && (line[i] === ' ' || line[i] === '\t')) {
		columns += line[i] === '\t' ? 4 - (columns % 4) : 1;
		i++;
	}
	return {text: line.slice(0, i), columns};
}

function visualColumns(text: string, start = 0): number {
	let columns = start;
	for (const ch of text) {
		columns += ch === '\t' ? 4 - (columns % 4) : 1;
	}
	return columns;
}

// Tab 可能跨过目标停位；按 CommonMark 消费整个空白字符，余下内容从真实 token 边界继续解析。
function stripIndentColumns(line: string, columns: number): {prefix: string; rest: string} | null {
	let i = 0;
	let current = 0;
	while (i < line.length && current < columns) {
		if (line[i] === ' ') {
			current++;
		} else if (line[i] === '\t') {
			current += 4 - (current % 4);
		} else {
			break;
		}
		i++;
	}
	return current >= columns ? {prefix: line.slice(0, i), rest: line.slice(i)} : null;
}

// 每个 `>` 后只消费一个可选空白，剩余空格仍属于列表内容缩进，不能混入引用前缀。
function splitQuotePrefix(line: string): QuoteParts {
	const leading = line.match(/^( {0,3})(?=>)/)?.[1] || '';
	const quotes = line.slice(leading.length).match(/^(?:>[ \t]?)*/)?.[0] || '';
	const prefix = leading + quotes;
	return {prefix, rest: line.slice(prefix.length), depth: (prefix.match(/>/g) || []).length};
}

// 记录当前列表项的内容缩进。有序列表标记较宽时（如 `10. `），后续围栏可以相对列表内容再缩进 0–3 格。
function updateListIndents(line: string, indents: number[]): void {
	if (!line.trim()) {
		return;
	}
	const indent = leadingWhitespace(line).columns;
	while (indents.length && indent < indents[indents.length - 1]) {
		indents.pop();
	}
	const base = indents.length ? indents[indents.length - 1] : 0;
	const stripped = stripIndentColumns(line, base);
	if (!stripped) {
		return;
	}
	const relative = leadingWhitespace(stripped.rest);
	if (relative.columns > 3) {
		return;
	}
	const marker = stripped.rest.slice(relative.text.length).match(/^((?:[-+*]|\d+[.)]))([ \t]+)/);
	if (marker) {
		indents.push(base + visualColumns(relative.text + marker[0], base));
	}
}

function matchFenceOpen(line: string, quoteDepth: number, listIndent?: number): FenceOpenMatch | null {
	const direct = line.match(FENCE_OPEN);
	if (direct) {
		// 直接正则允许 0–3 格缩进，但活动列表中的同类行仍属于列表项容器。
		// 列表标记可能与围栏同行（如 `- ```md`），此时 quote.rest 已不含列表缩进，
		// 不能据此清除 listIndent，否则围栏会吞掉列表后的正文。
		return {prefix: direct[1], markerText: direct[2], quoteDepth, listIndent};
	}
	if (listIndent) {
		const quote = splitQuotePrefix(line);
		const stripped = quote.depth === quoteDepth ? stripIndentColumns(quote.rest, listIndent) : null;
		if (stripped) {
			const match = stripped.rest.match(FENCE_OPEN);
			if (match) {
				return {prefix: quote.prefix + stripped.prefix + match[1], markerText: match[2], quoteDepth, listIndent};
			}
		}
	}
	return null;
}

function matchFenceClose(line: string, quoteDepth: number, listIndent?: number): FenceCloseMatch | null {
	const direct = line.match(FENCE_CLOSE);
	if (direct) {
		return {prefix: direct[1], markerText: direct[2]};
	}
	if (listIndent) {
		const quote = splitQuotePrefix(line);
		const stripped = quote.depth === quoteDepth ? stripIndentColumns(quote.rest, listIndent) : null;
		if (stripped) {
			const match = stripped.rest.match(FENCE_CLOSE);
			if (match) {
				return {prefix: quote.prefix + stripped.prefix + match[1], markerText: match[2]};
			}
		}
	}
	return null;
}

// 缩进代码块相对当前引用/列表内容再缩进至少四列；Tab 按 CommonMark 的视觉停位计算。
function isIndentedCodeLine(line: string, quoteDepth: number, listIndent?: number): boolean {
	const quote = splitQuotePrefix(line);
	if (quote.depth !== quoteDepth || !quote.rest.trim()) {
		return false;
	}
	const stripped = stripIndentColumns(quote.rest, (listIndent || 0) + 4);
	return !!stripped && !!stripped.rest.trim();
}

// 将文档切分为「代码段 / 非代码段」，frontmatter 视为代码段（不转换）。
// 所有围栏（含引用/列表/callout 容器内）先暂存为占位符，使 callout 能看到完整容器，
// 同时围栏内容不会进入 wiki 链接、图片、Mustache 等正文转换。
export function splitSegments(text: string, codeLangStats?: import('./codeLang').CodeLangStats): Segment[] {
	const lines = text.split('\n');
	const segments: Segment[] = [];
	const protectedFences: ProtectedFence[] = [];
	const listIndentsByDepth: number[][] = [];
	let cur: {code: boolean; lines: string[]} = {code: false, lines: []};
	let canStartIndentedCode = true;
	let i = 0;
	if (lines.length && lines[0].trim() === '---') {
		let j = 1;
		while (j < lines.length && lines[j].trim() !== '---') {
			j++;
		}
		if (j < lines.length) {
			segments.push({code: true, text: lines.slice(0, j + 1).join('\n')});
			i = j + 1;
		}
	}
	const flushText = () => {
		if (cur.lines.length) {
			const seg: Segment = {code: false, text: cur.lines.join('\n')};
			if (protectedFences.length) {
				seg.protectedFences = protectedFences.slice();
			}
			segments.push(seg);
			cur = {code: false, lines: []};
		}
	};
	for (; i < lines.length; i++) {
		const line = lines[i];
		const quote = splitQuotePrefix(line);
		// 退出更深的引用容器后，其列表缩进不能污染后续独立引用。
		for (let depth = listIndentsByDepth.length - 1; depth > quote.depth; depth--) {
			delete listIndentsByDepth[depth];
		}
		const listIndents = listIndentsByDepth[quote.depth] || (listIndentsByDepth[quote.depth] = []);
		updateListIndents(quote.rest, listIndents);
		const listIndent = listIndents.length ? listIndents[listIndents.length - 1] : undefined;
		const openMatch = matchFenceOpen(line, quote.depth, listIndent);
		if (!openMatch && canStartIndentedCode && isIndentedCodeLine(line, quote.depth, listIndent)) {
			const codeLines = [line];
			let j = i + 1;
			for (; j < lines.length; j++) {
				const codeLine = lines[j];
				const codeQuote = splitQuotePrefix(codeLine);
				const codeListIndents = listIndentsByDepth[codeQuote.depth] || (listIndentsByDepth[codeQuote.depth] = []);
				updateListIndents(codeQuote.rest, codeListIndents);
				const codeListIndent = codeListIndents.length ? codeListIndents[codeListIndents.length - 1] : undefined;
				if (codeQuote.depth === quote.depth && !codeQuote.rest.trim()) {
					codeLines.push(codeLine);
					continue;
				}
				if (!isIndentedCodeLine(codeLine, quote.depth, codeListIndent)) {
					break;
				}
				codeLines.push(codeLine);
			}
			const marker = FENCE_MARKER_PREFIX + protectedFences.length + FENCE_MARKER_SUFFIX;
			protectedFences.push({marker, text: codeLines.join('\n'), quoteDepth: quote.depth});
			// 与围栏一样占位而非切段，避免 callout 在缩进代码处提前闭合。
			cur.lines.push(quote.prefix + marker);
			i = j - 1;
			canStartIndentedCode = false;
			continue;
		}
		if (!openMatch) {
			cur.lines.push(line);
			// CommonMark 缩进代码块不能中断段落；标题、围栏和容器空行都是新块边界。
			canStartIndentedCode = !quote.rest.trim() || /^ {0,3}#{1,6}(?:[ \t]+|$)/.test(quote.rest);
			continue;
		}
		const {prefix, markerText, quoteDepth} = openMatch;
		let end = lines.length;
		let pendingBlank = -1;
		let j = i + 1;
		for (; j < lines.length; j++) {
			const candidate = lines[j];
			const candidateQuote = splitQuotePrefix(candidate);
			if (candidateQuote.depth < quoteDepth) {
				end = pendingBlank >= 0 ? pendingBlank : j;
				break;
			}
			const blank = !candidateQuote.rest.trim();
			if (openMatch.listIndent && blank) {
				if (pendingBlank < 0) {
					pendingBlank = j;
				}
				continue;
			}
			const candidateIndent = leadingWhitespace(candidateQuote.rest).columns;
			if (openMatch.listIndent && candidateIndent < openMatch.listIndent) {
				end = pendingBlank >= 0 ? pendingBlank : j;
				break;
			}
			pendingBlank = -1;
			const closeMatch = matchFenceClose(candidate, quoteDepth, openMatch.listIndent);
			const closeDepth = closeMatch ? (closeMatch.prefix.match(/>/g) || []).length : 0;
			if (closeMatch && closeMatch.markerText[0] === markerText[0] && closeMatch.markerText.length >= markerText.length && closeDepth === quoteDepth) {
				end = j + 1;
				break;
			}
		}
		const fenceLines = [line, ...lines.slice(i + 1, end)];
		const marker = FENCE_MARKER_PREFIX + protectedFences.length + FENCE_MARKER_SUFFIX;
		protectedFences.push({marker, text: rewriteFenceOpenLine(fenceLines.join('\n'), codeLangStats), quoteDepth});
		// 保留容器前缀，callout 处理后可据此前缀判断是否需要同步去掉代码块引用前缀。
		cur.lines.push(prefix + marker);
		// 显式闭合或引用/列表容器提前结束都只消费围栏本身，边界行留给外层继续按正文解析。
		i = end - 1;
		canStartIndentedCode = true;
	}
	flushText();
	if (!segments.length) {
		segments.push({code: false, text});
	}
	for (const seg of segments) {
		if (seg.code) {
			continue;
		}
		const stash: string[] = [];
		seg.text = maskInlineCodeSpans(seg.text, stash);
		if (stash.length) {
			seg.inlineCodes = stash;
		}
	}
	return segments;
}

function restoreProtectedFences(text: string, stash?: ProtectedFence[]): string {
	if (!stash || !stash.length) {
		return text;
	}
	return text.split('\n').map(line => {
		for (const fence of stash) {
			const at = line.indexOf(fence.marker);
			if (at < 0) {
				continue;
			}
			const before = line.slice(0, at);
			const remainingDepth = (before.match(/>/g) || []).length;
			const removedDepth = Math.max(0, fence.quoteDepth - remainingDepth);
			if (removedDepth) {
				// callout 转换可能只去掉外层引用；按实际减少的层级恢复，保留内层 Alert 的引用结构。
				return fence.text.split('\n').map(codeLine => {
					let rest = codeLine;
					for (let depth = 0; depth < removedDepth; depth++) {
						rest = rest.replace(/^ {0,3}>[ \t]?/, '');
					}
					return rest;
				}).join('\n');
			}
			return fence.text;
		}
		return line;
	}).join('\n');
}

// 行内 code span 识别：CommonMark 规则——N 个反引号的开界符只被同一行内下一段「恰好 N 个」反引号闭合，
// 更长/更短的段只是内容（因此 `a \` b`、`` a ` b `` 等嵌套形态能正确配对）；同行找不到闭合则按字面保留。
// 逐行处理：跨行 code span 罕见，且 wiki 链接正则本就不跨行，不做处理。
// 抽出的原文存入 stash，text 中以 \u0000 序号 \u0000 占位。占位符不含 [] () ` | 等语法字符，
// 不会命中任何转换正则；表格里的 \| 转义竖线（在 code span 外）转换行为不受影响。
const NUL = '\u0000';   // 正常笔记文本不会出现 NUL；若出现则放弃本次保护，避免误回填

function maskInlineCodeSpans(text: string, stash: string[]): string {
	if (text.indexOf(NUL) >= 0) {
		// 罕见但必须留痕：放弃保护后 `[[x]]` 之类行内示例会被语法转换误改写，排查时需要有迹可循
		console.warn('inline code span protection skipped: text contains U+0000');
		return text;
	}
	return text.split('\n').map(line => maskInlineCodeSpansLine(line, stash)).join('\n');
}

function maskInlineCodeSpansLine(line: string, stash: string[]): string {
	if (line.indexOf('`') < 0) {
		return line;
	}
	let out = '';
	let i = 0;
	while (i < line.length) {
		if (line[i] !== '`') {
			out += line[i];
			i++;
			continue;
		}
		const openStart = i;
		while (i < line.length && line[i] === '`') {
			i++;
		}
		const n = i - openStart;
		let j = i;
		let closeAt = -1;
		while (j < line.length) {
			if (line[j] !== '`') {
				j++;
				continue;
			}
			let k = j;
			while (k < line.length && line[k] === '`') {
				k++;
			}
			if (k - j === n) {
				closeAt = j;
				break;
			}
			j = k;
		}
		if (closeAt < 0) {
			// 同行无闭合 → 开界符按字面保留，从其后再找下一个反引号段
			out += line.slice(openStart, i);
			continue;
		}
		stash.push(line.slice(openStart, closeAt + n));
		out += NUL + (stash.length - 1) + NUL;
		i = closeAt + n;
	}
	return out;
}

function restoreInlineCode(text: string, stash?: string[]): string {
	if (!stash || !stash.length) {
		return text;
	}
	return text.replace(/\u0000(\d+)\u0000/g, (whole, idx: string) => {
		const orig = stash[Number(idx)];
		return orig === undefined ? whole : orig;
	});
}

// VitePress 标题锚点算法的原样移植（源：vitepress 1.6.4 dist/node/chunk-*.js 内置 slugify，
// 传入 markdown-it-anchor 覆盖了其默认实现；@sindresorhus/slugify 系误传，该库会丢弃 CJK）。
// 要点：NFKD 先把全角标点规范成 ASCII（，→,）再被 rSpecial 替换为 -；CJK/假名/emoji 原样保留；
// 数字开头补 _；同页重名标题 VitePress 另加 -1/-2 后缀，Obsidian [[#标题]] 无出现序号概念，
// 导出链接始终指向第一个同名标题（已知边界，不盲目加后缀）。
const rControl = /[\u0000-\u001f]/g;
const rSpecial = /[\s~`!@#$%^&*()\-_+=[\]{}|\\;:"'\u201c\u201d\u2018\u2019<>,.?/]+/g;
const rCombining = /[\u0300-\u036f]/g;

export function slugify(heading: string): string {
	return heading
		.normalize('NFKD')
		.replace(rCombining, '')
		.replace(rControl, '')
		.replace(rSpecial, '-')
		.replace(/-{2,}/g, '-')
		.replace(/^-+|-+$/g, '')
		.replace(/^(\d)/, '_$1')
		.toLowerCase();
}

function encodeRouteSegment(segment: string): string {
	// encodeURIComponent 不编码 ! ' ( ) *；这些字符会提前结束或破坏 Markdown 目的地。
	return encodeURIComponent(segment).replace(/[!'()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
}

export function routeFromRel(rel: string): string {
	const isMd = /\.md$/i.test(rel);
	const noExt = rel.replace(/\.md$/i, '');
	return '/' + noExt.split('/').map(encodeRouteSegment).join('/') + (isMd ? '.html' : '');
}

export function lookupTarget(name: string, ctx: ObsidianSyntaxContext | null): string {
	if (!ctx) {
		return '';
	}
	const n = name.replace(/^\.\//, '').split('\\').join('/');
	const noExt = n.replace(/\.md$/i, '');
	let hit = ctx.byRel.get(n.toLowerCase())
		|| ctx.byRel.get(noExt.toLowerCase() + '.md')
		|| ctx.byRel.get(noExt.toLowerCase());
	if (!hit) {
		const base = noExt.split('/').pop() || noExt;
		hit = ctx.byName.get(base.toLowerCase());
	}
	return hit || '';
}

// 链接文本写入 [label](href) 前转义 markdown 结构字符：title/别名含 [ ] | 时会产出破碎链接，
// 表格单元内未转义的 | 还会破坏列结构（转义后表格外渲染为字面 |，语义不变）
function escapeLinkLabel(label: string): string {
	return label.replace(/[\[\]|]/g, ch => '\\' + ch);
}

// [[目标]] / [[目标|别名]] / [[目标#标题]] / [[目标#标题|别名]] → 标准 markdown 链接
// ![[图片]] → 图片嵌入；解析不到或非图片嵌入时保留原文
export function convertWikiLinks(text: string, ctx: ObsidianSyntaxContext | null): string {
	return text.replace(/(!?)\[\[([^\[\]\n]+)\]\]/g, (whole, bang: string, innerRaw: string) => {
		try {
			let inner = innerRaw;
			let alias: string | null = null;
			const barIdx = inner.indexOf('|');
			if (barIdx >= 0) {
				alias = inner.slice(barIdx + 1).trim();
				// 表格中别名分隔符写作 \|，去掉目标名末尾的转义反斜杠后再查找
				inner = inner.slice(0, barIdx).replace(/\\$/, '');
			}
			let name = inner.trim();
			let anchor = '';
			const hashIdx = name.indexOf('#');
			if (hashIdx >= 0) {
				anchor = name.slice(hashIdx + 1).trim();
				name = name.slice(0, hashIdx).trim();
			}
			// 块引用（^xxxx）无法可靠映射，保留原文
			if (anchor.startsWith('^')) {
				return whole;
			}
			let rel = '';
			if (name) {
				rel = lookupTarget(name, ctx);
			} else if (ctx && ctx.current) {
				// [[#本页锚点]]
				rel = ctx.current;
			}
			if (!rel) {
				return whole;
			}
			const href = routeFromRel(rel);
			// 锚点保持原始（未 percent 编码）形式，与 VitePress 自身 permalink 的 href="#中文标题" 一致；
			// slugify 产物不含空白/括号/#，直接写入链接目的地安全；slug 为空（纯符号标题）则不加 #。
			const slug = anchor ? slugify(anchor) : '';
			const anchorSuffix = slug ? '#' + slug : '';
			const baseName = (name.split('/').pop() || name).replace(/\.(md|png|jpe?g|gif|svg|webp|bmp)$/i, '');
			// 显示值优先级：显式别名 > 目标笔记的 title 属性 > 文件名（仅 md 笔记，图片 alt 不用 title）
			const noteTitle = /\.md$/i.test(rel) ? (ctx?.titleByRel?.get(rel.toLowerCase()) || '') : '';
			const stem = noteTitle || baseName;
			const label = alias && alias ? alias : (anchor ? (stem ? stem + ' > ' + anchor : anchor) : stem);
			if (bang === '!') {
				if (IMAGE_EXT_REGEX.test(rel)) {
					return '![' + escapeLinkLabel(label) + '](' + href + ')';
				}
				// md 嵌入或非图片嵌入无法直接转换，保留原文
				return whole;
			}
			if (IMAGE_EXT_REGEX.test(rel)) {
				return '[' + escapeLinkLabel(label) + '](' + href + ')';
			}
			return '[' + escapeLinkLabel(label) + '](' + href + anchorSuffix + ')';
		} catch (e) {
			return whole;
		}
	});
}

// Obsidian callout → VitePress 容器；GitHub Alert 类型原样保留
export function convertCallouts(text: string): string {
	const lines = text.split('\n');
	const out: string[] = [];
	let i = 0;
	while (i < lines.length) {
		const header = lines[i].match(/^> {0,1}\[!(\w+)\]([+-])? {0,1}(.*)$/);
		if (!header) {
			out.push(lines[i]);
			i++;
			continue;
		}
		const type = header[1].toLowerCase();
		const fold = header[2];
		const title = (header[3] || '').trim();
		const start = i;
		const body: string[] = [];
		let j = i + 1;
		for (; j < lines.length; j++) {
			if (/^>/.test(lines[j])) {
				body.push(lines[j].replace(/^> {0,1}/, ''));
			} else {
				break;
			}
		}
		i = j;
		if (!fold && GITHUB_ALERT_TYPES.indexOf(type) >= 0) {
			// VitePress 原生支持，原样输出
			for (let k = start; k < j; k++) {
				out.push(lines[k]);
			}
			continue;
		}
		const targetType = fold ? 'details' : (CALLOUT_TYPE_MAP[type] || 'info');
		const displayTitle = title ? title : header[1];
		out.push('::: ' + targetType + ' ' + displayTitle);
		// 嵌套 callout 递归处理
		const inner = convertCallouts(body.join('\n'));
		const innerLines = inner.split('\n');
		for (const line of innerLines) {
			out.push(line);
		}
		out.push(':::');
	}
	return out.join('\n');
}

// 标准 markdown 图片 ![alt](src) 的相对路径按 Obsidian 全库文件名解析习惯重写为站点路由：
// 如 Bases 导出产物的 (bases-noshadow.png#interface) 在站点上按相对路径会死链。
// 绝对路径 / URL / 带 title / 解析不到的均保留原文，不产生死链；#fragment 为 Obsidian 图片尺寸提示，重写时去掉。
const MD_IMAGE_REGEX = /!\[([^\]\n]*)\]\(([^)\n]+)\)/g;
export function convertMarkdownImages(text: string, ctx: ObsidianSyntaxContext | null): string {
	if (!ctx) {
		return text;
	}
	return text.replace(MD_IMAGE_REGEX, (whole, alt: string, srcRaw: string) => {
		const src = srcRaw.trim();
		if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(src) || /\s/.test(src)) {
			return whole;   // 带协议 / 绝对路径 / 锚点 / 含 title，不处理
		}
		const pathPart = src.split('#')[0].split('?')[0];
		if (!pathPart || !IMAGE_EXT_REGEX.test(pathPart)) {
			return whole;
		}
		const rel = lookupTarget(pathPart, ctx);
		return rel ? '![' + alt + '](' + routeFromRel(rel) + ')' : whole;
	});
}

// markdown 链接/图片的"尖括号目的地"语法 [text](<dest>)（如 Web Clipper 产出的 [lock](<https://…>)）：
// 渲染后 <...> 会原样进入 HTML，被 Vue 编译器误认为标签而报 "Illegal '/' in tags" 阻塞构建。
// 这里剥离目的地尖括号，并将空白与 Markdown 目的地分隔符编码（否则会截断或破坏链接解析）。
// 仅匹配"< 紧跟 ( 、> 紧跟 、且目的地以协议 / 路径字符开头"的保守形态，不动正文中的 HTML 标签（<b>、<br/>）、
// 自动链接（<https://…>）与中文括号提醒（如 [z](<不匹配>)）；含换行的（非目的地）不匹配。
const ANGLE_DEST_REGEX = /(!\[[^\[\]\x0a]*\]|\[[^\[\]\x0a]*\])\(<([a-zA-Z][a-zA-Z0-9+.-]*:[^<>\x0d\x0a]*|[0-9a-zA-Z/_.%~+-][^<>\x0d\x0a]*)>\)/g;
export function unwrapAngleDestinations(text: string): string {
	return text.replace(ANGLE_DEST_REGEX, (whole, label: string, dest: string) => {
		const safeDest = dest
			.replace(/\s/g, '%20')
			.replace(/[!'()*]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
		return label + '(' + safeDest + ')';
	});
}

// Obsidian 中独占整行的链接（wiki 链接或原生 markdown 链接），导出后应各自成行：
// markdown 默认把相邻非空行的单个换行当软换行（渲染成空格），与 Obsidian 严格换行不一致，
// 故给"整行仅由链接组成"的行补硬换行（行尾两空格）。含正文的行、行内链接、列表项(- / * / 1.)、
// 标题、表格(|)、引用(>) 等均不匹配，保持原有不换行行为不受影响。
const LONE_LINK_LINE = /^ *(?:\[[^\]]*\]\([^)]*\) *)+\r?$/;
function breakLoneLinkLines(text: string): string {
	const lines = text.split('\n');
	for (let i = 0; i < lines.length - 1; i++) {
		const cur = lines[i];
		if (lines[i + 1].trim() === '') {
			continue;   // 下一行是空行 → 本行已是段落末，段落分隔天然换行
		}
		// CRLF 文件按 '\n' 切分后行尾残留 '\r'：匹配容忍 \r，硬换行两空格须插在 \r 之前，
		// 否则正则锚定与追加双双落空，Windows 笔记上该特性静默失效
		if (LONE_LINK_LINE.test(cur)) {
			const cr = cur.endsWith('\r') ? '\r' : '';
			const bare = cr ? cur.slice(0, -1) : cur;
			if (!/ {2}$/.test(bare)) {
				lines[i] = bare + '  ' + cr;
			}
		}
	}
	return lines.join('\n');
}

export interface TransformOptions {
	strictLineBreaks?: boolean;   // 默认 true：整行仅链接时补硬换行；false 保持原生软换行
	codeLangStats?: CodeLangStats; // 传入时收集围栏语言标的改写记录（Obsidian/Prism 写法 → Shiki ID）
}

const FRONTMATTER_REGEX = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

// 正文含 {{ }}（如 Web Clipper 模板变量、语法示例）会被 VitePress 的 Vue 编译器
// 误解析为插值表达式，整体用 v-pre 容器包裹以跳过模板编译；frontmatter 保持在包裹之外。
// 代码块内的 {{ 同样会触发编译错误，故检测范围含代码段。
// 围栏长度取正文最长冒号串 +1（至少 3）：markdown-it-container 要求外层围栏严格长于内层才能嵌套，
// 同长 ::: 会被 callout 转换产物或正文的 ::: 示例提前闭合，导致整篇结构错位。
function wrapMustaches(text: string): string {
	const fmMatch = text.match(FRONTMATTER_REGEX);
	const fm = fmMatch ? fmMatch[0] : '';
	const body = text.slice(fm.length);
	if (body.indexOf('{{') < 0) {
		return text;
	}
	let longest = 2;
	const colons = body.match(/:{3,}/g);
	if (colons) {
		for (const run of colons) {
			if (run.length > longest) {
				longest = run.length;
			}
		}
	}
	const fence = ':' + ':'.repeat(longest);
	return fm + (fm ? '\n' : '') + fence + ' v-pre\n' + body.replace(/\s+$/, '') + '\n' + fence + '\n';
}

export function transformMarkdown(content: string, ctx: ObsidianSyntaxContext | null, options?: TransformOptions): string {
	const strictLineBreaks = !options || options.strictLineBreaks !== false;
	const segments = splitSegments(content, options ? options.codeLangStats : undefined);
	const result: string[] = [];
	for (const seg of segments) {
		if (seg.code) {
			// frontmatter 段以 --- 开头，围栏语言重写不会命中
			result.push(seg.text);
			continue;
		}
		// 先转 callout（容器内部内容随之变成普通文本），再统一转 wiki 链接；
		// 接着剥链接目的地尖括号，最后修正 markdown 图片相对路径（使其能命中尖括号内的相对路径）
		let text = convertCallouts(seg.text);
		text = convertWikiLinks(text, ctx);
		text = unwrapAngleDestinations(text);
		text = convertMarkdownImages(text, ctx);
		if (strictLineBreaks) {
			text = breakLoneLinkLines(text);
		}
		// 所有语法转换在「行内 code 已被占位符替换」的文本上进行，最后回填原文
		result.push(restoreProtectedFences(restoreInlineCode(text, seg.inlineCodes), seg.protectedFences));
	}
	return wrapMustaches(result.join('\n'));
}
