export function intent(question: string) {
  if (
    /\b(webpage|website|page|publications|calendar|ics|file|published|publication|reflected|attendees|venue|live|download|downloaded|partner)\b/i.test(
      question,
    )
  )
    return "calendar";
  if (/\b(approve|approved|approval|organizer)\b/i.test(question)) return "local";
  if (/\b(room|workshop|location|assignment|check|tools?)\b/i.test(question)) return "calendar";
  return "unsupported";
}

export function requestedScope(question: string) {
  return /\b(calendar|ics|download|downloaded|file)\b/i.test(question) &&
    !/\b(webpage|website|page|both|publications)\b/i.test(question)
    ? "calendar"
    : "both";
}
