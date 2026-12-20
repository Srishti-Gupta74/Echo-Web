export function intent(question: string) {
  if (
    /\b(calendar|ics|file|published|publication|reflected|attendees|venue|live|download|downloaded|partner)\b/i.test(
      question,
    )
  )
    return "calendar";
  if (/\b(approve|approved|approval|organizer)\b/i.test(question)) return "local";
  if (/\b(room|workshop|location|assignment|check|tools?)\b/i.test(question)) return "calendar";
  return "unsupported";
}
