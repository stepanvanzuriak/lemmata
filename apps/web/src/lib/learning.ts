import { createContext, useContext } from "react";

/** True on a canvas of a learning project: the human does the work, agents guide and review. */
export const LearningContext = createContext(false);

export const useLearning = () => useContext(LearningContext);

/** In a learning project the Prover slot is the Mentor and the Referee slot the Reviewer. */
const LEARNING_NAMES: Record<string, string> = {
  prover: "Mentor",
  referee: "Reviewer",
};

/** Display name of an agent role, such as "Prover", or "Mentor" in a learning project. */
export function roleLabel(role: string, learning: boolean) {
  return (
    (learning && LEARNING_NAMES[role]) || role[0]!.toUpperCase() + role.slice(1)
  );
}
