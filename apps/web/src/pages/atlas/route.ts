import type { QueryClient } from "@tanstack/react-query";
import type { LoaderFunctionArgs } from "react-router";
import { atlasGraphQuery } from "@/entities/atlas/queries";
import { requireAccess } from "@/features/auth/route-session";
import { loadRouteQuery } from "@/shared/lib/router-query/route-query";
import { assertSessionVersion } from "@/entities/auth/session-version";

export const atlasLoader =
  (client: QueryClient) =>
  async ({ request, context }: LoaderFunctionArgs) => {
    const { user, epoch } = requireAccess(context, client, request, "approved");
    await loadRouteQuery(client, atlasGraphQuery(user!.id, epoch), request, () =>
      assertSessionVersion(client, epoch),
    );
    return null;
  };
