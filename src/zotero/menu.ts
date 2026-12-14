import { PLUGIN_ID, PLUGIN_SHORT_NAME } from "../config";

const TOOLS_MENU_ID = `${PLUGIN_SHORT_NAME}-tools-menuitem`;

export class MenuRegistrar {
  private registeredViaManager = false;
  private injectedWindows = new Set<Window>();
  private onOpenDialog: (win?: Window) => void;

  constructor(onOpenDialog: (win?: Window) => void) {
    this.onOpenDialog = onOpenDialog;
  }

  public registerGlobal(): void {
    if (Zotero.MenuManager && typeof Zotero.MenuManager.registerMenu === "function") {
      try {
        Zotero.MenuManager.registerMenu({
          menuID: TOOLS_MENU_ID,
          pluginID: PLUGIN_ID,
          target: "main/menubar/tools",
          menus: [
            {
              menuType: "menuitem",
              l10nID: "pdf-importer-tools-menu",
              onCommand: (_event: unknown, context: any) => {
                this.onOpenDialog(context?.window ?? Zotero.getMainWindow?.());
              },
            },
          ],
        });
        this.registeredViaManager = true;
        Zotero.debug("[ZoteroPDFImporter] Registered Tools menu via Zotero.MenuManager.");
        return;
      } catch (err) {
        Zotero.debug(
          `[ZoteroPDFImporter] Zotero.MenuManager.registerMenu failed, falling back to DOM injection: ${err}`,
        );
      }
    }

    // Fallback: inject into any already-open main windows
    const windows = Zotero.getMainWindows?.() ?? [];
    for (const win of windows) {
      this.attachToWindow(win);
    }
  }

  public attachToWindow(win: Window): void {
    // Always load Fluent strings into the window so l10n IDs resolve
    try {
      (win as any).MozXULElement?.insertFTLIfNeeded?.("pdf-importer.ftl");
    } catch {
      // ignore
    }

    if (this.registeredViaManager) return;

    const doc = win.document;
    const toolsPopup = doc.getElementById("menu_ToolsPopup");
    if (!toolsPopup || doc.getElementById(TOOLS_MENU_ID)) {
      return;
    }

    const menuitem = (doc as any).createXULElement
      ? (doc as any).createXULElement("menuitem")
      : doc.createElement("menuitem");
    menuitem.id = TOOLS_MENU_ID;
    menuitem.setAttribute("label", "Import PDFs by DOI...");
    menuitem.setAttribute("data-l10n-id", "pdf-importer-tools-menu");
    menuitem.addEventListener("command", () => this.onOpenDialog(win));
    toolsPopup.appendChild(menuitem);
    this.injectedWindows.add(win);
  }

  public detachFromWindow(win: Window): void {
    const existing = win.document?.getElementById(TOOLS_MENU_ID);
    if (existing && !this.registeredViaManager) {
      existing.remove();
    }
    this.injectedWindows.delete(win);
  }

  public unregisterAll(): void {
    if (this.registeredViaManager && Zotero.MenuManager?.unregisterMenu) {
      try {
        Zotero.MenuManager.unregisterMenu(TOOLS_MENU_ID);
      } catch {
        // ignore
      }
      this.registeredViaManager = false;
    }

    for (const win of Array.from(this.injectedWindows)) {
      this.detachFromWindow(win);
    }
    this.injectedWindows.clear();
  }
}
