import type { QueryClient } from "@tanstack/react-query";
import type {
  AtlasCreateCustomNodeRequest,
  AtlasCreateEdgeRequest,
  AtlasGraphResponse,
  AtlasUpsertNodeRequest,
} from "@innova/contracts";
import {
  createAtlasEdge,
  createAtlasNode,
  deleteAtlasEdge,
  deleteAtlasNode,
  upsertAtlasNode,
} from "@/entities/atlas/api";
import { atlasKeys } from "@/entities/atlas/queries";
import { runWithSessionScope } from "@/entities/auth/session-version";
import { handleSessionApiError } from "@/features/auth/clear-protected-queries";

function patchGraph(
  client: QueryClient,
  ownerId: string,
  epoch: number,
  updater: (current: AtlasGraphResponse) => AtlasGraphResponse,
) {
  const key = atlasKeys.graph(ownerId, epoch);
  client.setQueryData<AtlasGraphResponse>(key, (current) => (current ? updater(current) : current));
  void client.invalidateQueries({ queryKey: key, refetchType: "none" });
}

export async function saveAtlasNodeCommand(
  client: QueryClient,
  ownerId: string,
  epoch: number,
  nodeId: string,
  input: AtlasUpsertNodeRequest,
  signal: AbortSignal,
) {
  return runWithSessionScope(client, epoch, signal, async (scope) => {
    try {
      const saved = await upsertAtlasNode(ownerId, nodeId, input, scope.signal);
      scope.check();
      patchGraph(client, ownerId, epoch, (current) => ({
        ...current,
        nodes: current.nodes.map((node) => (node.id === saved.id ? saved : node)),
      }));
      return saved;
    } catch (error) {
      if (handleSessionApiError(client, error)) throw error;
      throw error;
    }
  });
}

export async function addCustomAtlasNodeCommand(
  client: QueryClient,
  ownerId: string,
  epoch: number,
  input: AtlasCreateCustomNodeRequest,
  signal: AbortSignal,
) {
  return runWithSessionScope(client, epoch, signal, async (scope) => {
    try {
      const created = await createAtlasNode(ownerId, input, scope.signal);
      scope.check();
      patchGraph(client, ownerId, epoch, (current) => ({
        nodes: [...current.nodes, created.node],
        edges: [...current.edges, created.edge],
      }));
      return created;
    } catch (error) {
      if (handleSessionApiError(client, error)) throw error;
      throw error;
    }
  });
}

export async function removeCustomAtlasNodeCommand(
  client: QueryClient,
  ownerId: string,
  epoch: number,
  nodeId: string,
  signal: AbortSignal,
) {
  return runWithSessionScope(client, epoch, signal, async (scope) => {
    try {
      const result = await deleteAtlasNode(ownerId, nodeId, scope.signal);
      scope.check();
      const removedEdgeSet = new Set(result.removedEdgeIds);
      patchGraph(client, ownerId, epoch, (current) => ({
        nodes: current.nodes.filter((node) => node.id !== result.deletedNodeId),
        edges: current.edges.filter((edge) => !removedEdgeSet.has(edge.id)),
      }));
      return result;
    } catch (error) {
      if (handleSessionApiError(client, error)) throw error;
      throw error;
    }
  });
}

export async function addAtlasEdgeCommand(
  client: QueryClient,
  ownerId: string,
  epoch: number,
  input: AtlasCreateEdgeRequest,
  signal: AbortSignal,
) {
  return runWithSessionScope(client, epoch, signal, async (scope) => {
    try {
      const created = await createAtlasEdge(ownerId, input, scope.signal);
      scope.check();
      patchGraph(client, ownerId, epoch, (current) => ({
        ...current,
        edges: [...current.edges, created],
      }));
      return created;
    } catch (error) {
      if (handleSessionApiError(client, error)) throw error;
      throw error;
    }
  });
}

export async function removeAtlasEdgeCommand(
  client: QueryClient,
  ownerId: string,
  epoch: number,
  edgeId: string,
  signal: AbortSignal,
) {
  return runWithSessionScope(client, epoch, signal, async (scope) => {
    try {
      const result = await deleteAtlasEdge(ownerId, edgeId, scope.signal);
      scope.check();
      patchGraph(client, ownerId, epoch, (current) => ({
        ...current,
        edges: current.edges.filter((edge) => edge.id !== result.deletedEdgeId),
      }));
      return result;
    } catch (error) {
      if (handleSessionApiError(client, error)) throw error;
      throw error;
    }
  });
}
