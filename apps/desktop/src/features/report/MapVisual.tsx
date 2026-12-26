import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useTheme } from "../../lib/theme";
import { useWorkspace } from "../workspace/context";
import { EChart, registerMap } from "./EChart";
import { useAnswer } from "./engine";
import { fieldFormat, fieldLabel, questionOf, VISUAL_NAMES } from "./fields";
import { mapChart, WORLD, worldShapes } from "./mapOption";
import { shape } from "./shape";
import { Frame, hint, type BodyProps } from "./VisualBody";
import { makeWorld, type Country } from "./world";

/** The map of the world. It loads with the first map, and it needs no connection. */
function useWorld() {
  return useQuery({
    queryKey: ["world"],
    queryFn: async () => {
      const file = await import("./world.json");
      const countries: Country[] = file.default;
      registerMap(WORLD, worldShapes(countries));
      return makeWorld(countries);
    },
    staleTime: Infinity,
    gcTime: Infinity,
    networkMode: "always",
  });
}

export function MapVisual({ visual, filters, selected = null, onPick }: BodyProps) {
  const { model } = useWorkspace();
  const theme = useTheme();
  const world = useWorld();
  const question = questionOf(visual, filters);
  const state = useAnswer(question);
  const { answer } = state;
  const key = JSON.stringify([visual, selected, question?.groups, question?.values]);
  const chart = useMemo(() => {
    if (!answer || !question || !world.data) return null;
    const { groups, values } = question;
    const formats = values.map((f) => fieldFormat(f, model.doc, visual.options));
    // The sum of one column is a sum also for two names of one country. A ratio is not.
    const measure = values[0]?.measure && !values[0].calc ? model.doc.measures.find((m) => m.name === values[0].column) : undefined;
    const adds = /^\s*(SUM\s*\([^()]*\)|COUNTROWS\s*\([^()]*\))\s*$/i.test(measure?.formula ?? "");
    return mapChart({ visual, rows: shape(answer, visual, groups, values), groups, values, formats, theme, selected }, world.data, adds);
    // `key` has the content of the visual, the question and the selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer, world.data, key, model.doc.measures, theme]);
  const notes = [chart?.note, answer?.truncated && "Shows the first 5,000 points."].filter(Boolean);
  return (
    <Frame state={{ ...state, loading: state.loading || world.isFetching, error: state.error ?? world.error?.message ?? null }} empty={`${hint(visual)} Use a column of countries and a value, or a latitude and a longitude.`}>
      {question &&
        (() =>
          chart && (
            <>
              <div className="min-h-0 flex-1">
                <EChart
                  option={chart.option}
                  label={`Map of ${question.values.map(fieldLabel).join(", ") || VISUAL_NAMES[visual.kind]}`}
                  onPick={(series, data) => {
                    const groups = chart.pick(series, data);
                    if (groups) onPick?.(groups);
                  }}
                />
              </div>
              {notes.length > 0 && <p className="text-[10px] text-text-muted">{notes.join(" ")}</p>}
            </>
          ))}
    </Frame>
  );
}
