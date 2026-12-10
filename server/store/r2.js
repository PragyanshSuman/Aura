// Encrypted libraries and book files in Cloudflare R2. Uploads stream straight through (a Worker
// never holds a whole book in memory), and downloads stream straight back out.
// Every blob store offers: put(key, stream, size), get(key) → { body, size } | null, delete(keys).
export function r2(bucket) {
  return {
    kind: "r2",
    // Uploads go from the browser straight into R2 without passing through the Worker's code
    // (a 90 MB book costs the Worker almost no CPU time); the server then checks the first bytes.
    zeroCopy: true,
    async startsWith(key, bytes) {
      const obj = await bucket.get(key, { range: { offset: 0, length: bytes.length } });
      if (!obj) return false;
      const head = new Uint8Array(await obj.arrayBuffer());
      return head.length === bytes.length && bytes.every((b, i) => head[i] === b);
    },
    /** A request body with a known length, handed to R2 untouched. Returns the stored size. */
    async putRaw(key, body) { return (await bucket.put(key, body)).size; },
    async put(key, stream, size) {
      // R2 needs to know the length up front; FixedLengthStream also refuses a wrong length.
      if (typeof FixedLengthStream !== "function") { await bucket.put(key, stream); return; }
      const fixed = new FixedLengthStream(size);
      let failed = null;
      const piping = stream.pipeTo(fixed.writable).catch((e) => { failed = e; });
      try { await bucket.put(key, fixed.readable); }
      catch (e) { await piping; throw failed || e; }
      await piping;
      if (failed) { await bucket.delete(key).catch(() => {}); throw failed; }
    },
    async get(key) {
      const obj = await bucket.get(key);
      return obj ? { body: obj.body, size: obj.size } : null;
    },
    async delete(keys) {
      for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
    },
  };
}
