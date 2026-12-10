// Encrypted libraries and book files as plain files in a folder (aura-data/blobs by default).
// Writes go to a temporary file first and are renamed into place, so a reader never sees half a
// file. Same calls as store/r2.js.
import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ApiError, randomHex } from "../util.js";

const SAFE = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/;

async function renameInto(from, to) {
  for (let i = 0; ; i++) {
    try { return await fs.rename(from, to); }
    catch (e) { if (i >= 20 || !["EPERM", "EACCES", "EBUSY"].includes(e.code)) throw e; await new Promise((r) => setTimeout(r, 50)); }
  }
}

export function disk(root) {
  const pathOf = (key) => { if (!SAFE.test(key)) throw new ApiError(400, "Bad storage key."); return join(root, ...key.split("/")); };
  return {
    kind: "disk",
    root,
    async put(key, stream, size) {
      const target = pathOf(key);
      await fs.mkdir(dirname(target), { recursive: true });
      const tmp = `${target}.${randomHex(6)}.part`;
      try {
        await pipeline(Readable.fromWeb(stream), createWriteStream(tmp));
        if ((await fs.stat(tmp)).size !== size) throw new ApiError(400, "The upload was cut short.");
        await renameInto(tmp, target);
      } catch (e) {
        await fs.rm(tmp, { force: true }).catch(() => {});
        throw e;
      }
    },
    async get(key) {
      const p = pathOf(key);
      try {
        const st = await fs.stat(p);
        return { size: st.size, body: Readable.toWeb(createReadStream(p)) };
      } catch (e) { if (e.code === "ENOENT") return null; throw e; }
    },
    async delete(keys) {
      await Promise.all(keys.map((k) => fs.rm(pathOf(k), { force: true })));
    },
  };
}
