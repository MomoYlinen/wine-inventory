type RpcResult = { data: unknown; error: { message: string; details?: string | null } | null };

/** The parts of a Supabase client the tools use (kept small so tests can fake it). */
export interface Db {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<RpcResult>;
  storage: {
    from(bucket: string): {
      upload(key: string, body: Uint8Array, opts: { contentType: string; upsert: boolean }): PromiseLike<
        { error: { message: string } | null }
      >;
      remove(keys: string[]): Promise<unknown>;
      createSignedUrl(key: string, expiresIn: number): PromiseLike<
        { data: { signedUrl: string } | null; error: { message: string } | null }
      >;
    };
  };
}
