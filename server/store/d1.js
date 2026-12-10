// Metadata in Cloudflare D1 (SQLite at the edge). Every adapter offers the same four calls:
//   first(sql, params) → row | null     all(sql, params) → rows
//   run(sql, params) → { changes }      batch([[sql, params], …]) → rows[] (each with .changes), atomic
const clean = (params = []) => params.map((v) => (v === undefined ? null : typeof v === "boolean" ? Number(v) : v));

export function d1(binding) {
  const bind = (sql, params) => binding.prepare(sql).bind(...clean(params));
  return {
    kind: "d1",
    async first(sql, params) { return (await bind(sql, params).first()) ?? null; },
    async all(sql, params) { return (await bind(sql, params).all()).results || []; },
    async run(sql, params) { const r = await bind(sql, params).run(); return { changes: r.meta?.changes ?? 0 }; },
    async batch(stmts) {
      const res = await binding.batch(stmts.map(([sql, params]) => bind(sql, params)));
      return res.map((r) => Object.assign(r.results || [], { changes: r.meta?.changes ?? 0 }));
    },
  };
}
