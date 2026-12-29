import type { Repository, Entity, Table } from './ports.js';
export class MemoryRepository implements Repository {
  private data = new Map<Table, Map<string, Entity>>();
  get<T extends Entity>(table: Table, id: string) {
    const x = this.data.get(table)?.get(id);
    return x ? (structuredClone(x) as T) : undefined;
  }
  list<T extends Entity>(table: Table) {
    return [...(this.data.get(table)?.values() ?? [])].map((x) => structuredClone(x) as T);
  }
  put<T extends Entity>(table: Table, value: T) {
    if (!this.data.has(table)) this.data.set(table, new Map());
    this.data.get(table)!.set(value.id, structuredClone(value));
  }
  remove(table: Table, id: string) {
    this.data.get(table)?.delete(id);
  }
  transaction<T>(work: () => T) {
    const before = structuredClone(this.data);
    try {
      return work();
    } catch (e) {
      this.data = before;
      throw e;
    }
  }
  clear() {
    this.data.clear();
  }
}
