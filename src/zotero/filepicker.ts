/**
 * Cross-version wrapper around Zotero 7/8/9 FilePicker (`filePicker.mjs`),
 * with automatic fallback to `nsIFilePicker` if needed.
 */
function getFilePickerConstructor(): any {
  try {
    const mod = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
    if (mod?.FilePicker) {
      return mod.FilePicker;
    }
  } catch {
    // Fallback below
  }
  return null;
}

export async function pickFolder(parentWindow: Window, title: string): Promise<string | null> {
  const FilePicker = getFilePickerConstructor();
  if (FilePicker) {
    const fp = new FilePicker();
    fp.init(parentWindow, title, fp.modeGetFolder);
    const rv = await fp.show();
    if (rv === fp.returnOK || rv === fp.returnReplace) {
      return fp.file ? String(fp.file) : null;
    }
    return null;
  }

  // Fallback to raw nsIFilePicker
  const nsIFilePicker = Components.interfaces.nsIFilePicker;
  const fp = Components.classes["@mozilla.org/filepicker;1"].createInstance(nsIFilePicker);
  fp.init(parentWindow, title, nsIFilePicker.modeGetFolder);
  return await new Promise<string | null>((resolve) => {
    fp.open((rv: number) => {
      if (rv === nsIFilePicker.returnOK && fp.file) {
        resolve(String(fp.file.path));
      } else {
        resolve(null);
      }
    });
  });
}

export async function pickSaveFile(
  parentWindow: Window,
  title: string,
  defaultName: string,
  extension: "csv" | "json",
): Promise<string | null> {
  const FilePicker = getFilePickerConstructor();
  const filterTitle = extension === "csv" ? "CSV Files (*.csv)" : "JSON Files (*.json)";
  const filterMask = extension === "csv" ? "*.csv" : "*.json";

  if (FilePicker) {
    const fp = new FilePicker();
    fp.init(parentWindow, title, fp.modeSave);
    fp.defaultString = defaultName;
    fp.defaultExtension = extension;
    fp.appendFilter(filterTitle, filterMask);
    const rv = await fp.show();
    if (rv === fp.returnOK || rv === fp.returnReplace) {
      return fp.file ? String(fp.file) : null;
    }
    return null;
  }

  const nsIFilePicker = Components.interfaces.nsIFilePicker;
  const fp = Components.classes["@mozilla.org/filepicker;1"].createInstance(nsIFilePicker);
  fp.init(parentWindow, title, nsIFilePicker.modeSave);
  fp.defaultString = defaultName;
  fp.defaultExtension = extension;
  fp.appendFilter(filterTitle, filterMask);
  return await new Promise<string | null>((resolve) => {
    fp.open((rv: number) => {
      if ((rv === nsIFilePicker.returnOK || rv === nsIFilePicker.returnReplace) && fp.file) {
        resolve(String(fp.file.path));
      } else {
        resolve(null);
      }
    });
  });
}
