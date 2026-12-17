// A Nightwave challenge counts as done only after this app saw it below its goal and it then reached the goal.
// The saved progress of an older challenge of the same type is often already full, so it cannot be trusted at first sight.
export function isNightwaveDone(challenge, progress, goal, hasInventory, seenBelowGoal) {
  return Boolean(hasInventory && progress >= goal && challenge.id && seenBelowGoal[challenge.id])
}
