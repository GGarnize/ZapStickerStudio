import type { ProjectDocument } from '../shared/contracts.ts';
import { createId } from '../shared/ids.ts';
import { assertProject } from '../shared/validation.ts';

type StoredProject = {
  id: string; updated: number; document: ProjectDocument;
  source: { name: string; type: string; modified: number; opfs?: string; blob?: Blob };
};
export type ProjectListItem = { id: string; name: string; updated: number; location: 'OPFS' | 'IndexedDB' };

async function database(): Promise<IDBDatabase> {
  if (!globalThis.indexedDB) throw new Error('O navegador bloqueou o armazenamento de projetos (IndexedDB).');
  return await new Promise((resolve, reject) => {
    const request = indexedDB.open('zapsticker-editor', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Feche outra aba que está bloqueando a abertura dos projetos.'));
  });
}

async function projectRequest<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('projects', mode);
      const request = operation(transaction.objectStore('projects'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error('Operação de armazenamento interrompida.'));
    });
  } finally { db.close(); }
}

async function opfsDirectory() {
  const root = await navigator.storage?.getDirectory?.().catch(() => undefined);
  return await root?.getDirectoryHandle('zapsticker-sources', { create: true });
}

async function updateProject(id: string, document: ProjectDocument): Promise<boolean> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('projects', 'readwrite');
      const store = transaction.objectStore('projects');
      const request = store.get(id);
      let updated = false;
      request.onsuccess = () => {
        const entry: StoredProject | undefined = request.result;
        if (!entry) return;
        store.put({ ...entry, document, updated: Date.now() });
        updated = true;
      };
      transaction.oncomplete = () => resolve(updated);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

async function projectLock<T>(id: string, run: () => Promise<T>): Promise<T> {
  return navigator.locks ? await navigator.locks.request(`zapsticker-project-${id}`, run) : await run();
}

async function writeOriginFile(directory: FileSystemDirectoryHandle, id: string, file: File): Promise<boolean> {
  let writer: FileSystemWritableFileStream | undefined;
  try {
    const handle = await directory.getFileHandle(id, { create: true });
    if (typeof handle.createWritable !== 'function') {
      await directory.removeEntry(id);
      return false;
    }
    writer = await handle.createWritable();
    await writer.write(file);
    await writer.close();
    return true;
  } catch (error) {
    await writer?.abort().catch(() => undefined);
    await directory.removeEntry(id).catch(() => undefined);
    if (error instanceof DOMException && ['NotSupportedError', 'SecurityError', 'NotAllowedError'].includes(error.name)) return false;
    throw error;
  }
}

export class WebProjects {
  async list(): Promise<ProjectListItem[]> {
    // Read records one at a time so the fallback does not accumulate video blobs in memory.
    const db = await database();
    try {
      const projects: ProjectListItem[] = await new Promise((resolve, reject) => {
        const items: ProjectListItem[] = [];
        const tx = db.transaction('projects');
        const cursor = tx.objectStore('projects').openCursor();
        cursor.onsuccess = () => {
          const next = cursor.result;
          if (!next) return;
          const project = next.value as StoredProject;
          items.push({ id: project.id, name: project.source.name, updated: project.updated, location: project.source.opfs ? 'OPFS' : 'IndexedDB' });
          next.continue();
        };
        tx.oncomplete = () => resolve(items);
        tx.onabort = () => reject(tx.error);
      });
      return projects.sort((a, b) => b.updated - a.updated);
    } finally { db.close(); }
  }

  async save(document: ProjectDocument, file: File, existingId?: string): Promise<string> {
    assertProject(document);
    if (existingId && await projectLock(existingId, () => updateProject(existingId, document))) return existingId;
    const estimate = await navigator.storage?.estimate?.().catch(() => undefined);
    if (estimate?.quota !== undefined && estimate.usage !== undefined && estimate.quota - estimate.usage < file.size) {
      throw new Error('Espaço insuficiente no navegador para salvar o vídeo.');
    }
    const id = createId();
    const source: StoredProject['source'] = { name: file.name, type: file.type || 'video/mp4', modified: file.lastModified };
    const dir = await opfsDirectory().catch(() => undefined);
    try {
      if (dir && await writeOriginFile(dir, id, file)) source.opfs = id;
      else source.blob = file;
      await projectRequest('readwrite', (store) => store.add({ id, updated: Date.now(), document, source }));
      return id;
    } catch (error) {
      if (source.opfs) await dir?.removeEntry(id).catch(() => undefined);
      if (error instanceof DOMException && error.name === 'QuotaExceededError') throw new Error('O navegador não tem espaço para salvar o projeto.');
      throw error;
    }
  }

  private get(id: string): Promise<StoredProject | undefined> {
    return projectRequest('readonly', (store) => store.get(id));
  }

  async open(id: string) {
    return await projectLock(id, async () => {
      const entry = await this.get(id);
      if (!entry) throw new Error('Projeto local indisponível.');
      const { source, document } = entry;
      assertProject(document);
      const stored = source.opfs ? await (await opfsDirectory())?.getFileHandle(source.opfs).then((handle) => handle.getFile()) : source.blob;
      if (!stored) throw new Error('A mídia local do projeto está indisponível.');
      return { document, file: new File([stored], source.name, { type: source.type, lastModified: source.modified }) };
    });
  }

  async remove(id: string) {
    await projectLock(id, async () => {
      const entry = await this.get(id);
      if (entry?.source.opfs) {
        const directory = await opfsDirectory();
        if (!directory) throw new Error('O navegador não disponibilizou o arquivo local para exclusão.');
        await directory.removeEntry(entry.source.opfs).catch((error: unknown) => {
          if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error;
        });
      }
      await projectRequest('readwrite', (store) => store.delete(id));
    });
  }
}
