/* eslint-disable @typescript-eslint/no-explicit-any */
declare const Zotero: any;
declare const Services: any;
declare const ChromeUtils: any;
declare const Components: any;
declare const IOUtils: {
  getChildren(path: string, options?: { ignoreAbsent?: boolean }): Promise<string[]>;
  stat(path: string): Promise<{
    type: "regular" | "directory" | "other";
    size: number;
    lastModified: number;
    creationTime?: number;
  }>;
  read(path: string): Promise<Uint8Array>;
  writeUTF8(path: string, content: string): Promise<number>;
  exists(path: string): Promise<boolean>;
};
declare const PathUtils: {
  filename(path: string): string;
  parent(path: string): string;
  join(...parts: string[]): string;
};
