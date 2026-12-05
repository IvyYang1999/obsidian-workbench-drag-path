import {
  App,
  moment,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TAbstractFile,
} from "obsidian";

type PathFormat = "absolute" | "vault-relative";
type PathSeparator = "space" | "newline";

interface DropAsPathSettings {
  pathFormat: PathFormat;
  shellQuote: boolean;
  separator: PathSeparator;
  copyToClipboardFallback: boolean;
  appendTrailingSpace: boolean;
}

const DEFAULT_SETTINGS: DropAsPathSettings = {
  pathFormat: "absolute",
  shellQuote: false,
  separator: "space",
  copyToClipboardFallback: true,
  appendTrailingSpace: true,
};

type Locale = "en" | "zh";

const TEXT: Record<
  Locale,
  {
    pathFormat: string;
    pathFormatDesc: string;
    absolutePath: string;
    vaultRelativePath: string;
    shellQuotePaths: string;
    shellQuoteDesc: string;
    multiplePathSeparator: string;
    multiplePathSeparatorDesc: string;
    space: string;
    newLine: string;
    clipboardFallback: string;
    clipboardFallbackDesc: string;
    clipboardFallbackOn: string;
    clipboardFallbackOff: string;
    discordCommunity: string;
    appendTrailingSpace: string;
    appendTrailingSpaceDesc: string;
  }
> = {
  en: {
    pathFormat: "Path format",
    pathFormatDesc: "Choose what gets inserted into terminals.",
    absolutePath: "Absolute path",
    vaultRelativePath: "Vault-relative path",
    shellQuotePaths: "Shell quote paths",
    shellQuoteDesc:
      "Wrap paths for shell safety. Disabled by default so terminal drops stay visually clean.",
    multiplePathSeparator: "Multiple path separator",
    multiplePathSeparatorDesc: "Used when dragging multiple selected files or folders.",
    space: "Space",
    newLine: "New line",
    clipboardFallback: "Copy to clipboard fallback",
    clipboardFallbackDesc:
      "Also copy the dragged path text, for terminals that ignore drop text.",
    clipboardFallbackOn: "Drop as Path will also copy dragged paths.",
    clipboardFallbackOff: "Drop as Path clipboard fallback disabled.",
    discordCommunity: "Discord community",
    appendTrailingSpace: "Append trailing space",
    appendTrailingSpaceDesc:
      "Useful when dragging paths into a command already being typed.",
  },
  zh: {
    pathFormat: "路径格式",
    pathFormatDesc: "选择拖入终端时插入的路径格式。",
    absolutePath: "绝对路径",
    vaultRelativePath: "Vault 相对路径",
    shellQuotePaths: "Shell 引号包裹路径",
    shellQuoteDesc: "为 shell 安全性包裹路径。默认关闭，让拖入终端的文本保持干净。",
    multiplePathSeparator: "多个路径的分隔符",
    multiplePathSeparatorDesc: "拖拽多个已选文件或文件夹时使用。",
    space: "空格",
    newLine: "换行",
    clipboardFallback: "复制到剪贴板兜底",
    clipboardFallbackDesc: "同时复制拖拽路径文本，用于忽略拖放文本的终端。",
    clipboardFallbackOn: "Drop as Path 会同时复制拖拽路径。",
    clipboardFallbackOff: "Drop as Path 剪贴板兜底已关闭。",
    discordCommunity: "Discord 社区",
    appendTrailingSpace: "追加尾随空格",
    appendTrailingSpaceDesc: "适合把路径拖入正在输入的命令后继续输入参数。",
  },
};

export default class DropAsPathPlugin extends Plugin {
  settings: DropAsPathSettings = DEFAULT_SETTINGS;
  private lastExplorerPath: string | null = null;

  async onload() {
    await this.loadSettings();
    this.addSettingTab(new DropAsPathSettingTab(this.app, this));

    this.registerDomEvent(document, "pointerdown", this.rememberExplorerPath, {
      capture: true,
    });
    this.registerDomEvent(document, "dragstart", this.injectDragPath, {
      capture: true,
    });
    this.registerDomEvent(document, "dragstart", this.injectDragPath);

    console.log("Drop as Path loaded");
  }

  onunload() {
    console.log("Drop as Path unloaded");
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }

  private rememberExplorerPath = (event: PointerEvent) => {
    const path = this.findExplorerPath(event.target);
    if (path) {
      this.lastExplorerPath = path;
    }
  };

  private injectDragPath = (event: DragEvent) => {
    if (!event.dataTransfer) {
      return;
    }

    const path = this.findExplorerPath(event.target) ?? this.lastExplorerPath;
    if (!path) {
      return;
    }

    const files = this.collectDraggedFiles(path);
    if (files.length === 0) {
      return;
    }

    const renderedPaths = files.map((file) => this.renderPath(file.path));
    const separator = this.settings.separator === "newline" ? "\n" : " ";
    let text = renderedPaths.join(separator);
    if (this.settings.appendTrailingSpace) {
      text += " ";
    }

    event.dataTransfer.setData("text/plain", text);
    event.dataTransfer.setData("Text", text);
    event.dataTransfer.setData("text/uri-list", this.buildUriList(files));
    event.dataTransfer.setData("application/x-obsidian-workbench-path", text);
    // Use "all" instead of "copy": this dragstart also fires for Obsidian's own
    // internal explorer drags (moving a file/folder into another folder), whose
    // drop handler sets dropEffect = "move". Per the HTML5 drag-and-drop spec a
    // "move" drop is rejected when effectAllowed is "copy", which silently breaks
    // native folder moves. "all" permits both "move" (internal) and "copy"
    // (dragging the path out to a terminal), so both workflows keep working.
    event.dataTransfer.effectAllowed = "all";

    if (this.settings.copyToClipboardFallback) {
      navigator.clipboard?.writeText(text).catch(() => {
        // Drag payload still works for terminals that accept text/plain drops.
      });
    }
  };

  private findExplorerPath(target: EventTarget | null): string | null {
    if (!(target instanceof HTMLElement)) {
      return null;
    }

    const item = target.closest<HTMLElement>(
      ".nav-file-title, .nav-folder-title, [data-path]"
    );
    if (!item) {
      return null;
    }

    const path = item.dataset.path;
    if (path && this.app.vault.getAbstractFileByPath(path)) {
      return path;
    }

    return null;
  }

  private collectDraggedFiles(primaryPath: string): TAbstractFile[] {
    const selectedPaths = Array.from(
      document.querySelectorAll<HTMLElement>(
        ".nav-file-title.is-selected[data-path], .nav-folder-title.is-selected[data-path], .nav-file-title.mod-selected[data-path], .nav-folder-title.mod-selected[data-path]"
      )
    )
      .map((item) => item.dataset.path)
      .filter((path): path is string => Boolean(path));

    const paths = selectedPaths.includes(primaryPath)
      ? selectedPaths
      : [primaryPath];

    return Array.from(new Set(paths))
      .map((path) => this.app.vault.getAbstractFileByPath(path))
      .filter((file): file is TAbstractFile => Boolean(file));
  }

  private renderPath(vaultPath: string): string {
    const path =
      this.settings.pathFormat === "absolute"
        ? this.toAbsolutePath(vaultPath)
        : vaultPath;

    return this.settings.shellQuote ? shellQuote(path) : path;
  }

  private toAbsolutePath(vaultPath: string): string {
    const adapter = this.app.vault.adapter as {
      getFullPath?: (path: string) => string;
    };

    if (adapter.getFullPath) {
      return adapter.getFullPath(vaultPath);
    }

    return vaultPath;
  }

  private buildUriList(files: TAbstractFile[]): string {
    return files
      .map((file) => pathToFileUri(this.toAbsolutePath(file.path)))
      .join("\n");
  }
}

function shellQuote(path: string): string {
  if (path.length === 0) {
    return "''";
  }

  return `'${path.replace(/'/g, "'\\''")}'`;
}

function pathToFileUri(path: string): string {
  const encoded = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

  return `file://${encoded.startsWith("/") ? "" : "/"}${encoded}`;
}

function locale(): Locale {
  return moment.locale().toLowerCase().startsWith("zh") ? "zh" : "en";
}

function text() {
  return TEXT[locale()];
}

class DropAsPathSettingTab extends PluginSettingTab {
  plugin: DropAsPathPlugin;

  constructor(app: App, plugin: DropAsPathPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const labels = text();

    new Setting(containerEl)
      .setName(labels.pathFormat)
      .setDesc(labels.pathFormatDesc)
      .addDropdown((dropdown) =>
        dropdown
          .addOption("absolute", labels.absolutePath)
          .addOption("vault-relative", labels.vaultRelativePath)
          .setValue(this.plugin.settings.pathFormat)
          .onChange(async (value: PathFormat) => {
            this.plugin.settings.pathFormat = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName(labels.shellQuotePaths)
      .setDesc(labels.shellQuoteDesc)
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.shellQuote)
          .onChange(async (value) => {
            this.plugin.settings.shellQuote = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName(labels.multiplePathSeparator)
      .setDesc(labels.multiplePathSeparatorDesc)
      .addDropdown((dropdown) =>
        dropdown
          .addOption("space", labels.space)
          .addOption("newline", labels.newLine)
          .setValue(this.plugin.settings.separator)
          .onChange(async (value: PathSeparator) => {
            this.plugin.settings.separator = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName(labels.clipboardFallback)
      .setDesc(labels.clipboardFallbackDesc)
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.copyToClipboardFallback)
          .onChange(async (value) => {
            this.plugin.settings.copyToClipboardFallback = value;
            await this.plugin.saveSettings();
            new Notice(value ? labels.clipboardFallbackOn : labels.clipboardFallbackOff);
          })
      );

    new Setting(containerEl)
      .setName(labels.appendTrailingSpace)
      .setDesc(labels.appendTrailingSpaceDesc)
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.appendTrailingSpace)
          .onChange(async (value) => {
            this.plugin.settings.appendTrailingSpace = value;
            await this.plugin.saveSettings();
          })
      );

    const communities = containerEl.createEl("p");
    communities.createEl("a", { text: labels.discordCommunity, href: "https://discord.gg/z8jURMXUZy" });
    communities.appendText(" · ");
    communities.createEl("a", { text: "Telegram", href: "https://t.me/+Kjo6wgSw_Vo5N2Rl" });
  }
}
