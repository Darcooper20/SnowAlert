// Checked against ikonpass.com on 2026-12-27. Update both the data and the date together.
export interface Resort {
  key: string;
  name: string;
  region: string;
  match: string[]; // names in OpenSkiData, normalised by scripts/build-mountains.mjs
  days: number | null; // null = unlimited
  group?: string; // resorts that share one day allowance
  reservation?: boolean;
}

export interface Pass {
  id: string;
  name: string;
  rules: null | {
    season: string;
    checked: string;
    sources: string[];
    from: string;
    through: string;
    blackouts: [string, string][];
    resorts: Resort[];
  };
}

const unlimited = (key: string, name: string, region: string, ...match: string[]): Resort =>
  ({ key, name, region, match: match.length ? match : [name], days: null });
const five = (key: string, name: string, region: string, ...match: string[]): Resort =>
  ({ key, name, region, match: match.length ? match : [name], days: 5 });

export const PASSES: Pass[] = [
  { id: "ikon", name: "Ikon Pass", rules: null },
  {
    id: "ikon-base",
    name: "Ikon Base Pass",
    rules: {
      season: "2026/27",
      checked: "2026-12-27",
      sources: [
        "https://www.ikonpass.com/en/shop-passes/ikon-base-pass",
        "https://www.ikonpass.com/en/help/blackout-dates/what-are-the-ikon-base-pass-blackout-dates",
      ],
      // Outside these dates the app says "not verified" rather than reuse old rules.
      from: "2026-10-01",
      through: "2027-06-30",
      blackouts: [["2026-12-26", "2026-12-30"], ["2027-01-16", "2027-01-17"], ["2027-02-13", "2027-02-14"]],
      resorts: [
        unlimited("arapahoe-basin", "Arapahoe Basin", "US-CO"),
        unlimited("big-bear", "Big Bear Mountain Resort", "US-CA", "Big Bear Mountain Resort", "Bear Mountain", "Snow Summit"),
        unlimited("blue-mountain-on", "Blue Mountain", "CA-ON", "Blue Mountain", "Blue Mountain Resort", "Blue Mountain Ski Resort"),
        unlimited("copper", "Copper Mountain", "US-CO"),
        unlimited("eldora", "Eldora", "US-CO", "Eldora", "Eldora Mountain", "Eldora Mountain Resort"),
        unlimited("june", "June Mountain", "US-CA"),
        unlimited("mammoth", "Mammoth Mountain", "US-CA"),
        unlimited("palisades", "Palisades Tahoe", "US-CA", "Palisades Tahoe Alpine Meadows", "Palisades Tahoe Olympic Valley"),
        unlimited("snow-valley", "Snow Valley", "US-CA", "Snow Valley", "Snow Valley Mountain Resort"),
        unlimited("snowshoe", "Snowshoe Mountain", "US-WV", "Snowshoe Mountain", "Snowshoe"),
        unlimited("solitude", "Solitude", "US-UT", "Solitude", "Solitude Mountain Resort"),
        unlimited("stratton", "Stratton", "US-VT", "Stratton", "Stratton Mountain", "Stratton Mountain Resort"),
        unlimited("sugarbush", "Sugarbush", "US-VT", "Sugarbush", "Sugarbush Resort", "Mount Ellen", "Lincoln Peak"),
        unlimited("tremblant", "Tremblant", "CA-QC", "Tremblant", "Mont Tremblant Resort, Station Mont Tremblant"),
        unlimited("winter-park", "Winter Park", "US-CO", "Winter Park", "Winter Park Resort"),
        five("snowmass", "Snowmass", "US-CO", "Snowmass", "Aspen Snowmass"),
        five("big-sky", "Big Sky", "US-MT", "Big Sky", "Big Sky Resort"),
        five("brighton", "Brighton", "US-UT", "Brighton", "Brighton Resort", "Brighton Ski Resort"),
        { ...five("deer-valley", "Deer Valley", "US-UT", "Deer Valley", "Deer Valley Resort"), reservation: true },
        five("snowbird", "Snowbird", "US-UT", "Snowbird", "Snowbird Ski and Summer Resort"),
        five("steamboat", "Steamboat", "US-CO", "Steamboat", "Steamboat Ski Resort", "Steamboat Ski Area"),
        five("taos", "Taos Ski Valley", "US-NM"),
        five("alyeska", "Alyeska", "US-AK", "Alyeska", "Alyeska Resort"),
        five("crystal", "Crystal Mountain", "US-WA", "Crystal Mountain", "Crystal Mountain Resort"),
        five("bachelor", "Mt. Bachelor", "US-OR", "Mt. Bachelor", "Mount Bachelor"),
        five("schweitzer", "Schweitzer", "US-ID", "Schweitzer", "Schweitzer Mountain", "Schweitzer Mountain Resort"),
        five("sierra-at-tahoe", "Sierra-at-Tahoe", "US-CA", "Sierra-at-Tahoe Ski Resort"),
        five("snoqualmie", "The Summit at Snoqualmie", "US-WA", "Summit at Snoqualmie", "Alpental", "Summit West", "Summit Central", "Summit East"),
        five("blue-mountain-pa", "Blue Mountain Resort", "US-PA", "Blue Mountain", "Blue Mountain Resort", "Blue Mountain Ski Area"),
        five("boyne", "Boyne Mountain", "US-MI", "Boyne Mountain", "Boyne Mountain Resort"),
        five("camelback", "Camelback", "US-PA", "Camelback", "Camelback Mountain", "Camelback Mountain Resort", "Camelback Resort"),
        five("granite-peak", "Granite Peak", "US-WI", "Granite Peak", "Granite Peak Ski Area"),
        { ...five("killington", "Killington", "US-VT", "Killington", "Killington Resort", "Killington Ski Resort"), group: "killington-pico" },
        { ...five("pico", "Pico Mountain", "US-VT", "Pico Mountain", "Pico Mountain Resort"), group: "killington-pico" },
        { ...five("loon", "Loon Mountain", "US-NH", "Loon Mountain", "Loon Mountain Resort", "Loon"), reservation: true },
        five("lutsen", "Lutsen Mountains", "US-MN", "Lutsen Mountains", "Lutsen"),
        five("snowriver", "Snowriver Mountain Resort", "US-MI", "Snowriver Mountain Resort", "Snowriver", "Jackson Creek Summit", "Black River Basin"),
        five("sugarloaf", "Sugarloaf", "US-ME", "Sugarloaf", "Sugarloaf Mountain", "Sugarloaf Mountain Resort"),
        five("sunday-river", "Sunday River", "US-ME", "Sunday River", "Sunday River Resort", "Sunday River Ski Resort"),
        five("highlands", "The Highlands", "US-MI", "The Highlands", "The Highlands at Harbor Springs", "Boyne Highlands Resort"),
        five("cypress", "Cypress Mountain", "CA-BC"),
        five("le-massif", "Le Massif de Charlevoix", "CA-QC", "Le Massif de Charlevoix", "Le Massif"),
        five("panorama", "Panorama", "CA-BC", "Panorama", "Panorama Mountain Resort", "Panorama Mountain Village"),
        five("red", "RED Mountain", "CA-BC", "RED Mountain", "RED Mountain Resort"),
        five("revelstoke", "Revelstoke Mountain Resort", "CA-BC"),
        five("silverstar", "SilverStar", "CA-BC", "SilverStar", "Silver Star", "SilverStar Mountain Resort", "Silver Star Mountain Resort"),
        { ...five("sunshine", "Banff Sunshine", "CA-AB", "Banff Sunshine", "Sunshine Village", "Banff Sunshine Village"), group: "skibig3" },
        { ...five("lake-louise", "Lake Louise", "CA-AB", "Lake Louise", "Lake Louise Ski Resort", "Lake Louise Ski Area"), group: "skibig3" },
        { ...five("norquay", "Mt. Norquay", "CA-AB", "Mt. Norquay", "Mount Norquay", "Banff Norquay"), group: "skibig3" },
        five("sun-peaks", "Sun Peaks", "CA-BC", "Sun Peaks", "Sun Peaks Resort"),
      ],
    },
  },
  { id: "ikon-session", name: "Ikon Session Pass", rules: null },
  { id: "epic", name: "Epic Pass", rules: null },
  { id: "epic-local", name: "Epic Local Pass", rules: null },
  { id: "indy", name: "Indy Pass", rules: null },
  { id: "single", name: "One mountain only", rules: null },
  { id: "none", name: "No pass", rules: null },
];
