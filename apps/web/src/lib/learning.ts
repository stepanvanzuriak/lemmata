import { createContext, useContext } from "react";

export const LearningContext = createContext(false);

export const useLearning = () => useContext(LearningContext);

const LEARNING_NAMES: Record<string, string> = {
  prover: "Mentor",
  referee: "Reviewer",
};

export function roleLabel(role: string, learning: boolean) {
  return (
    (learning && LEARNING_NAMES[role]) || role[0]!.toUpperCase() + role.slice(1)
  );
}
