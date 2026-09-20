// Tina backend handler (Node req/res) — bundled by scripts/build-tina-backend.mjs
// because it imports the generated TypeScript database client.
import { TinaNodeBackend, LocalBackendAuthProvider } from '@tinacms/datalayer';
import { TinaAuthJSOptions, AuthJsBackendAuthProvider } from 'tinacms-authjs';
import databaseClient from '../tina/__generated__/databaseClient.js';

const isLocal = process.env.TINA_PUBLIC_IS_LOCAL === 'true';

export const tinaBackend = TinaNodeBackend({
  databaseClient,
  authProvider: isLocal
    ? LocalBackendAuthProvider()
    : AuthJsBackendAuthProvider({
        authOptions: TinaAuthJSOptions({
          databaseClient,
          secret: process.env.NEXTAUTH_SECRET,
        }),
      }),
});

export { databaseClient };
