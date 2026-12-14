import { PLUGIN_ID, PLUGIN_SHORT_NAME } from "../config";

const TOOLS_MENU_ID = `${PLUGIN_SHORT_NAME}-tools-menuitem`;

export class MenuRegistrar {
  private registeredMenuID: string | null = null;
  private injectedWindows = new Set<Window>();
  private onOpenDialog: (win?: Window) => void;

  constructor(onOpenDialog: (win?: Window) => void) {
    this.onOpenDialog = onOpenDialog;
  }

  private ensureFluentLoaded(win: Window): void {
    try {
      (win as any).MozXULElement?.insertFTLIfNeeded?.("pdf-importer.ftl");
    } catch {
      // ignore
    }
  }

  public registerGlobal(): void {
    const openWindows = (Zotero.getMainWindows?.() as Window[]) ?? [];
    for (const win of openWindows) {
      this.ensureFluentLoaded(win);
    }

    if (Zotero.MenuManager && typeof Zotero.MenuManager.registerMenu === "function") {
      try {
        const result = Zotero.MenuManager.registerMenu({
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
        if (result) {
          this.registeredMenuID = typeof result === "string" ? result : TOOLS_MENU_ID;
          Zotero.debug(
            `[ZoteroPDFImporter] Registered Tools menu via Zotero.MenuManager (${this.registeredMenuID}).`,
          );
          return;
        }
        Zotero.debug(
          "[ZoteroPDFImporter] Zotero.MenuManager.registerMenu returned false, falling back to DOM injection.",
        );
      } catch (err) {
        Zotero.debug(
          `[ZoteroPDFImporter] Zotero.MenuManager.registerMenu failed, falling back to DOM injection: ${err}`,
        );
      }
    }

    // Fallback: inject into any already-open main windows
    for (const win of openWindows) {
      this.attachToWindow(win);
    }
  }

  public attachToWindow(win: Window): void {
    this.ensureFluentLoaded(win);

    if (this.registeredMenuID) return;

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
    if (existing && !this.registeredMenuID) {
      existing.remove();
    }
    this.injectedWindows.delete(win);
  }

  public unregisterAll(): void {
    if (this.registeredMenuID && Zotero.MenuManager?.unregisterMenu) {
      try {
        Zotero.MenuManager.unregisterMenu(this.registeredMenuID);
      } catch {
        // ignore
      }
      this.registeredMenuID = null;
    }

    for (const win of Array.from(this.injectedWindows)) {
      this.detachFromWindow(win);
    }
    this.injectedWindows.clear();
  }
}
