import type { Controller, Schedule } from "./controller";

export interface Plan {
  schedules: Schedule[];
}

export interface RunResult {
  index: number;
  title: string;
  schedule: Schedule;
  status: "passed" | "failed";
  error?: string;
  releaseOrder: string[];
  events: Controller["events"];
}
