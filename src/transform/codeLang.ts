// 围栏代码块语言标映射：Obsidian 惯用写法 → VitePress(Shiki) 可识别的语言 ID
// 背景：
// 1. Obsidian 编辑器用 Prism、VitePress 构建用 Shiki，两套语言表互不兼容。
//    如 sshconfig/htaccess/mathjax 在 Prism、Shiki 中都不是合法 ID/别名，
//    构建时报 "The language 'x' is not loaded, falling back to 'txt'" 且代码块无高亮；
// 2. cron/sudoers 等在两边都没有语法，映射到 text 后构建不再告警，渲染结果与回退一致；
// 3. 数据快照见 shikiLanguages.ts（shiki 2.x ∪ 4.x 的 ID 与别名全集，覆盖 vitepress 1.x 各版本）。
// 约定：
// - 仅改写 Shiki 明确支持的标（含规范 ID，别名原样保留交给 shiki 解析）；
// - 带行号/属性等复杂形态的围栏 token（```ts:line-numbers、```mdc-vue）一律不动，避免破坏后缀语义；
// - 无语言标（``` 裸围栏）不处理，VitePress 自然按 text 渲染且无告警。

import {SHIKI_LANG_IDS, SHIKI_LANG_ALIASES, EXTRA_LANG_MAP} from './shikiLanguages';

const SHIKI_ID_SET = new Set<string>(SHIKI_LANG_IDS);

// shiki 对这几个特殊标不加载语法而是直接跳过高亮，视为合法并保持原样
const PLAIN_LANGS: { [key: string]: boolean } = {text: true, txt: true, plain: true};

// 语言标可安全改写的前提：纯 word token（允许 + # . _ -，如 c++、objective-c、ssh-config）
const BARE_TOKEN_REGEX = /^[A-Za-z0-9+#._-]+$/;

/** 单个 from→to 的重写记录，count 聚合导出会话内的出现次数 */
export interface CodeLangStats {
	[key: string]: {from: string, to: string, count: number};
}

/**
 * 解析围栏语言标在 Shiki 侧的归属：
 * - keep:     Shiki 认识（规范 ID 或别名），保持原样
 * - map:      经映射表（Obsidian 惯用名 → Shiki ID）改写为 to
 * - fallback: Shiki 各版本都不认识，回退为 text（与其构建时的实际渲染效果一致）
 */
export function classifyFenceLang(raw: string): {kind: 'keep' | 'map' | 'fallback', to: string} {
	const lower = raw.toLowerCase();
	if (SHIKI_ID_SET.has(lower) || Object.prototype.hasOwnProperty.call(SHIKI_LANG_ALIASES, lower) || Object.prototype.hasOwnProperty.call(PLAIN_LANGS, lower)) {
		return {kind: 'keep', to: raw};
	}
	const mapped = EXTRA_LANG_MAP[lower];
	// 映射表的目标本身必须是 Shiki 认识的 ID，防止快照更新时引入坏映射
	if (mapped && (SHIKI_ID_SET.has(mapped) || Object.prototype.hasOwnProperty.call(SHIKI_LANG_ALIASES, mapped))) {
		return {kind: 'map', to: mapped};
	}
	return {kind: 'fallback', to: 'text'};
}

function record(stats: CodeLangStats | undefined, key: string, from: string, to: string) {
	if (!stats) {
		return;
	}
	const hit = stats[key];
	if (hit) {
		hit.count++;
	} else {
		stats[key] = {from, to, count: 1};
	}
}

/**
 * 改写一段围栏代码的开头行的语言标（仅首行；frontmatter 段以 --- 开头不会命中）。
 * 例：```sshconfig → ```ssh-config；```cron → ```text。
 * token 非纯 word（含 :line-numbers、-vue 等后缀）时不改写，整段原样返回。
 */
export function rewriteFenceOpenLine(segText: string, stats?: CodeLangStats): string {
	const match = segText.match(/^([ \t]*(?:>[ \t]*)*(?:[-+*][ \t]+|\d+[.)][ \t]+)?(?:`{3,}|~{3,})[ \t]*)([^ \t\x0d\x0a]+)/);
	if (!match) {
		return segText;
	}
	const token = match[2];
	// 纯 word 且不含 VitePress 的 `-vue` 模板编译后缀才改写：
	// 这类后缀是行为开关而非语言名，改写会丢失语义（如 mdc-vue → text）
	if (!BARE_TOKEN_REGEX.test(token) || token.indexOf('-vue') >= 0) {
		return segText;
	}
	const result = classifyFenceLang(token);
	if (result.kind === 'keep' || result.to === token) {
		return segText;
	}
	record(stats, result.kind + ':' + token.toLowerCase(), token, result.to);
	// 仅替换 token 本体，围栏标记、其间空白与行尾属性（title 等）原样保留
	return match[1] + result.to + segText.slice(match[0].length);
}

/** 汇总为可读的单行日志（语言中立，纯符号），无改写时返回空串 */
export function formatStats(stats: CodeLangStats): string {
	const keys = Object.keys(stats);
	if (!keys.length) {
		return '';
	}
	const parts = keys
		.map(k => stats[k])
		.sort((a, b) => b.count - a.count || a.from.localeCompare(b.from))
		.map(s => `'${s.from}'->'${s.to}'(x${s.count})`);
	return parts.join(', ');
}
