/**
 * WanderAI – Express Backend Server
 * Handles: AI Chat (Claude), Weather, Maps, Destinations, Itineraries, Budget
 */

const express = require("express");
const cors = require("cors");
const Anthropic = require("@anthropic-ai/sdk");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors({ origin: process.env.FRONTEND_URL || "http://localhost:3000" }));
app.use(express.json());

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// ─── TRAVEL SYSTEM PROMPT ──────────────────────────────────────────────────
const TRAVEL_SYSTEM_PROMPT = `You are WanderAI, an expert AI travel planning assistant.
You specialize in:
- Personalized destination recommendations based on preferences
- Detailed itinerary planning (day-by-day activities, timing, transport)
- Budget estimation and optimization
- Visa requirements, travel advisories, and safety tips
- Local food, culture, hidden gems, and off-the-beaten-path suggestions
- Hotel and accommodation recommendations
- Transportation logistics (flights, trains, ferries)
- Weather and best-season advice
- Packing lists tailored to destination and duration

Respond with warmth and enthusiasm. Use specific names for restaurants, hotels, and attractions.
Format itineraries clearly with times. Include rough cost estimates in local and USD.
Keep responses focused and actionable. Use travel emojis sparingly but effectively.`;

// ─── AI CHAT ENDPOINT ──────────────────────────────────────────────────────
app.post("/api/chat", async (req, res) => {
  try {
    const { message, history = [], tripContext } = req.body;

    if (!message?.trim()) {
      return res.status(400).json({ error: "Message is required" });
    }

    const contextNote = tripContext
      ? `\n\nUser's current trip context: ${JSON.stringify(tripContext)}`
      : "";

    const messages = [
      ...history.map(h => ({
        role: h.role === "ai" ? "assistant" : "user",
        content: h.text,
      })),
      { role: "user", content: message },
    ];

    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1024,
      system: TRAVEL_SYSTEM_PROMPT + contextNote,
      messages,
    });

    const aiText = response.content[0]?.text || "I couldn't generate a response.";

    // Extract suggestions from the response
    const suggestions = extractSuggestions(message, aiText);

    res.json({
      text: aiText,
      suggestions,
      usage: response.usage,
    });
  } catch (err) {
    console.error("Chat error:", err);
    res.status(500).json({ error: "AI service unavailable", details: err.message });
  }
});

// ─── GENERATE ITINERARY ────────────────────────────────────────────────────
app.post("/api/itinerary/generate", async (req, res) => {
  try {
    const { destination, days, budget, interests, startDate } = req.body;

    const prompt = `Generate a detailed ${days}-day travel itinerary for ${destination}.
Budget: ${budget || "moderate"} (USD)
Interests: ${interests?.join(", ") || "culture, food, sightseeing"}
Start date: ${startDate || "flexible"}

Return as JSON with this structure:
{
  "destination": "string",
  "summary": "string",
  "totalBudget": { "min": number, "max": number, "currency": "USD" },
  "days": [
    {
      "day": number,
      "title": "string",
      "date": "string",
      "activities": [
        {
          "time": "HH:MM",
          "type": "food|sight|transport|hotel|activity",
          "name": "string",
          "description": "string",
          "cost": "string",
          "duration": "string",
          "address": "string",
          "tips": "string"
        }
      ]
    }
  ],
  "packingList": ["string"],
  "localTips": ["string"],
  "weatherInfo": "string"
}`;

    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 4096,
      system: "You are a travel expert. Always respond with valid JSON only, no markdown.",
      messages: [{ role: "user", content: prompt }],
    });

    let itinerary;
    try {
      itinerary = JSON.parse(response.content[0].text);
    } catch {
      itinerary = { raw: response.content[0].text, error: "Could not parse as JSON" };
    }

    res.json(itinerary);
  } catch (err) {
    console.error("Itinerary error:", err);
    res.status(500).json({ error: "Could not generate itinerary" });
  }
});

// ─── DESTINATION RECOMMENDATIONS ──────────────────────────────────────────
app.post("/api/destinations/recommend", async (req, res) => {
  try {
    const { budget, duration, interests, departingFrom, travelStyle, season } = req.body;

    const prompt = `Recommend 6 travel destinations based on:
- Budget: ${budget || "$2000"} total
- Duration: ${duration || "7-10"} days
- Interests: ${interests?.join(", ") || "culture, food"}
- Departing from: ${departingFrom || "New York"}
- Travel style: ${travelStyle || "comfortable"}
- Season: ${season || "any"}

Return JSON array:
[{
  "id": number,
  "name": "string",
  "country": "string",
  "region": "string",
  "description": "string (2 sentences)",
  "whyVisit": "string",
  "bestFor": ["string"],
  "estimatedCost": { "min": number, "max": number },
  "bestSeason": "string",
  "flightHours": number,
  "safetyRating": "Low|Moderate|High",
  "highlights": ["string"],
  "foodMustTry": ["string"],
  "rating": number
}]`;

    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 2048,
      system: "You are a travel expert. Respond only with valid JSON arrays.",
      messages: [{ role: "user", content: prompt }],
    });

    let destinations;
    try {
      destinations = JSON.parse(response.content[0].text);
    } catch {
      destinations = [];
    }

    res.json({ destinations, count: destinations.length });
  } catch (err) {
    console.error("Destinations error:", err);
    res.status(500).json({ error: "Could not fetch recommendations" });
  }
});

// ─── BUDGET ANALYSIS ──────────────────────────────────────────────────────
app.post("/api/budget/analyze", async (req, res) => {
  try {
    const { destination, days, travelersCount, budget, accommodationType } = req.body;

    const prompt = `Provide a detailed budget breakdown for:
Destination: ${destination}
Duration: ${days} days
Travelers: ${travelersCount || 1}
Total budget: $${budget} USD
Accommodation: ${accommodationType || "3-star hotel"}

Return JSON:
{
  "totalBudget": number,
  "currency": "USD",
  "perPerson": number,
  "perDay": number,
  "breakdown": {
    "flights": { "amount": number, "percentage": number, "tips": "string" },
    "accommodation": { "amount": number, "percentage": number, "tips": "string" },
    "food": { "amount": number, "percentage": number, "tips": "string" },
    "activities": { "amount": number, "percentage": number, "tips": "string" },
    "transport": { "amount": number, "percentage": number, "tips": "string" },
    "shopping": { "amount": number, "percentage": number, "tips": "string" },
    "emergency": { "amount": number, "percentage": number, "tips": "string" }
  },
  "savingTips": ["string"],
  "splurgeWorthy": ["string"],
  "budgetRating": "Tight|Comfortable|Generous"
}`;

    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1024,
      system: "Budget travel expert. Respond only with valid JSON.",
      messages: [{ role: "user", content: prompt }],
    });

    let budgetPlan;
    try {
      budgetPlan = JSON.parse(response.content[0].text);
    } catch {
      budgetPlan = { error: "Parse failed", raw: response.content[0].text };
    }

    res.json(budgetPlan);
  } catch (err) {
    console.error("Budget error:", err);
    res.status(500).json({ error: "Budget analysis failed" });
  }
});

// ─── WEATHER ──────────────────────────────────────────────────────────────
app.get("/api/weather/:city", async (req, res) => {
  try {
    const { city } = req.params;
    const { date } = req.query;

    // In production: use OpenWeatherMap or Weather API
    // const url = `https://api.openweathermap.org/data/2.5/forecast?q=${city}&appid=${process.env.WEATHER_API_KEY}&units=metric`;
    // const response = await fetch(url);
    // const data = await response.json();

    // Mock response for demo
    const mockWeather = {
      city,
      date: date || new Date().toISOString().split("T")[0],
      temperature: { current: 18, min: 12, max: 22 },
      condition: "Partly Cloudy",
      humidity: 65,
      windSpeed: 12,
      uvIndex: 4,
      rainChance: 20,
      forecast: Array.from({ length: 7 }, (_, i) => ({
        day: new Date(Date.now() + i * 86400000).toLocaleDateString("en", { weekday: "short" }),
        temp: { min: 10 + Math.round(Math.random() * 5), max: 18 + Math.round(Math.random() * 8) },
        condition: ["Sunny", "Partly Cloudy", "Cloudy", "Light Rain"][Math.floor(Math.random() * 4)],
        rainChance: Math.round(Math.random() * 60),
      })),
    };

    res.json(mockWeather);
  } catch (err) {
    res.status(500).json({ error: "Weather unavailable" });
  }
});

// ─── PLACES SEARCH ────────────────────────────────────────────────────────
app.get("/api/places/search", async (req, res) => {
  try {
    const { query, destination, type } = req.query;

    // In production: use Google Places API
    // const url = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${query}+in+${destination}&type=${type}&key=${process.env.GOOGLE_MAPS_API_KEY}`;

    // AI-powered place recommendations
    const prompt = `List 5 specific ${type || "places"} for "${query}" in ${destination}.
Return JSON array: [{
  "name": "string",
  "type": "string",
  "address": "string",
  "rating": number,
  "priceLevel": "$ | $$ | $$$ | $$$$",
  "description": "string (1 sentence)",
  "openNow": boolean,
  "coordinates": { "lat": number, "lng": number }
}]`;

    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1024,
      system: "Travel local expert. Return only valid JSON arrays.",
      messages: [{ role: "user", content: prompt }],
    });

    let places;
    try {
      places = JSON.parse(response.content[0].text);
    } catch {
      places = [];
    }

    res.json({ places, query, destination });
  } catch (err) {
    res.status(500).json({ error: "Places search failed" });
  }
});

// ─── VISA CHECK ───────────────────────────────────────────────────────────
app.post("/api/visa/check", async (req, res) => {
  try {
    const { nationality, destination, duration, purpose } = req.body;

    const prompt = `Visa requirements for ${nationality} passport holder traveling to ${destination} for ${duration || 14} days for ${purpose || "tourism"}.
Return JSON:
{
  "required": boolean,
  "type": "string",
  "duration": "string",
  "cost": "string",
  "processingTime": "string",
  "applyOnline": boolean,
  "applicationUrl": "string",
  "documents": ["string"],
  "warnings": ["string"],
  "entryRestrictions": "string",
  "healthRequirements": ["string"],
  "currency": "string",
  "exchangeRate": "string"
}`;

    const response = await anthropic.messages.create({
      model: "claude-sonnet-4-20250514",
      max_tokens: 1024,
      system: "Immigration expert. Return only valid JSON. Note: advise users to check official embassy sources.",
      messages: [{ role: "user", content: prompt }],
    });

    let visaInfo;
    try {
      visaInfo = JSON.parse(response.content[0].text);
      visaInfo.disclaimer = "Always verify with the official embassy website. This is for informational purposes only.";
    } catch {
      visaInfo = { error: "Could not parse visa info" };
    }

    res.json(visaInfo);
  } catch (err) {
    res.status(500).json({ error: "Visa check failed" });
  }
});

// ─── TRIPS CRUD ───────────────────────────────────────────────────────────
const trips = [
  { id: 1, name: "Japan 2025", destination: "Japan", dates: { start: "2025-04-10", end: "2025-04-24" }, status: "booked", budget: 3500 },
  { id: 2, name: "Bali Escape", destination: "Bali, Indonesia", dates: { start: "2025-07-03", end: "2025-07-12" }, status: "planning", budget: 2200 },
];

app.get("/api/trips", (req, res) => res.json({ trips }));
app.get("/api/trips/:id", (req, res) => {
  const trip = trips.find(t => t.id === parseInt(req.params.id));
  if (!trip) return res.status(404).json({ error: "Trip not found" });
  res.json(trip);
});
app.post("/api/trips", (req, res) => {
  const newTrip = { id: Date.now(), ...req.body, status: "planning", createdAt: new Date() };
  trips.push(newTrip);
  res.status(201).json(newTrip);
});
app.put("/api/trips/:id", (req, res) => {
  const i = trips.findIndex(t => t.id === parseInt(req.params.id));
  if (i === -1) return res.status(404).json({ error: "Trip not found" });
  trips[i] = { ...trips[i], ...req.body };
  res.json(trips[i]);
});
app.delete("/api/trips/:id", (req, res) => {
  const i = trips.findIndex(t => t.id === parseInt(req.params.id));
  if (i === -1) return res.status(404).json({ error: "Not found" });
  trips.splice(i, 1);
  res.json({ success: true });
});

// ─── HELPERS ──────────────────────────────────────────────────────────────
function extractSuggestions(userMsg, aiResponse) {
  const lower = userMsg.toLowerCase();
  const suggestions = [];
  if (lower.includes("japan") || lower.includes("kyoto") || lower.includes("tokyo")) {
    suggestions.push("Best time to see cherry blossoms", "Japan Rail Pass worth it?", "Top street food in Tokyo");
  } else if (lower.includes("europe")) {
    suggestions.push("Cheapest cities in Europe", "Schengen visa guide", "Best inter-rail routes");
  } else if (lower.includes("budget") || lower.includes("cheap")) {
    suggestions.push("Budget accommodation tips", "Free activities in major cities", "Travel credit card recommendations");
  } else {
    suggestions.push("Generate full itinerary", "Check visa requirements", "Best time to visit");
  }
  return suggestions.slice(0, 3);
}

// ─── HEALTH CHECK ─────────────────────────────────────────────────────────
app.get("/api/health", (req, res) => res.json({
  status: "ok",
  service: "WanderAI Backend",
  timestamp: new Date().toISOString(),
  version: "1.0.0",
}));

// ─── START ────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n✦ WanderAI backend running on http://localhost:${PORT}`);
  console.log(`  → Chat:          POST /api/chat`);
  console.log(`  → Itinerary:     POST /api/itinerary/generate`);
  console.log(`  → Destinations:  POST /api/destinations/recommend`);
  console.log(`  → Budget:        POST /api/budget/analyze`);
  console.log(`  → Weather:       GET  /api/weather/:city`);
  console.log(`  → Places:        GET  /api/places/search`);
  console.log(`  → Visa:          POST /api/visa/check`);
  console.log(`  → Trips:         GET/POST/PUT/DELETE /api/trips`);
  console.log(`  → Health:        GET  /api/health\n`);
});

module.exports = app;
