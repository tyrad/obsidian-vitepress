# Obsidian Vitepress Plugin   [中文文档](./README_zh.md)

Obsidian Vitepress Plugin is a flexible tool that allows you to easily preview and compile your .md files using VitePress or other static site generators (Hugo, Hexo, Docusaurus) in Obsidian.

> Beyond syncing and live preview, the plugin exports your vault as a deploy-ready VitePress site: Obsidian syntax transformation, auto-generated `config.mts` and home page, site configuration through the root `index.md`, and note `title` as the default link label. See [Site Export Enhancements](#site-export-enhancements).

## Installation

### Community Plugin Store

This Plugin can be installed through the community plugin browser in Obsidian.

### Manual Installation

Download `main.js`, `manifest.json`, and `styles.css` from the [release](https://github.com/tyrad/obsidian-vitepress/releases) page and place them in `<vault>/.obsidian/plugins/obsidian-vitepress` directory.

## Configuration

### Required Settings

![Settings](./demo/setting1-en.png)

- `Publish Content`: Select the top level directories or files to be previewed or published using VitePress
- `Directory Settings`:
	- `VitePress Path`: Path to VitePress on your local machine
	- `VitePress srcDir Path`: Location of VitePress [src directory](https://vitepress.dev/reference/site-config#srcdir)

> **VitePress version**: the site export and the generated `config.mts` are validated against VitePress 1.x, and the heading anchor algorithm is aligned with vitepress 1.6.4 (see the `slugify` comment in `src/transform/obsidianSyntax.ts`). The plugin neither installs nor pins the VitePress version used by your project; it only runs the commands configured in the settings.

### Advanced Settings

![Advanced Settings](./demo/setting2-en.png)

- `Clear srcDir directory before executing the command`: clear the target directory before each sync to avoid leftover files (it deletes everything already there). Note: when the resolved `.vitepress` directory sits inside srcDir (the `docs/.vitepress` layout), clearing also removes `.vitepress` with it, and the keep-handwritten-files protection of the next toggle does not apply there; turn this toggle off in that layout, or place `.vitepress` outside the content root
- `Clean the .vitepress directory before executing the command`: before each sync the plugin deletes only config files carrying its auto-generation marker inside the resolved `.vitepress` directory (see [Generated config.mts and Home Page](#generated-configmts-and-home-page)). All other files and directories, including `cache`/`temp`/`dist`, are kept because their names do not prove plugin ownership. When off, nothing is deleted and the plugin only rewrites the `config.mts` it generated
- `Filter obsidian files or directories`: regex used to skip files, `^_` by default (ignores files starting with an underscore), e.g. `tmp|draft`
- `Auto sync file`: watch file changes and sync live in development mode (only `.md` files and directories trigger it, and changes written into srcDir inside the vault no longer re-trigger the sync); turn it off to refresh manually
- `Parsing "dataview"` / `Parsing dataviewjs`: expand Dataview code blocks into query results, requires the Dataview plugin (DOM operations are not supported in dataviewjs)
- `Link lines break`: when on, a line containing only links renders on its own line (matching Obsidian); when off, native Markdown behaviour is kept
- `Vitepress fixed directory`: a directory outside the vault whose files (e.g. shared images) are merged into the publish directory on every sync; a top-level `.vitepress` entry (e.g. `theme/`) is instead merged into the resolved `.vitepress` directory, so it keeps working whichever layout you use

### Custom Command Configuration

The plugin now supports configurable commands, allowing you to use other static site generators beyond VitePress:

- **Development Command**: Command to start local preview server (default: `npm run docs:dev`)
- **Build Command**: Command to generate static files (default: `npm run docs:build`)
- **Preview Command**: Command to preview built site (default: `npm run docs:preview`)

**Supported Static Site Generators**:
- **Hugo**: `/opt/homebrew/bin/hugo serve`
- **Hexo**: `npx hexo server`
- **Docusaurus**: `npm start`
- **Custom**: Any command-line static site generator

When the configured command is recognized as VitePress, the plugin generates the VitePress config and home page. For other generators it only performs the generic file/static-directory sync: it does not create, rewrite, or clean `.vitepress` files and does not replace `index.md` with a VitePress home page.

This flexibility allows you to use the plugin with your preferred static site generator while maintaining the same workflow.

## Usage

### Sidebar Button

![Sidebar Button](./demo/aside-button.png)

Click to start or stop `vitepress dev` and open the VitePress homepage in your browser.

![Preview Action](./demo/action-preview.gif)

### Top Bar Button

Click to copy the current document to the VitePress srcDir directory and preview it.

![Preview Action 2](./demo/action-preview2.gif)

### Commands

![Commands](./demo/commands.png)

Commands are now customizable through the Custom Command Configuration settings.

- `Show log`: Open the log window for this plugin
- `vitepress build`: Execute the build command `npm run docs:build` in the VitePress directory
- `vitepress preview`: Execute the preview command `npm run docs:preview` in the VitePress directory
- `vitepress preview close`: Close VitePress preview
- `vitepress publish`: Open a new terminal window and run the publish script specified in the settings

## Site Export Enhancements

Beyond syncing and previewing, the plugin turns the VitePress project into a deploy-ready state on every export, so you never have to maintain the config by hand.

### Obsidian Syntax Transformation

While files are copied into srcDir, Obsidian-specific syntax is converted to VitePress-compatible Markdown:

- `[[note]]`, `[[note|alias]]`, `[[note#heading]]`, `[[#heading]]` → standard links, anchors follow VitePress slug rules
- `![[image.png]]` → image embed; unresolved targets and non-image embeds keep the original text so no dead links are produced
- `> [!note]` callouts → VitePress containers. Obsidian-only types are mapped as `abstract`/`summary`/`tldr`/`todo` → `info`, `success` → `tip`, `question`/`bug` → `warning`, `failure` → `danger`, `example`/`quote` → `details`; `note`/`tip`/`important`/`warning`/`caution` are GitHub Alerts and stay untouched (collapsible `+`/`-` variants become `details`)
- Code fence languages are mapped to Shiki-supported identifiers on export (Obsidian highlights with Prism, VitePress with Shiki, and the two tables differ): known aliases such as `sshconfig` → `ssh-config`, `htaccess` → `apache`, `mathjax` → `latex` are rewritten, and labels Shiki does not bundle at all (e.g. `cron`, `sudoers`) fall back to `text`. Fences whose info string carries VitePress modifiers (`:line-numbers`, `-vue`, `=N`) and bare fences are left untouched, and the rewrite summary is printed in the export log
- The code inside fences, inline `code` spans and the frontmatter blocks are never rewritten, so syntax examples stay intact; block references like `[[note#^blockid]]` cannot be mapped reliably and keep the original text
- Relative paths of standard Markdown images `![alt](image.png)` are resolved by file name across the vault and rewritten to site routes (the Obsidian `#xxx` image-size fragment is dropped in the process); URLs, absolute paths and unresolved targets stay untouched
- Angle-bracket link destinations (e.g. `[text](<https://…>)` produced by Web Clipper) are unwrapped and the destination is percent-encoded on export, so the Vue template compiler no longer fails
- When the body contains `{{`, the whole page is wrapped in a `::: v-pre` container to skip Vue template compilation (the frontmatter stays outside the wrap); documents without `{{` are left alone
- `.md` files that are not valid UTF-8 (e.g. GBK) skip the dataview expansion and the syntax transform and are copied byte-for-byte to avoid corruption; the root `index.md` must be UTF-8 to serve as the home page, otherwise the plugin falls back to the generated home page and asks you to re-save it as UTF-8

### Generated config.mts and Home Page

The `.vitepress` location is resolved on every export, because VitePress reads `<root>/.vitepress/config.mts` where `root` is the content directory passed on its command line (`vitepress dev docs` → `docs/.vitepress`, plain `vitepress dev` → project root). When the configured build command is a recognizable `vitepress` invocation (directly or through an npm/pnpm/yarn script), its content root takes precedence. Otherwise the plugin checks `<vitepressDir>/.vitepress` and `<srcDir>/.vitepress` in order and takes whichever already exists; when neither exists it falls back to `<srcDir>/.vitepress`, the official convention. The resolved path is printed in the export log, and the generated `srcDir` value inside the config is derived from the same location so the two always agree.

The resolved `<...>/.vitepress/config.mts` is rewritten on every export:

- Base keys (`srcDir`, `title`, `description`, `ignoreDeadLinks`) are generated by the plugin, and the site name carries over from the existing config
- `themeConfig.nav` follows the top level directories, prefixed by a `Home` entry whose label follows the plugin's UI language; `themeConfig.sidebar` mirrors the real folder structure (up to 6 levels deep), and an `index.md` inside a folder is promoted to that group's link
- Loose `.md` files sitting at the srcDir root (outside any top level directory, `index.md` excluded) are still built as pages by VitePress but never enter the generated nav/sidebar; to give them an entry, move them into a top level directory or declare nav/sidebar under `config.themeConfig` in the root `index.md`
- An existing config file in any extension VitePress accepts (`config.{js,mjs,ts,mts}`, `config/index.*`) that lacks the plugin's auto-generation marker is treated as hand-written: it would shadow the generated `config.mts`, so the plugin never writes one and only logs that it skipped
- When the vault has no root `index.md`, the plugin generates a `layout: home` page in srcDir (one feature per top level directory); the generated page carries the auto-generation marker, and a hand-written `index.md` already in srcDir is never overwritten

### Configure the Site from the Root index.md

Create `index.md` in the vault root: it is exported as the site home page, and the `config` key of its frontmatter drives the VitePress configuration:

```yaml
---
layout: home          # page level, never enters config
config:
  title: My Site      # declared first level keys replace generated values
  themeConfig:        # merged key by key
    logo: /logo.png
    nav:
      - {text: Docs, link: /docs/}
---
```

| What you write | Result |
| --- | --- |
| Keys absent from `config` | Filled in by the plugin (`srcDir`, `ignoreDeadLinks`, …) |
| A first level key under `config` | Replaces the generated value as a whole |
| Keys inside `config.themeConfig` | Merged one by one: setting only `logo` keeps the generated `nav` and `sidebar` |
| `config.themeConfig.nav` / `sidebar` | Once declared, they replace the generated lists entirely — entries are never mixed |
| `sidebar:` (left empty) | Emits `sidebar: null`, i.e. no sidebar |
| Other top level frontmatter keys | Page level, kept in the home page only |

The exported `index.md` has the `config` key stripped (the plugin reads it, the site does not need it). `srcDir` may not be the vault root: to avoid rewriting your source notes, the export is cancelled by a safety check when the two directories are the same. A `config.srcDir` override is resolved relative to the directory containing `.vitepress` and must resolve to the published srcDir itself; nested content roots are rejected because export, navigation, and homepage generation all target the published directory. A `config.outDir` override must stay inside the VitePress project and may not overlap srcDir, the vault, the project root, or the `.vitepress` directory. Both paths are checked through symbolic links before any cleaning or copying starts; unsafe values cancel the export. `config.extends`, `config.vite`, `config.cacheDir`, and `config.tempDir` are not allowed in frontmatter because they can bypass the final filesystem-boundary checks.

### Note title as the Link Label

When a note declares `title` in its frontmatter:

- Wiki links pointing at that note show the title by default: `[[deploy]]` → `[Production Deployment Guide](/ops/deploy.html)`
- Sidebar leaf entries use the title as well; an explicit alias `[[note|alias]]` still wins
- Directory group labels keep the folder name, and ordering always follows the file name, so numeric prefixes such as `01-` and `02-` keep their meaning

## Support

If you find this plugin helpful, please consider giving it a ⭐ on GitHub! Your support helps improve the plugin and lets others discover it.

# License

MIT
