import {
  App,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TAbstractFile,
} from "obsidian";

type PathFormat = "absolute" | "vault-relative";
type PathSeparator = "space" | "newline";

interface WorkbenchDragPathSettings {
  pathFormat: PathFormat;
  shellQuote: boolean;
  separator: PathSeparator;
  copyToClipboardFallback: boolean;
  appendTrailingSpace: boolean;
}

const DEFAULT_SETTINGS: WorkbenchDragPathSettings = {
  pathFormat: "absolute",
  shellQuote: false,
  separator: "space",
  copyToClipboardFallback: true,
  appendTrailingSpace: true,
};

export default class WorkbenchDragPathPlugin extends Plugin {
  settings: WorkbenchDragPathSettings = DEFAULT_SETTINGS;
  private lastExplorerPath: string | null = null;

  async onload() {
    await this.loadSettings();
    this.addSettingTab(new WorkbenchDragPathSettingTab(this.app, this));

    this.registerDomEvent(document, "pointerdown", this.rememberExplorerPath, {
      capture: true,
    });
    this.registerDomEvent(document, "dragstart", this.injectDragPath, {
      capture: true,
    });
    this.registerDomEvent(document, "dragstart", this.injectDragPath);

    console.log("Workbench Drag Path loaded");
  }

  onunload() {
    console.log("Workbench Drag Path unloaded");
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
    event.dataTransfer.effectAllowed = "copy";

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

class WorkbenchDragPathSettingTab extends PluginSettingTab {
  plugin: WorkbenchDragPathPlugin;

  constructor(app: App, plugin: WorkbenchDragPathPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "Workbench Drag Path" });

    new Setting(containerEl)
      .setName("Path format")
      .setDesc("Choose what gets inserted into terminals.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("absolute", "Absolute path")
          .addOption("vault-relative", "Vault-relative path")
          .setValue(this.plugin.settings.pathFormat)
          .onChange(async (value: PathFormat) => {
            this.plugin.settings.pathFormat = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Shell quote paths")
      .setDesc("Wrap paths for shell safety. Disabled by default so terminal drops stay visually clean.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.shellQuote)
          .onChange(async (value) => {
            this.plugin.settings.shellQuote = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Multiple path separator")
      .setDesc("Used when dragging multiple selected files or folders.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("space", "Space")
          .addOption("newline", "New line")
          .setValue(this.plugin.settings.separator)
          .onChange(async (value: PathSeparator) => {
            this.plugin.settings.separator = value;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("Copy to clipboard fallback")
      .setDesc("Also copy the dragged path text, for terminals that ignore drop text.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.copyToClipboardFallback)
          .onChange(async (value) => {
            this.plugin.settings.copyToClipboardFallback = value;
            await this.plugin.saveSettings();
            new Notice(
              value
                ? "Workbench Drag Path will also copy dragged paths."
                : "Workbench Drag Path clipboard fallback disabled."
            );
          })
      );

    new Setting(containerEl)
      .setName("Append trailing space")
      .setDesc("Useful when dragging paths into a command already being typed.")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.appendTrailingSpace)
          .onChange(async (value) => {
            this.plugin.settings.appendTrailingSpace = value;
            await this.plugin.saveSettings();
          })
      );
  }
}
