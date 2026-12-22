import type { Familiarity } from "shared";

export const LEVELS: {
  value: Familiarity;
  label: string;
  description: string;
}[] = [
  {
    value: "none",
    label: "None",
    description: "Small learning steps, foundations first.",
  },
  {
    value: "some",
    label: "A bit",
    description: "Specific gaps that matter for the hypothesis.",
  },
  {
    value: "expert",
    label: "Expert",
    description: "Only questions that need your judgement.",
  },
];

export const familiarityOf = (form: FormData) =>
  LEVELS.find(({ value }) => value === form.get("familiarity"))?.value;
