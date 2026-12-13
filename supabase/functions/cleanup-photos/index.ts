// Deletes check photos older than 30 days (ARCHITECTURE.md §9.3). Called by pg_cron at 2:00 AM Manila.
import { z } from "npm:zod@4";
import { db, env } from "../_shared/db.ts";
import { timingSafeEqual } from "../_shared/hmac.ts";

const KEEP_DAYS = 30;
// The paths go into the URL of the update below; 100 of them would make it about 8 KB long.
const BATCH_SIZE = 50;

const PhotoPaths = z.array(z.object({ name: z.string() }));

// ponytail: the API returns at most 1,000 rows, so a bigger backlog takes several nights.
async function deleteOldPhotos(): Promise<{ expired: number; deleted: number }> {
  const old = await db.rpc("old_photo_paths", { p_days: KEEP_DAYS });
  if (old.error) throw new Error(`old_photo_paths: ${old.error.message}`);
  const paths = PhotoPaths.parse(old.data).map((photo) => photo.name);

  let deleted = 0;
  for (let i = 0; i < paths.length; i += BATCH_SIZE) {
    const batch = paths.slice(i, i + BATCH_SIZE);
    // Clear the links first: if the delete then fails, the file is still listed and goes tomorrow night.
    const cleared = await db.from("checks").update({ photo_path: null }).in("photo_path", batch);
    if (cleared.error) throw new Error(`clear photo_path: ${cleared.error.message}`);
    const removed = await db.storage.from("check-photos").remove(batch);
    if (removed.error) throw new Error(`delete photos: ${removed.error.message}`);
    deleted += removed.data.length;
  }
  return { expired: paths.length, deleted };
}

Deno.serve(async (req) => {
  try {
    if (!timingSafeEqual(req.headers.get("x-cron-secret") ?? "", env("CRON_SECRET"))) {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }
    const totals = await deleteOldPhotos();
    console.log(`cleanup-photos: ${JSON.stringify(totals)}`);
    return Response.json(totals);
  } catch (err) {
    console.error(`cleanup-photos: ${err instanceof Error ? err.message : String(err)}`);
    return Response.json({ error: "cleanup-photos failed, see the function logs" }, { status: 500 });
  }
});
