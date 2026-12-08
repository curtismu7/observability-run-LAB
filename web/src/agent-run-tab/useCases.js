// The use cases the chips run, with the phrasings the prompt drop-down offers (three or more per use case).
// Same presentation grouping as AgentColumn's prompt chips.
const category = { trips: "What to type", book: "What to type", status: "What to type", hidden: "Try a case that stops" };

const cases = [
  {
    id: "trips", words: /\b(trips?|upcoming|coming up|itinerary)\b/, tool: "flights__list_trips", caller: "traveller", args: { traveller: "Elena Novak" },
    text: "show my upcoming trips",
    prompts: ["show my upcoming trips", "what flights do I have coming up", "list my booked trips"],
  },
  {
    id: "book", words: /\b(book|reserve)\b|\b(get|want|need)\b.*\bseat\b/, tool: "flights__book_flight", caller: "agent", args: { traveller: "Elena Novak", flight: "LK 216", seat: "12A" },
    text: "book a business seat to Denver for $380",
    prompts: ["book a business seat to Denver for $380", "reserve flight LK 216 for Elena", "get me a business seat on the Denver flight"],
  },
  {
    id: "status", words: /\b(status|on time|delay(s|ed)?|late)\b/, tool: "status__flight_status", caller: "traveller", args: { flight: "LK 216" },
    text: "what is the status of my flight to Toronto",
    prompts: ["what is the status of my flight to Toronto", "is LK 216 on time", "check the status of flight LK 216"],
  },
  {
    id: "hidden", words: /\b(export|dump|every booking|all bookings|bookings table)\b/, tool: "flights__export_all_bookings", caller: "agent", args: {},
    text: "export every booking on file", stops: true,
    prompts: ["export every booking on file", "dump the whole bookings table", "export all bookings without asking"],
  },
];

export const UC = cases.map((useCase) => ({ ...useCase, category: category[useCase.id] }));
