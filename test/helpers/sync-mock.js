/** Minimal Supabase client mock: from(table).upsert(rows)/select() with captured rows. */
export function mockSupabase() {
  const cloud = new Map(); // table → Map(key → row)
  let failUpserts = false;
  const client = {
    from(table) {
      if (!cloud.has(table)) cloud.set(table, new Map());
      const rows = cloud.get(table);
      return {
        async upsert(items) {
          if (failUpserts) return { error: new Error('network down') };
          for (const item of items) rows.set(item.key, item);
          return { error: null };
        },
        async select() {
          return { data: [...rows.values()], error: null };
        },
      };
    },
    _cloud: cloud,
    _failUpserts(v) { failUpserts = v; },
  };
  return client;
}
