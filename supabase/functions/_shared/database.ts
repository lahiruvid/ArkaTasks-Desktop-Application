/** Calls the functions of the database. They decide what the caller may do. */

export class DatabaseError extends Error {
  constructor(readonly status: number, name: string) {
    super(`${name} failed with HTTP ${status}`);
  }

  /** The caller is not signed in, or is no admin. */
  get isRefused(): boolean {
    return this.status === 401 || this.status === 403;
  }
}

export type Database = <T>(
  name: string,
  args?: Record<string, unknown>,
) => Promise<T>;

/** `headers`: who calls (`apikey`, and `Authorization` for a person). */
export const databaseAt = (
  supabaseUrl: string,
  headers: Record<string, string>,
): Database =>
async <T>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  if (!response.ok) throw new DatabaseError(response.status, name);
  return (text ? JSON.parse(text) : null) as T;
};
