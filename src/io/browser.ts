// Browser FileStore: open through a hidden <input type=file> (upload), save and saveAs through a download of a Blob.
// Contract: DOM only. A browser cannot write to a path, so save and saveAs both download; the browser may add
// " (1)" to the name when the file exists. open() resolves null when the picker is cancelled (the `cancel` event;
// a browser without it never resolves, which leaves the app usable). Test hook: none; Playwright sees the
// download event and the file chooser like a user would.
import type { FileRef, FileStore, OpenedFile } from './types';
import { WORLD_EXT } from './types';

export class BrowserFileStore implements FileStore {
  open(): Promise<OpenedFile | null> {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = `${WORLD_EXT},application/zip`;
      input.style.display = 'none';
      const done = (): void => input.remove();
      input.addEventListener('change', () => {
        const f = input.files?.[0];
        done();
        if (!f) return resolve(null);
        f.arrayBuffer().then((b) => resolve({ ref: { name: f.name }, bytes: new Uint8Array(b) }), reject);
      });
      input.addEventListener('cancel', () => {
        done();
        resolve(null);
      });
      document.body.append(input);
      input.click();
    });
  }

  async save(ref: FileRef, bytes: Uint8Array): Promise<FileRef> {
    download(ref.name, bytes);
    return { name: ref.name };
  }

  async saveAs(suggestedName: string, bytes: Uint8Array): Promise<FileRef | null> {
    download(suggestedName, bytes);
    return { name: suggestedName };
  }
}

function download(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes.slice()], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
