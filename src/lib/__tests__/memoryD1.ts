import fs from 'node:fs';
import { createRequire } from 'node:module';

// D1 en memoria para tests: ejecuta el SQL real sobre d1/schema.sql y nunca toca la base remota,
// porque el binding global tiene prioridad sobre las credenciales REST.

// @types/node del proyecto aún no describe node:sqlite (Node >= 22.13)
interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): { all(...p: any[]): unknown[]; get(...p: any[]): unknown; run(...p: any[]): unknown };
}
type Bound = { sql: string; params: any[] };

export function installMemoryD1(): SqliteDb {
  const { DatabaseSync } = createRequire(`${process.cwd()}/package.json`)('node:sqlite') as {
    DatabaseSync: new (path: string) => SqliteDb;
  };
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(fs.readFileSync('d1/schema.sql', 'utf8'));

  const runAll = ({ sql, params }: Bound) => sqlite.prepare(sql).all(...params) as any[];
  (globalThis as any).DB = {
    prepare(sql: string) {
      const make = (params: any[]) => ({
        sql,
        params,
        all: async () => ({ results: runAll({ sql, params }) }),
        first: async () => runAll({ sql, params })[0] ?? null,
        run: async () => ({ success: true, meta: {}, results: runAll({ sql, params }) }),
      });
      return { ...make([]), bind: (...params: any[]) => make(params) };
    },
    async batch(statements: Bound[]) {
      sqlite.exec('BEGIN');
      try {
        const out = statements.map((s) => ({ results: runAll(s) }));
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
  return sqlite;
}
