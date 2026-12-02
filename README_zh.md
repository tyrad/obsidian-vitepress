# Obsidian Vitepress Plugin  [英文文档](./README.md)

本插件是一个灵活的工具，用于在 Obsidian 中方便快捷地调用 VitePress 或其他静态站点生成器（Hugo、Hexo、Docusaurus）预览 .md 文件或编译发布到你的个人网站。

> 除了同步与实时预览，本插件还能把笔记库导出为可直接部署的 VitePress 站点：Obsidian 语法转换、自动生成 `config.mts` 与首页、根目录 `index.md` 配置站点、`title` 属性作为链接显示值，详见[站点导出增强](#站点导出增强)。

## 如何安装


### 从社区商店安装

Obsidian Vitepress Plugin 支持从社区插件商店下载。

### 手动安装

从 [release](https://github.com/tyrad/obsidian-vitepress/releases) 页面下载 `main.js`, `manifest.json`, `styles.css` ，并将其放到 `<vault>/.obsidian/plugins/obsidian-vitepress` 目录下。

## 如何配置

### 必要的设置

![](./demo/setting1.png)

如图所示：
- `发布内容`：选择哪些一级目录或文件需要使用 VitePress 预览发布
- `目录设置`：
	- `VitePress 路径`：本机 VitePress 目录位置
	- `VitePress 的 srcDir 路径`：VitePress [src目录](https://vitepress.dev/reference/site-config#srcdir)位置

> **VitePress 版本**：站点导出与生成的 `config.mts` 基于 VitePress 1.x 验证，标题锚点算法对齐 vitepress 1.6.4（见 `src/transform/obsidianSyntax.ts` 的 `slugify` 注释）。插件不会安装、也不会锁定你本地工程的 VitePress 版本，只按设置里配置的命令调用它。

### 高级设置

![](./demo/setting2.png)

- `执行命令时，先清空 srcDir 目录`：每次同步前清空目标目录，避免旧文件残留（会删除目标目录中的所有现有内容）。注意：若解析出的 `.vitepress` 目录位于 srcDir 内部（如 `docs/.vitepress` 布局），清空会连同 `.vitepress` 一并删除，其中手写主题资产不受下一个开关的保护；该布局下如需保留，请关闭本开关或把 `.vitepress` 放到内容根之外
- `执行命令时，先清理 .vitepress 目录`：每次同步前仅删除插件解析出的 `.vitepress` 目录中带自动生成标记的 config 文件（位置见[自动生成 config.mts 与首页](#自动生成-configmts-与首页)）；其他所有文件和目录（包括 `cache`/`temp`/`dist`）均保留，因为目录名不能证明其归属插件。关闭则不清理，插件只重写自己生成的 `config.mts`
- `过滤 obsidian 文件或目录`：用正则排除不同步的文件，默认 `^_`（忽略下划线开头的文件），例如 `tmp|草稿`
- `自动同步文件`：开发模式下监听文件变化实时同步（只响应 .md 文件与目录的变更，srcDir 位于库内时其产物变更不会再触发同步）；关闭后需手动刷新
- `解析 dataview` / `解析 dataviewjs`：把 Dataview 代码块展开为查询结果，需先安装 Dataview 插件（dataviewjs 不支持 DOM 操作）
- `链接整行换行`：开启后，整行仅包含链接的内容各自独占一行（贴近 Obsidian）；关闭则保持原生 Markdown 行为
- `Vitepress 固定文件目录`：库外目录，其中的文件（如公共图片）会在每次同步时合并到发布目录；若其中有顶层 `.vitepress`（如 `theme/`），则改为并入解析出的 `.vitepress` 目录，保证任何布局下主题都能生效

### 自定义命令配置

插件现在支持可配置命令，允许您使用 VitePress 以外的其他静态站点生成器：

- **开发命令**：启动本地预览服务器的命令（默认：`npm run docs:dev`）
- **构建命令**：生成静态文件的命令（默认：`npm run docs:build`）
- **预览命令**：预览构建站点的命令（默认：`npm run docs:preview`）

**支持的静态站点生成器**：
- **Hugo**：`/opt/homebrew/bin/hugo serve`
- **Hexo**：`npx hexo server`
- **Docusaurus**：`npm start`
- **自定义**：任何命令行静态站点生成器

当配置的命令可识别为 VitePress 时，插件才会生成 VitePress 配置和首页。使用其他生成器时只执行通用文件/静态目录同步：不会创建、改写或清理 `.vitepress` 文件，也不会用 VitePress 首页替换 `index.md`。

这种灵活性使您能够使用首选的静态站点生成器，同时保持相同的工作流程。

## 使用说明

### 侧栏按钮

![](./demo/aside-button.png)

点击可启动或停止 `vitepress dev`，并在浏览器打开 VitePress 的主页。

![](./demo/action-preview.gif)

### 文档顶部按钮

点击可将当前文档复制到 VitePress srcDir 目录，并进行预览。

![](./demo/action-preview2.gif)

### 命令

![](./demo/commands.png)

命令现在可以通过自定义命令配置进行自定义。

- `Show log`: 打开本插件的日志弹窗
- `vitepress build`: 将在 VitePress 目录下执行构建命令 `npm run docs:build`
- `vitepress preview`: 将在 VitePress 目录下执行预览命令 `npm run docs:preview`
- `vitepress preview close`: 关闭 VitePress 预览
- `vitepress publish`: 将打开新的终端窗口，执行设置里的发布脚本

## 站点导出增强

除了同步与预览，插件在每次导出后还会把 VitePress 工程补齐为「可直接部署」的状态，全程不需要手工维护 config。

### Obsidian 语法自动转换

拷贝到 srcDir 时，Obsidian 专有语法会转换为 VitePress 兼容 Markdown：

- `[[笔记]]`、`[[笔记|别名]]`、`[[笔记#标题]]`、`[[#标题]]` → 标准链接，锚点按 VitePress 的 slug 规则生成
- `![[图片.png]]` → 图片嵌入；解析不到目标或非图片嵌入时保留原文，避免产生死链
- `> [!note]` 等 callout → VitePress 容器。Obsidian 专有类型按 `abstract`/`summary`/`tldr`/`todo` → `info`、`success` → `tip`、`question`/`bug` → `warning`、`failure` → `danger`、`example`/`quote` → `details` 映射；`note`/`tip`/`important`/`warning`/`caution` 属于 GitHub Alert，原样保留（带 `+`/`-` 折叠标记的转为 `details`）
- 围栏代码块的语言标在导出时映射为 Shiki 认识的标识（Obsidian 用 Prism 高亮、VitePress 用 Shiki，两套语言表不同）：`sshconfig` → `ssh-config`、`htaccess` → `apache`、`mathjax` → `latex` 等按别名表改写；Shiki 各版本都没有语法的标（如 `cron`、`sudoers`）回退为 `text`。带 VitePress 修饰符（`:line-numbers`、`-vue`、`=N`）的围栏与无语言标的裸围栏不动，改写汇总会输出到导出日志
- 围栏内部代码、行内 `code` 代码片段与 frontmatter 内容一律不转换，不会误伤语法示例；`[[笔记#^块引用]]` 无法可靠映射，保留原文
- 标准 markdown 图片 `![alt](图片.png)` 的相对路径会按全库文件名解析并重写为站点路由（Obsidian 的图片尺寸提示 `#xxx` 片段随之去掉）；URL、绝对路径与解析不到的保持原样
- 链接/图片的尖括号目的地语法（如 Web Clipper 产出的 `[文本](<https://…>)`）在导出时剥离尖括号并编码目的地，避免 Vue 模板编译报错
- 正文出现 `{{` 时整页用 `::: v-pre` 容器包裹以跳过 Vue 模板编译（frontmatter 保持在包裹之外），无 `{{` 的文档不动
- 非 UTF-8（如 GBK）的 .md 文件会跳过 dataview 展开与语法转换、按字节原样拷贝以免损坏；根目录 `index.md` 则必须是 UTF-8 才能用作首页，否则回退为自动生成首页并提示转存

### 自动生成 config.mts 与首页

VitePress 从内容根目录读取 `<root>/.vitepress/config.mts`，root 由其命令行参数决定（`vitepress dev docs` → `docs/.vitepress`；无参数的 `vitepress dev` → 工程根）。因此插件每次导出时先解析 `.vitepress` 位置：若构建命令是可识别的 `vitepress` 调用（直接调用或经由 npm/pnpm/yarn script），优先采用该命令的内容根；否则依次检查 `<vitepressDir>/.vitepress`、`<srcDir>/.vitepress`，取已存在者；两者都不存在时按官方约定落在 `<srcDir>/.vitepress`。解析结果会写进导出日志，config 内生成的 `srcDir` 值也随同一位置推导，两者永远一致。

解析出的 `<...>/.vitepress/config.mts` 每次导出后重写：

- `srcDir`、`title`、`description`、`ignoreDeadLinks` 等基础项由插件生成，站点名延续现有 config
- `themeConfig.nav` 按顶层目录生成，首位为跟随插件界面语言的 Home/首页 项；`themeConfig.sidebar` 按真实目录结构嵌套（最多 6 层），目录内的 `index.md` 自动提升为该分组的链接
- srcDir 根目录下不属于任何顶层目录的散列 `.md`（`index.md` 除外）会被 VitePress 构建为页面，但不进入自动生成的 nav/sidebar；如需入口，将笔记移入任一顶层目录，或在根目录 `index.md` 的 `config.themeConfig` 中声明 nav/sidebar
- 若探测到 VitePress 接受任一扩展名的现有配置文件（`config.{js,mjs,ts,mts}`、`config/index.*`）且不含插件自动生成标记，视为手写：它会遮蔽生成的 `config.mts`，插件因此不再生成，仅在日志提示跳过
- 仓库根目录没有 `index.md` 时，插件在 srcDir 生成 `layout: home` 首页（每个顶层目录一个 feature）；生成页自带自动生成标记，srcDir 中已有的手写 `index.md` 同样不会被覆盖

### 用根目录 index.md 配置站点

在笔记仓库根目录创建 `index.md`，它会作为站点首页导出，其 frontmatter 的 `config` 键用于配置 VitePress：

```yaml
---
layout: home          # 页面级，不进 config
config:
  title: 我的站点      # 声明过的一级属性替换插件生成值
  themeConfig:        # 按其中的键逐个合并
    logo: /logo.png
    nav:
      - {text: 文档, link: /docs/}
---
```

| 写法 | 结果 |
| --- | --- |
| `config` 未声明的键 | 由插件补齐（如 `srcDir`、`ignoreDeadLinks`） |
| `config` 声明的一级键 | 整体替换插件生成值 |
| `config.themeConfig` 内的键 | 逐个合并：只写 `logo` 时，自动生成的 `nav`、`sidebar` 仍保留 |
| `config.themeConfig.nav` / `sidebar` | 一旦声明即整体替换自动生成的列表，不做条目级混合 |
| `sidebar:`（留空） | 输出 `sidebar: null`，即不启用侧边栏 |
| frontmatter 其他顶层键 | 页面级，仅留在首页，不进 config |

导出产物中的 `index.md` 会自动移除 `config` 键（它只供插件读取）。`srcDir` 不允许与仓库根目录相同：为避免覆写源笔记，两者相同时导出会因安全检查直接取消。`config.srcDir` 覆盖值相对 `.vitepress` 所在目录解析，且必须指向已发布的 srcDir 本身；不支持嵌套内容根，因为导出、导航和首页都写入已发布目录；`config.outDir` 覆盖值必须位于 VitePress 工程内，且不得与 srcDir、笔记仓库、工程根目录或 `.vitepress` 目录重叠。两类路径都会在清理或复制前解析符号链接并校验，不安全的值会取消导出。frontmatter 中的 `config.extends`、`config.vite`、`config.cacheDir` 和 `config.tempDir` 不受支持，因为它们可能绕过最终文件系统边界校验。

### 用 title 属性自定义链接显示值

笔记 frontmatter 写了 `title` 时：

- 指向该笔记的 wiki 链接默认显示该 title：`[[deploy]]` → `[生产环境部署手册](/ops/deploy.html)`
- 侧边栏叶子项的文本同样取该 title；显式别名 `[[笔记|别名]]` 优先级最高
- 目录分组标题仍用文件夹名；排序始终按文件名，不受 title 影响（保留 `01-`、`02-` 这类数字前缀的语义）

## 支持

如果这个插件对您有帮助，请考虑在 GitHub 上给它一个 ⭐！您的支持有助于改进插件，也能让更多人发现它。

# License

MIT
