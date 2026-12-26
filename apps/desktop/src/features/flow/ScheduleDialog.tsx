import { useState } from "react";
import { Button, Dialog, DialogContent, Select, TextField } from "../../components/ui";
import { useSaveSchedule, type Schedule } from "./api";

const MODES = { never: "Only when I ask", minutes: "Each period of time", day: "At an hour of the day" };
const PERIODS = { 15: "15 minutes", 30: "30 minutes", 60: "1 hour", 120: "2 hours", 240: "4 hours", 480: "8 hours", 1440: "24 hours" };
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The text of a schedule for a person. */
export function describeSchedule(schedule: Schedule): string {
  if (schedule.every === "minutes") {
    return `Each ${(PERIODS as Record<number, string>)[schedule.minutes] ?? `${schedule.minutes} minutes`}`;
  }
  const { weekdays, time } = schedule;
  const days = weekdays.length === 7 ? "Each day" : weekdays.map((d) => DAYS[d - 1].slice(0, 3)).join(", ");
  return `${days} at ${time}`;
}

/** Selects when Datara refreshes all the tables without the user. */
export function ScheduleDialog({ projectId, schedule, onClose }: { projectId: string; schedule: Schedule | null; onClose: () => void }) {
  const save = useSaveSchedule(projectId);
  const [mode, setMode] = useState<keyof typeof MODES>(schedule?.every ?? "minutes");
  const [minutes, setMinutes] = useState(schedule?.every === "minutes" ? schedule.minutes : 60);
  const [time, setTime] = useState(schedule?.every === "day" ? schedule.time : "08:00");
  const [weekdays, setWeekdays] = useState(schedule?.every === "day" ? schedule.weekdays : [1, 2, 3, 4, 5]);
  const next: Schedule | null = mode === "never" ? null : mode === "minutes" ? { every: mode, minutes } : { every: mode, time, weekdays };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="Schedule the refresh" description="Datara reads all the sources again and applies the steps, without your help.">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(next, { onSuccess: onClose });
          }}
        >
          <Select label="Refresh" value={mode} options={MODES} onChange={setMode} />
          {mode === "minutes" && (
            <Select
              label="Period"
              value={String(minutes)}
              options={PERIODS as Record<string, string>}
              onChange={(value) => setMinutes(Number(value))}
            />
          )}
          {mode === "day" && (
            <>
              <TextField label="Time" type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
              <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
                <legend className="mb-1.5 font-medium">Days</legend>
                {DAYS.map((name, i) => (
                  <label key={name} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      className="accent-accent"
                      checked={weekdays.includes(i + 1)}
                      onChange={(e) =>
                        setWeekdays((all) => (e.target.checked ? [...all, i + 1].sort((a, b) => a - b) : all.filter((d) => d !== i + 1)))
                      }
                    />
                    {name}
                  </label>
                ))}
              </fieldset>
            </>
          )}
          <p className="text-xs text-text-muted">
            Datara refreshes only while it is open. If a time passes while it is closed, Datara refreshes one time when you open it.
          </p>
          {save.error && (
            <p role="alert" className="text-xs text-danger-text">
              {save.error.message}
            </p>
          )}
          <Button type="submit" className="self-end" disabled={save.isPending || (mode === "day" && (weekdays.length === 0 || !time))}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
