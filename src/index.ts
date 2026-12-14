import { PLUGIN_ID, PLUGIN_NAME, PLUGIN_VERSION } from "./config";
import { createDialogBridge } from "./zotero/dialog-bridge";
import { pickFolder } from "./zotero/filepicker";
import { MenuRegistrar } from "./zotero/menu";
import { loadPreferences, savePreferences } from "./zotero/prefs";
import { clearScanCache } from "./zotero/scanner";

interface StartupParams {
  id: string;
  version: string;
  rootURI: string;
}

class ZoteroPDFImporterPlugin {
  public id = PLUGIN_ID;
  public version = PLUGIN_VERSION;
  public rootURI = "";

  private menuRegistrar: MenuRegistrar;
  private prefPaneID: string | null = null;
  private openDialogWindow: Window | null = null;

  constructor() {
    this.menuRegistrar = new MenuRegistrar((win) => this.openImporterDialog(win));
  }

  public async startup({ id, version, rootURI }: StartupParams): Promise<void> {
    this.id = id || PLUGIN_ID;
    this.version = version || PLUGIN_VERSION;
    this.rootURI = rootURI;

    Zotero.debug(`[${PLUGIN_NAME}] Starting v${this.version} (${this.id})`);

    // Register native Zotero Preferences pane
    if (Zotero.PreferencePanes?.register) {
      try {
        this.prefPaneID = await Zotero.PreferencePanes.register({
          pluginID: this.id,
          src: `${this.rootURI}content/preferences.xhtml`,
          scripts: [`${this.rootURI}content/scripts/preferences.js`],
          label: PLUGIN_NAME,
          image: `${this.rootURI}content/icons/icon.svg`,
        });
      } catch (err) {
        Zotero.logError(`[${PLUGIN_NAME}] Failed to register preference pane: ${err}`);
      }
    }

    // Register Tools menu item
    this.menuRegistrar.registerGlobal();

    // Expose preferences helper on global Zotero object for preferences.xhtml sandbox
    Zotero.ZoteroPDFImporter = this;
  }

  public onMainWindowLoad(win: Window): void {
    this.menuRegistrar.attachToWindow(win);
  }

  public onMainWindowUnload(win: Window): void {
    this.menuRegistrar.detachFromWindow(win);
  }

  public createDialogBridge() {
    return createDialogBridge(this.version);
  }

  public openImporterDialog(parentWindow?: Window): void {
    if (this.openDialogWindow && !this.openDialogWindow.closed) {
      this.openDialogWindow.focus();
      return;
    }

    const hostWindow = parentWindow ?? Zotero.getMainWindow?.();
    if (!hostWindow) {
      Zotero.logError(`[${PLUGIN_NAME}] Cannot open dialog: no active Zotero window.`);
      return;
    }

    const bridge = this.createDialogBridge();
    let dialogURL = "chrome://zotero-pdf-importer/content/dialog.xhtml";
    try {
      const chromeRegistry = Components.classes[
        "@mozilla.org/chrome/chrome-registry;1"
      ].getService(Components.interfaces.nsIChromeRegistry);
      chromeRegistry.convertChromeURL(Services.io.newURI(dialogURL));
    } catch {
      dialogURL = `${this.rootURI}content/dialog.xhtml`;
    }

    this.openDialogWindow = (hostWindow as any).openDialog(
      dialogURL,
      "zotero-pdf-importer-dialog",
      "chrome,centerscreen,resizable,width=1060,height=740",
      { wrappedJSObject: bridge },
    );
  }

  public async pickDefaultFolder(win: Window): Promise<string | null> {
    const folder = await pickFolder(win, "Select Default PDF Folder");
    if (folder) {
      savePreferences({ defaultFolder: folder });
    }
    return folder;
  }

  public getPreferences() {
    return loadPreferences();
  }

  public updatePreferences(partial: Record<string, unknown>) {
    return savePreferences(partial as any);
  }

  public shutdown(): void {
    Zotero.debug(`[${PLUGIN_NAME}] Shutting down...`);

    if (this.openDialogWindow && !this.openDialogWindow.closed) {
      try {
        this.openDialogWindow.close();
      } catch {
        // ignore
      }
    }
    this.openDialogWindow = null;

    this.menuRegistrar.unregisterAll();

    if (this.prefPaneID && Zotero.PreferencePanes?.unregister) {
      try {
        Zotero.PreferencePanes.unregister(this.prefPaneID);
      } catch {
        // ignore
      }
      this.prefPaneID = null;
    }

    clearScanCache();

    if (Zotero.ZoteroPDFImporter === this) {
      delete Zotero.ZoteroPDFImporter;
    }
  }
}

// Export onto the bootstrap sandbox scope (loaded via Services.scriptloader.loadSubScript)
const pluginInstance = new ZoteroPDFImporterPlugin();
(globalThis as any).ZoteroPDFImporter = pluginInstance;
