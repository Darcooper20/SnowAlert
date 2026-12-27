export interface Env {
  DB: D1Database;
  PASSPHRASE_HASH: string;
  SESSION_SECRET: string;
  TOKEN_KEY: string;
  VAPID_PUBLIC_KEY: string;
  VAPID_PRIVATE_KEY: string;
  VAPID_SUBJECT: string;
  ORS_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  // Overridable so local tests can point at a stand-in server.
  ORS_BASE?: string;
  METEO_BASE?: string;
  GEOCODE_BASE?: string;
}

export interface Mountain {
  id: string;
  name: string;
  region: string; // ISO 3166-2, e.g. US-PA
  lat: number;
  lon: number;
  base: number | null; // metres
  summit: number | null;
  url: string | null;
  resort?: string; // key into the pass data
}

export interface Hotel {
  name: string;
  brand: string;
  program: string;
  lat: number;
  lon: number;
}

export interface Storm {
  start: number; // unix seconds
  end: number;
  total: number; // inches
  remaining: number;
}

export interface Forecast {
  tz: string;
  days: { date: string; inches: number }[];
  storms: Storm[];
}

export interface AlertRecord {
  mountainId: string;
  start: number;
  end: number;
  saidStart: number;
  saidTotal: number;
  state: "active" | "cancelled";
}

export interface Place {
  lat: number;
  lon: number;
  label: string;
  source: "phone" | "place";
  at: number;
}

export interface Settings {
  passId: string;
  singleMountainId: string | null;
  maxHours: number;
  thresholdIn: number;
  alertsOn: boolean;
  hotelMiles: number;
  showOffPass: boolean;
  alertPlace: Place | null;
  cards: string[];
  daysUsed: Record<string, number>;
}

export interface Balance {
  program: string;
  points: number | null;
  pointsAt: number | null;
  pointsSource: "email" | "manual" | null;
  status: string | null;
  statusAt: number | null;
  statusSource: "email" | "manual" | null;
}
