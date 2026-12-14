/* global Zotero, Services, Components, APP_SHUTDOWN */

var chromeHandle;

function install({ id, version }) {
  Zotero.debug(`[ZoteroPDFImporter] Installed ${id} v${version}`);
}

async function startup({ id, version, resourceURI, rootURI = resourceURI?.spec }) {
  try {
    if (Zotero.initializationPromise) {
      await Zotero.initializationPromise;
    } else if (Zotero.startupPromise) {
      await Zotero.startupPromise;
    }

    // Register chrome content namespace dynamically (Zotero registers locale/ automatically)
    const aomStartup = Components.classes["@mozilla.org/addons/addon-manager-startup;1"].getService(
      Components.interfaces.amIAddonManagerStartup,
    );
    const manifestURI = Services.io.newURI(rootURI + "manifest.json");
    chromeHandle = aomStartup.registerChrome(manifestURI, [
      ["content", "zotero-pdf-importer", rootURI + "content/"],
    ]);

    // Load bundled plugin script directly into this plugin's isolated bootstrap sandbox global
    Services.scriptloader.loadSubScript(rootURI + "content/scripts/index.js");

    if (
      globalThis.ZoteroPDFImporter &&
      typeof globalThis.ZoteroPDFImporter.startup === "function"
    ) {
      await globalThis.ZoteroPDFImporter.startup({ id, version, rootURI });
    } else {
      Zotero.logError(
        `[ZoteroPDFImporter] Failed to initialize: globalThis.ZoteroPDFImporter missing after loading index.js`,
      );
    }
  } catch (err) {
    Zotero.logError(`[ZoteroPDFImporter] Startup error: ${err}`);
  }
}

function onMainWindowLoad({ window }) {
  globalThis.ZoteroPDFImporter?.onMainWindowLoad?.(window);
}

function onMainWindowUnload({ window }) {
  globalThis.ZoteroPDFImporter?.onMainWindowUnload?.(window);
}

function shutdown({ id, version }, reason) {
  if (reason === APP_SHUTDOWN) {
    return;
  }

  try {
    globalThis.ZoteroPDFImporter?.shutdown?.();
  } catch (err) {
    Zotero.logError(`[ZoteroPDFImporter] Shutdown error: ${err}`);
  }

  delete globalThis.ZoteroPDFImporter;

  if (chromeHandle) {
    chromeHandle.destruct();
    chromeHandle = null;
  }

  Zotero.debug(`[ZoteroPDFImporter] Shut down ${id} v${version}`);
}

function uninstall({ id, version }) {
  Zotero.debug(`[ZoteroPDFImporter] Uninstalled ${id} v${version}`);
}
