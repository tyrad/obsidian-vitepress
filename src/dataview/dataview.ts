import {getAPI} from "obsidian-dataview";
import type {DataviewApi} from "obsidian-dataview";
import {App} from "obsidian";
import * as fs from "fs";
import * as path from "path";
import {sep} from "path";
import {readdirSync} from "fs";
import ObsidianPlugin from "../main";
import {createSyntaxContext, transformMarkdown, stripFrontmatterKeys, FRONTMATTER_CONFIG_KEY, ObsidianSyntaxContext} from "../transform/obsidianSyntax";
import {CodeLangStats} from "../transform/codeLang";
import {walkFiles} from "../generate/siteFiles";
import {ConsoleType} from "../modal/consoleModal";

// 比较真实路径时解析目标路径已有的祖先目录：目标尚不存在，realpathSync(dest) 会直接失败，
// 但 dest 可能经已存在的符号链接落到 src 内，不能只做词法相对路径判断
function realPathForComparison(target: string): string {
	let current = path.resolve(target);
	const suffix: string[] = [];
	while (true) {
		try {
			return path.join(fs.realpathSync(current), ...suffix.reverse());
		} catch (e) {
			const parent = path.dirname(current);
			if (parent === current) {
				return path.resolve(target);
			}
			suffix.unshift(path.basename(current));
			current = parent;
		}
	}
}

export class DataviewActions {
	private dataViewApi: DataviewApi;
	private readonly app: App
	private readonly plugin: ObsidianPlugin;
	// 导出会话内共享的全库扫描结果（文件列表 + title）：仅依赖发布列表与忽略规则，
	// 若每个 .md 拷贝时都重新 walk 会是 O(N²) 同步 IO；每轮导出/同步事件开始时失效重建
	private syntaxScanCache: { files: string[], titles: Map<string, string> } | null = null;
	// 导出会话内累计的围栏语言标改写统计（from→to→次数），每轮导出开始时清零、结束时汇总打日志
	private fenceLangStats: CodeLangStats = {};

	invalidateSyntaxCache() {
		this.syntaxScanCache = null;
		this.fenceLangStats = {};
	}

	getFenceLangStats(): CodeLangStats {
		return this.fenceLangStats;
	}

	constructor(app: App, plugin: ObsidianPlugin) {
		this.app = app;
		this.plugin = plugin
		this.dataViewApi = getAPI(app);
		if (!this.dataViewApi) {
			console.error("Dataview API not found");
		}
	}

	async copyFileSyncRecursive(
		src: string,
		dest: string,
		isCopyDir = false,
		regexText = '') {
		// 与 walkFiles 保持同一发布边界：顶层入口和递归条目都不跟随符号链接。
		const sourceStat = fs.lstatSync(src);
		if (sourceStat.isSymbolicLink()) {
			return;
		}
		if (!sourceStat.isFile() && !sourceStat.isDirectory()) {
			throw new Error('copy source must be a regular file or directory: ' + src);
		}
		const srcAbs = realPathForComparison(src);
		const destAbs = realPathForComparison(dest);
		if (!path.relative(srcAbs, destAbs)) {
			throw new Error('Source and destination paths are the same, copy cancelled for safety');
		}
		if (isCopyDir) {
			const rel = path.relative(srcAbs, destAbs);
			if (rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)) {
				throw new Error('Refusing to copy a directory into itself: ' + src + ' -> ' + dest);
			}
		}
		fs.mkdirSync(path.dirname(dest), {recursive: true})
		if (regexText && this.mathPrefix(src, regexText)) {
			//console.log('忽略拷贝，' + src)
			return
		}
		if (isCopyDir) {
			// 逐条目递归而非整目录 cpSync：空忽略规则时 cpSync 会绕过 .md 语法转换，
			// 与文档承诺不符；先建目录本身以保留空目录结构
			fs.mkdirSync(dest, {recursive: true})
			const content = readdirSync(src, {withFileTypes: true})
			for (const file of content) {
				if (file.isSymbolicLink()) {
					continue;
				}
				await this.copyFileSyncRecursive(src + sep + file.name, dest + sep + file.name, file.isDirectory(), regexText)
			}
		} else {
			await this.copyFileSync(src, dest);
		}
	}

	mathPrefix(path: string, regexText: string) {
		const name = path.split(sep).pop();
		if (name) {
			return new RegExp(regexText).test(name)
		}
		return false;
	}

	async copyFileSync(src: string, dest: string, tail?: string) {
		if (this.dataViewApi) {
			this.dataViewApi = getAPI(this.app);
		}
		const dv = this.dataViewApi;
		const isMd = /\.md$/i.test(src);
		let data = '';
		if (isMd) {
			const buf = fs.readFileSync(src);
			data = buf.toString('utf8');
			// 往返校验：合法 UTF-8 解码后再编码应还原出完全相同的字节；
			// 不一致说明读入时已发生 U+FFFD 替换（GBK 等遗留编码），任何读改写都是有损的
			if (!Buffer.from(data, 'utf8').equals(buf)) {
				const msg = `not valid UTF-8, skip dataview & syntax transform, fallback to byte copy: ${src}`;
				console.warn(msg);
				try {
					this.plugin.vitePressCmd?.consoleModal?.appendLogResult(msg, ConsoleType.Warning);
				} catch (e) {
					// 日志面板未就绪时仅留在 devtools console
				}
				fs.mkdirSync(path.dirname(dest), {recursive: true});
				fs.copyFileSync(src, dest);
				return;
			}
		}
		const originalData = data;
		if (isMd && this.isVaultRootIndexMarkdown(src)) {
			// `config:` 只供插件生成 config.mts，不应出现在站点首页产物里
			data = stripFrontmatterKeys(data, [FRONTMATTER_CONFIG_KEY]);
		}
		if (isMd && (this.plugin.settings.useDataView || this.plugin.settings.useDataViewJs) && dv) {
			// 这部分代码参考了： https://github.com/udus122/dataview-publisher
			const CODEBLOCK = /```(?<language>.+)?\n(?<query>[\s\S]*?)```/gm;
			const CODEBLOCK_REGEX = /```(?<language>.+)?\n(?<query>[\s\S]*?)```/m;
			const match = data.match(CODEBLOCK);
			if (match) {
				for (const mmText of match) {
					const match = mmText.match(CODEBLOCK_REGEX);
					if (match && match.length) {
						const language = match.groups?.language?.trim() ?? "";
						const query = match.groups?.query?.trim() ?? "";
						try {
							// @ts-ignore
							const workspace = this.app.vault.adapter.basePath;
							const srcRelativePath = src.replace(new RegExp("^" + workspace + "/"), "")
							if (language === 'dataview' && this.plugin.settings.useDataView) {
								const result = await dv.tryQueryMarkdown(query, srcRelativePath);
								data = data.replace(match[0], result)
							}
							// 暂不支持dataviewjs dom相关的操作：例如`.paragraph`等。
							if (language === 'dataviewjs' && this.plugin.settings.useDataViewJs) {
								const result = eval(query);
								data = data.replace(match[0], result);
							}
						} catch (err) {
							console.error(err);
							data = data.replace(match[0], `\`\`\`\nDataview:${err.message}\n\`\`\``);
						}
					}
				}
			}
		}
		if (isMd) {
			try {
				const ctx = this.buildSyntaxContext(src);
				data = transformMarkdown(data, ctx, {strictLineBreaks: this.plugin.settings.strictLineBreaks, codeLangStats: this.fenceLangStats});
			} catch (err) {
				console.error('obsidian syntax transform failed', err);
			}
			fs.mkdirSync(path.dirname(dest), {recursive: true});
			if (data === originalData && !tail) {
				// 未经过任何改写：回退为字节拷贝，避免非 UTF-8 遗留文件被 utf8 读改写有损重写
				fs.copyFileSync(src, dest);
			} else {
				// tail（如首页产物的生成标记）随正文同一次写出：独立的 appendFile 是第二次 IO，
				// 中途失败会让产物丢标记，下一轮被误判为用户手写文件而永久跳过
				fs.writeFileSync(dest, data + (tail || ''), {encoding: 'utf8'});
			}
		} else {
			fs.copyFileSync(src, dest);
		}
	}

	/** src 是否为笔记仓库根目录的 index.md（站点首页源文件） */
	private isVaultRootIndexMarkdown(src: string): boolean {
		try {
			// @ts-ignore
			const basePath: string = this.app.vault.adapter.basePath;
			return !!basePath && path.resolve(src) === path.resolve(basePath, 'index.md');
		} catch (e) {
			return false;
		}
	}

	private buildSyntaxContext(src: string): ObsidianSyntaxContext | null {
		try {
			// @ts-ignore
			const basePath: string = this.app.vault.adapter.basePath;
			// 用 path.relative 归一化：字符串前缀拼接在 Windows（sep='\\' 与 '/' 混用）下会匹配失败，
			// 导致 ctx.current 恒为空、[[#页内锚点]] 静默失效
			let rel = '';
			if (basePath) {
				const r = path.relative(basePath, src);
				if (r && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r)) {
					rel = r.split(path.sep).join('/');
				}
			}
			if (!this.syntaxScanCache) {
				const settings = this.plugin.settings;
				const files: string[] = [];
				for (const item of settings.publishedContentList) {
					const name = (item.name || '').split('\\').join('/').replace(/\/+$/, '');
					if (!name) {
						continue;
					}
					walkFiles(basePath + '/' + name, name, settings.ignoreFileRegex, files);
				}
				// 根 index.md 由 exportRootIndex 单独导出为首页，不在发布列表扫描范围内；
				// 补入缓存使 [[index]] 类链接能解析到首页路由
				this.appendRootIndexFile(files, basePath, settings.ignoreFileRegex);
				this.syntaxScanCache = {files, titles: this.buildTitleMap(files)};
			}
			const {files, titles} = this.syntaxScanCache;
			return createSyntaxContext(files, rel, titles);
		} catch (err) {
			console.error('build syntax context failed', err);
			return null;
		}
	}

	/** 若仓库根目录存在将被导出为首页的 index.md（未被忽略规则过滤），补入扫描文件列表 */
	private appendRootIndexFile(files: string[], basePath: string, ignoreRegexText: string): void {
		if (!basePath || files.some(f => f.toLowerCase() === 'index.md')) {
			return;
		}
		try {
			// Windows/macOS 大小写不敏感文件系统上 existsSync 对 Index.md 也会命中，按目录列表精确名核对
			const entries = fs.readdirSync(basePath);
			if (entries.indexOf('index.md') < 0) {
				return;
			}
			let reg: RegExp | null = null;
			try {
				reg = ignoreRegexText ? new RegExp(ignoreRegexText) : null;
			} catch (e) {
				reg = null;
			}
			// 被忽略则首页不会导出，链接保持原文，避免补入后产生死链
			if (reg && reg.test('index.md')) {
				return;
			}
			files.push('index.md');
		} catch (e) {
			// 补入失败不影响主流程，退化为 [[index]] 保持原文
		}
	}

	/**
	 * 收集发布范围内各笔记 frontmatter 的 title，供链接默认显示值使用。
	 * 走 metadataCache 索引（内存读取）；结果随 syntaxScanCache 每导出会话仅构建一次。
	 */
	private buildTitleMap(files: string[]): Map<string, string> {
		const titles = new Map<string, string>();
		const cache = this.app.metadataCache;
		if (!cache) {
			return titles;
		}
		for (const rel of files) {
			if (!/\.md$/i.test(rel) || titles.has(rel.toLowerCase())) {
				continue;
			}
			try {
				// @ts-ignore
				const meta = typeof cache.getCache === 'function' ? cache.getCache(rel) : null;
				const raw = meta && meta.frontmatter ? meta.frontmatter.title : undefined;
				let title = '';
				if (typeof raw === 'string') {
					title = raw.trim();
				} else if (Array.isArray(raw) && raw.length) {
					// [[x]] 之类的链接值不可用作显示文本，只接受纯量
					title = typeof raw[0] === 'string' ? raw[0].trim() : '';
				}
				if (title) {
					titles.set(rel.toLowerCase(), title);
				}
			} catch (e) {
				// 单篇元数据异常不影响整体，退化为文件名
			}
		}
		return titles;
	}
}
