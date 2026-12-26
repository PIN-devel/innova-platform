import { queryOptions } from "@tanstack/react-query";
import { fetchAtlasGraph } from "./api";

export const atlasKeys = {
  all: ["atlas"] as const,
  graph: (ownerId: string, epoch = 0) => ["atlas", "graph", ownerId, epoch] as const,
};

export const atlasGraphQuery = (ownerId: string, epoch = 0) =>
  queryOptions({
    queryKey: atlasKeys.graph(ownerId, epoch),
    queryFn: ({ signal }) => fetchAtlasGraph(ownerId, signal),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    retry: false,
    meta: { sessionVersion: epoch },
  });
