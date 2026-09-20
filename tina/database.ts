import { createLocalDatabase } from '@tinacms/datalayer'

/**
 * Self-hosted Tina database (Astro edition).
 *
 * - TinaLevelClient: local levelDB index (built by `tinacms build`)
 * - FilesystemBridge: content reads/writes go straight to the repo's
 *   content/ folder — no external database, no GitHub provider needed
 *   because the site and CMS run on this same box.
 *
 * The generated client (tina/__generated__/databaseClient.ts) imports this
 * default export and expects a Database *instance*.
 */
const database = createLocalDatabase()

export default database
