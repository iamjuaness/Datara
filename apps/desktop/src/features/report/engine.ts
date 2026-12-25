import { keepPreviousData, useQueries, useQuery, type QueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { invokeCommand } from "../../lib/ipc";
import { pageSchema, type Step } from "../datasets/api";
import { useWorkspace } from "../workspace/context";
import { compile, MAX_ROWS, merge, QueryError, type Answer, type Model, type Query, type Question, type QueryResult } from "./query";

export function rowsQuery(datasetId: string, steps: Step[], limit = MAX_ROWS, versionId: string | null = null) {
  const page = { offset: 0, limit, sortColumn: null, sortDescending: false, search: null, versionId, steps };
  return {
    // The job events invalidate ["datasets"], so new data show in all visuals.
    queryKey: ["datasets", datasetId, "page", page],
    queryFn: (): Promise<QueryResult> => invokeCommand("dataset_preview", pageSchema, { datasetId, page }),
    staleTime: Infinity,
    retry: false,
  };
}

/**
 * The steps that change some tables before a query, on a version of each table. `added` has only the
 * steps after the current version, because a join reads the current version of the other table.
 */
export type Recipes = Record<string, { versionId: string; steps: Step[]; added?: Step[] }>;

/** The request for a query on the current versions, or on the results of `recipes`. */
function queryRows({ dataset, steps }: Query, recipes: Recipes | undefined) {
  const recipe = recipes?.[dataset];
  const own = steps.map((s) => (s.op === "join" && recipes?.[s.dataset_id]?.added ? { ...s, steps: recipes[s.dataset_id].added } : s));
  return rowsQuery(dataset, [...(recipe?.steps ?? []), ...own], MAX_ROWS, recipe?.versionId ?? null);
}

/** Runs steps on the current version of a table, outside of a component. */
export function fetchRows(client: QueryClient, datasetId: string, steps: Step[], limit?: number): Promise<QueryResult> {
  return client.fetchQuery(rowsQuery(datasetId, steps, limit));
}

/** The answer to a question, outside of a component. */
export async function fetchAnswer(client: QueryClient, question: Question, model: Model, recipes?: Recipes): Promise<Answer> {
  const queries = compile(question, model);
  return merge(question, queries, await Promise.all(queries.map((q) => client.fetchQuery(queryRows(q, recipes)))));
}

export type AnswerState = { answer: Answer | null; error: string | null; loading: boolean };

/** The answer to the question of a visual. A `null` question has no answer. */
export function useAnswer(question: Question | null): AnswerState {
  const { tables, model, recipes } = useWorkspace();
  // The question is a new object on each render. Its text finds a real change.
  const key = JSON.stringify(question);
  const compiled = useMemo((): { queries: Query[]; error: string | null } => {
    const parsed = JSON.parse(key) as Question | null;
    if (!parsed) return { queries: [], error: null };
    try {
      return { queries: compile(parsed, { tables, model: model.doc }), error: null };
    } catch (error) {
      if (error instanceof QueryError) return { queries: [], error: error.message };
      throw error;
    }
  }, [key, tables, model.doc]);
  const combine = useCallback(
    (results: UseQueryResult<QueryResult>[]): AnswerState => {
      const pages = results.flatMap((r) => (r.data ? [r.data] : []));
      const { queries, error } = compiled;
      // Rows of the previous question can have other columns.
      const fits =
        queries.length > 0 &&
        pages.length === queries.length &&
        queries.every((q, i) => q.columns.length === 0 || q.columns.some((c) => pages[i].columns.some((p) => p.name === c)));
      return {
        answer: fits ? merge(JSON.parse(key) as Question, queries, pages) : null,
        error: error ?? results.find((r) => r.error)?.error?.message ?? null,
        loading: results.some((r) => r.isFetching),
      };
    },
    [key, compiled],
  );
  return useQueries({
    queries: compiled.queries.map((q) => ({ ...queryRows(q, recipes), placeholderData: keepPreviousData })),
    combine,
  });
}

/** The first rows of a table after some steps. Without a `versionId`, the steps read the current version. */
export function useRows(datasetId: string | null, steps: Step[], limit?: number, versionId?: string | null) {
  return useQuery({ ...rowsQuery(datasetId ?? "", steps, limit, versionId), enabled: datasetId !== null });
}
