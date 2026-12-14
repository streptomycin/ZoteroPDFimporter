/* global Zotero, Services, Components, APP_SHUTDOWN */

var chromeHandle;
var pluginScope = {};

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

    // Register chrome content & locale namespaces dynamically
    const aomStartup = Components.classes["@mozilla.org/addons/addon-manager-startup;1"].getService(
      Components.interfaces.amIAddonManagerStartup,
    );
    const manifestURI = Services.io.newURI(rootURI + "manifest.json");
    chromeHandle = aomStartup.registerChrome(manifestURI, [
      ["content", "zotero-pdf-importer", rootURI + "content/"],
      ["locale", "zotero-pdf-importer", "en-US", rootURI + "locale/en-US/"],
    ]);

    // Load bundled plugin script
    pluginScope = {};
    Services.scriptloader.loadSubScript(rootURI + "content/scripts/index.js", pluginScope);

    if (pluginScope.ZoteroPDFImporter && typeof pluginScope.ZoteroPDFImporter.startup === "function") {
      await pluginScope.ZoteroPDFImporter.startup({ id, version, rootURI });
    }
  } catch (err) {
    Zotero.logError(`[ZoteroPDFImporter] Startup error: ${err}`);
  }
}

function onMainWindowLoad({ window }) {
  if (
    pluginScope.ZoteroPDFImporter &&
    typeof pluginScope.ZoteroPDFImporter.onMainWindowLoad === "function"
  ) {
    pluginScope.ZoteroPDFImporter.onMainWindowLoad(window);
  }
}

function onMainWindowUnload({ window }) {
  if (
    pluginScope.ZoteroPDFImporter &&
    typeof pluginScope.ZoteroPDFImporter.onMainWindowUnload === "function"
  ) {
    pluginScope.ZoteroPDFImporter.onMainWindowUnload(window);
  }
}

function shutdown({ id, version }, reason) {
  if (reason === APP_SHUTDOWN) {
    return;
  }

  try {
    if (
      pluginScope.ZoteroPDFImporter &&
      typeof pluginScope.ZoteroPDFImporter.shutdown === "function"
    ) {
      pluginScope.ZoteroPDFImporter.shutdown();
    }
  } catch (err) {
    Zotero.logError(`[ZoteroPDFImporter] Shutdown error: ${err}`);
  }

  pluginScope = {};

  if (chromeHandle) {
    chromeHandle.destruct();
    chromeHandle = null;
  }

  Zotero.debug(`[ZoteroPDFImporter] Shut down ${id} v${version}`);
}

function uninstall({ id, version }) {
  Zotero.debug(`[ZoteroPDFImporter] Uninstalled ${id} v${version}`);
}
