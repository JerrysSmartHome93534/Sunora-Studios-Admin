/** The slice of D1 the auth code uses (satisfied by D1Database and by the test stand-in). */
export interface DbStmt {
  bind(...values: unknown[]): DbStmt;
  run(): Promise<{ meta: { changes: number } }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}
export interface Db {
  prepare(query: string): DbStmt;
}
